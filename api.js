import {verifyGladeSignature,gladePayment} from './gladepay.js';
import {providers} from './payments.js';
import {createHmac,timingSafeEqual} from 'node:crypto';
const encoder = new TextEncoder();
const hex = buffer => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2,'0')).join('');
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
async function passwordHash(password,salt) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256));
}
const fail = (msg,status=400) => {throw Object.assign(new Error(msg),{status})};
const json = (body,status=200,headers={}) => Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}});
const field = (v,max=120) => typeof v==='string' ? v.trim().slice(0,max) : '';
function verifyEzfySignature(secret,rawBody,signature){
  if(!secret?.startsWith('whsec_')||!signature||!/^[a-f0-9]{64}$/i.test(signature))return false;
  const expected=createHmac('sha256',secret).update(rawBody,'utf8').digest();
  const received=Buffer.from(signature,'hex');
  return expected.length===received.length&&timingSafeEqual(expected,received);
}

// ─── Shipping step progression ───────────────────────────────────────────────
// 11 steps, one per 24 h. The last step ('entregue') is the final state.
export const SHIPPING_STEPS = [
  'saiu_loja',           // step 0 – set when payment is confirmed
  'chegou_correio',      // step 1
  'em_preparacao',       // step 2
  'saiu_entrega_1',      // step 3
  'chegou_proximo_estado', // step 4
  'chegou_estado',       // step 5
  'chegou_proximo_cidade', // step 6
  'chegou_cidade',       // step 7
  'no_correio_cidade',   // step 8
  'saiu_entrega_final',  // step 9
  'entregue',            // step 10 – delivered
];
const STEP_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Returns the slug the order should be at given the ISO timestamp when shipping started. */
export function computeShippingStep(shippingUpdatedIso) {
  const elapsed = Date.now() - new Date(shippingUpdatedIso).getTime();
  const step = Math.min(Math.floor(elapsed / STEP_MS), SHIPPING_STEPS.length - 1);
  return SHIPPING_STEPS[step];
}

const expose = row => {
  let address={};try{address=JSON.parse(row.address||'{}')}catch{}
  const city=address.city||null, state=address.state||null;
  // Compute which step the shipment is currently at based on elapsed 24-h windows
  let deliveryStatus = null;
  if(row.status==='pago') {
    const base = row.shipping_updated || row.created;
    deliveryStatus = base ? computeShippingStep(base) : SHIPPING_STEPS[0];
  }
  return {
    id:row.id, quantity:row.quantity, total:row.total, shipping:row.shipping,
    status:row.status, created:row.created, provider:row.provider,
    deliveryStatus, deliveryUpdated:row.shipping_updated||row.created,
    city, state
  };
};

async function shipping(raw) {
  const cep = field(raw,12).replace(/\D/g,'');
  if(cep.length!==8) fail('Informe um CEP com oito dígitos.');
  let data;
  try {
    const res=await fetch('https://viacep.com.br/ws/'+cep+'/json/',{signal:AbortSignal.timeout(7000)});
    if(!res.ok) throw Error(); data=await res.json();
  } catch {fail('A consulta de CEP está indisponível. Tente novamente.',503)}
  if(data.erro || !data.localidade || !data.uf) fail('CEP não encontrado. Confira os números.');
  const key=await digest(data.uf+'|'+data.localidade.normalize('NFC'));
  return {cep,city:data.localidade,state:data.uf,street:data.logradouro||'',district:data.bairro||'',fee:401+parseInt(key.slice(0,8),16)%599};
}

async function recordPayment(db,o,payment){
    if(String(payment.external_reference)!==o.id||Math.round(payment.transaction_amount*100)!==o.total||payment.currency_id!=='BRL'||!payment.id) fail('Não foi possível conferir o pagamento.',502);
    if(o.payment && String(payment.id)!==o.payment)fail('Pagamento divergente.',409);
    const status=({approved:'pago',rejected:'recusado',cancelled:'cancelado',refunded:'estornado',partially_refunded:'estorno_parcial',charged_back:'contestado'})[payment.status]||'pendente';
    const pix=payment.point_of_interaction?.transaction_data;
    if(pix?.qr_code) await db.run('UPDATE payment_attempts SET code=?,qr_url=? WHERE order_id=?',pix.qr_code,/^https:\/\//i.test(pix.qr_url||'')?pix.qr_url:null,o.id);
    // On first payment confirmation, stamp shipping_updated so the 24h step clock starts now.
    await db.run(`UPDATE orders SET payment=?,status=?,method=?,shipping_status=CASE WHEN ?='pago' AND shipping_status IS NULL THEN ? ELSE shipping_status END,shipping_updated=CASE WHEN ?='pago' AND shipping_status IS NULL THEN ? ELSE shipping_updated END WHERE id=? AND (payment IS NULL OR payment=?) AND
      (status IN ('novo','pendente') OR status=? OR (status='pago' AND ? IN ('estorno_parcial','estornado','contestado')) OR (status='estorno_parcial' AND ?='estornado'))`,
      String(payment.id),status,payment.payment_method_id,status,SHIPPING_STEPS[0],status,new Date().toISOString(),o.id,String(payment.id),status,status,status);
    const current=await db.first('SELECT * FROM orders WHERE id=?',o.id);
    if(current.payment!==String(payment.id))fail('Pagamento divergente.',409);
    return paymentView(db,current,pix);
}

async function paymentView(db,o,pix){
    if(o.status!=='pendente')return expose(o);
    const cached=await db.first('SELECT code,qr_url FROM payment_attempts WHERE order_id=?',o.id);
    return {...expose(o),qr:pix?.qr_code_base64,code:pix?.qr_code||cached?.code,qrUrl:cached?.qr_url};
}

export async function api(req,env,db,ip) {
 try {
  const path=new URL(req.url).pathname.slice(5),post=req.method==='POST';
  if(!post && req.method!=='GET') fail('Método inválido.',405);
  if(post && req.headers.get('origin') && ![new URL(req.url).origin,env.PUBLIC_ORIGIN && new URL(env.PUBLIC_ORIGIN).origin].includes(req.headers.get('origin'))) fail('Origem inválida.',403);
  let b={},raw;
  if(post){if(!req.headers.get('content-type')?.startsWith('application/json')) fail('Envie JSON.',415);
    raw=await req.text();if(raw.length>16000) fail('Dados muito longos.',413);try{b=JSON.parse(raw)}catch{fail('Dados inválidos.')}}
  const token=(req.headers.get('cookie')||'').match(/(?:^|;\s*)poulpy=([0-9a-f-]{36})/)?.[1];
  const session=token?await digest(token):'';
  const user=session?await db.first('SELECT u.id,u.name,u.email FROM users u JOIN sessions s ON s.uid=u.id WHERE s.token=? AND s.expiry>?',session,Date.now()):null;
  const provider=env.PIX_PROVIDER||'gladepay';
  const card=providers.mercadopago.config(env),pixReady=Boolean(providers[provider]?.config(env).ready);
  const checkoutSelected=env.PAYMENT_PROVIDER==='ezfy'||Boolean(env.EZFY_CHECKOUT_URL);
  const checkoutReady=checkoutSelected&&Boolean(env.EZFY_CHECKOUT_URL);
  const price=Number(env.BOOK_PRICE_CENTS||4990);
  if(!Number.isSafeInteger(price)||price<=0) fail('Preço indisponível.',503);
  if(path==='store'&&!post) return json({price,user,ready:checkoutSelected?checkoutReady:(pixReady||card.ready),checkoutSelected,checkoutReady,pixReady:checkoutSelected?false:pixReady,cardReady:checkoutSelected?false:card.ready,publicKey:checkoutSelected?'':card.publicKey});
  const cookie=(value,age)=>'poulpy='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age+((new URL(req.url).protocol==='https:'||env.COOKIE_SECURE==='true')?'; Secure':'');
  if(path==='logout'&&post){await db.run('DELETE FROM sessions WHERE token=?',session);return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
  if(['login','register'].includes(path)&&post) {
    const email=field(b.email,254).toLowerCase(),name=field(b.name,80),password=b.password;
    if(!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length>256) fail('Confira o e-mail e a senha.');
    if(path==='register' && (name.length<2||password.length<8)) fail('Informe seu nome e uma senha com pelo menos 8 caracteres.');
    const now=Date.now(),bucket=await digest(ip+'|'+path);
    await db.run('DELETE FROM attempts WHERE expiry<?',now);
    await db.run('INSERT INTO attempts VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1',bucket,now+600000);
    if((await db.first('SELECT count FROM attempts WHERE bucket=?',bucket)).count>35) fail('Aguarde alguns minutos para tentar novamente.',429);
    let record=await db.first('SELECT * FROM users WHERE email=?',email);
    if(path==='register'){
      if(record) fail('Esse e-mail já tem cadastro. Entre para continuar.',409);
      const salt=crypto.randomUUID(),id=crypto.randomUUID(),hash=await passwordHash(password,salt);
      await db.run('INSERT INTO users VALUES (?,?,?,?,?)',id,name,email,salt,hash);record={id,name,email};
    } else if(await passwordHash(password,record?.salt||'invalid')!==record?.hash) fail('E-mail ou senha incorretos.',401);
    const value=crypto.randomUUID();await db.run('DELETE FROM sessions WHERE expiry<?',now);
    await db.run('INSERT INTO sessions VALUES (?,?,?)',await digest(value),record.id,now+604800000);
    return json({name:record.name,email:record.email},200,{'Set-Cookie':cookie(value,604800)});
  }
  if(path==='notifications/gladepay'&&post){
    if(!await verifyGladeSignature(env.GLADEPAY_WEBHOOK_SECRET,raw,req.headers.get('X-GladePay-Signature')))fail('Assinatura inválida.',401);
    if(b.event!=='transaction.updated'||b.type!=='DEPOSIT')return json({ok:true});
    const order=await db.first('SELECT o.* FROM orders o JOIN payment_attempts a ON a.order_id=o.id WHERE o.id=? AND a.gateway=?',field(b.reference),'gladepay');
    if(!order)return json({ok:true});
    await recordPayment(db,order,gladePayment(b,order));return json({ok:true});
  }
  if(path==='notifications/mercadopago'&&post){
    if(b.type!=='payment')return json({ok:true});
    const id=String(b.data?.id||'');
    if(!/^\d{1,30}$/.test(id)||!env.MP_ACCESS_TOKEN)fail('Evento inválido.');
    const payment=await providers.mercadopago.read(env,id);
    const order=await db.first('SELECT * FROM orders WHERE id=? AND provider=?',String(payment.external_reference||''),'mercadopago');
    if(order && (!order.payment||order.payment===id))await recordPayment(db,order,payment);
    return json({ok:true});
  }
  if(path==='notifications/ezfy'&&post){
    if(!verifyEzfySignature(env.EZFY_WEBHOOK_SECRET,raw,req.headers.get('x-signature')))fail('Assinatura inválida.',401);
    const event=field(req.headers.get('x-webhook-event'),40),bodyEvent=field(b.event,40),eventId=field(req.headers.get('x-webhook-event-id'),100),bodyEventId=field(b.id,100),data=b.data||{};
    if(event!==bodyEvent||!eventId||eventId!==bodyEventId)fail('Cabeçalhos do evento divergentes.',400);
    if(!eventId||!['payment.created','payment.approved','payment.failed','payment.refunded'].includes(event))return json({ok:true});
    if(await db.first('SELECT event_id FROM ezfy_webhook_events WHERE event_id=?',eventId))return json({ok:true});
    const orderId=field(data.metadata?.external_order_id||data.order_id,80),paymentId=field(data.payment_id,120);
    if(!/^[0-9a-f-]{36}$/i.test(orderId)||!paymentId)return json({ok:true});
    const order=await db.first('SELECT * FROM orders WHERE id=? AND provider=?',orderId,'ezfy');
    if(!order)return json({ok:true});
    const amount=Number(data.amount),currency=field(data.currency,3)||'BRL';
    if(!Number.isFinite(amount)||Math.round(amount*100)!==order.total||currency!=='BRL')fail('Valor ou moeda do pedido divergente.',409);
    const status=({'payment.created':'pendente','payment.approved':'pago','payment.failed':'recusado','payment.refunded':'estornado'})[event];
    if(order.payment&&order.payment!==paymentId&&['pago','estornado','contestado'].includes(order.status))fail('Pagamento divergente.',409);
    const now=new Date().toISOString();
    await db.run(`UPDATE orders SET payment=?,status=CASE WHEN status IN ('pago','estornado','contestado') AND ? IN ('pendente','recusado') THEN status ELSE ? END,method=COALESCE(?,method),shipping_status=CASE WHEN ?='pago' AND shipping_status IS NULL THEN ? ELSE shipping_status END,shipping_updated=CASE WHEN ?='pago' AND shipping_status IS NULL THEN ? ELSE shipping_updated END WHERE id=?`,
      paymentId,status,status,field(data.payment_method,40)||null,status,SHIPPING_STEPS[0],status,now,orderId);
    await db.run('INSERT INTO ezfy_webhook_events(event_id,event_type,received_at) VALUES (?,?,?) ON CONFLICT(event_id) DO NOTHING',eventId,event,now);
    return json({received:true});
  }
  if(!user) fail('Entre na sua conta para continuar.',401);
  if(path==='shipping'&&post) return json(await shipping(b.cep));
  if(path==='orders'&&!post) return json((await db.all('SELECT * FROM orders WHERE uid=? ORDER BY created DESC',user.id)).map(expose));
  if(path==='orders'&&post){
    if(!Number.isInteger(b.quantity)||b.quantity<1||b.quantity>20) fail('Quantidade inválida.');
    const a=b.address||{},q=await shipping(a.cep);
    const address={...q,street:field(a.street),district:field(a.district),number:field(a.number,15),extra:field(a.extra)};
    if(!address.street||!address.number||!address.district) fail('Complete o endereço de entrega.');
    if(!/^[0-9a-f-]{36}$/.test(b.id||'')) fail('Identificador inválido.');
    const orderProvider=checkoutSelected?'ezfy':provider;
    await db.run('INSERT INTO orders(id,uid,quantity,total,shipping,address,created,provider) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',b.id,user.id,b.quantity,price*b.quantity+q.fee,q.fee,JSON.stringify(address),new Date().toISOString(),orderProvider);
    const saved=await db.first('SELECT * FROM orders WHERE id=? AND uid=?',b.id,user.id);
    if(!saved) fail('Pedido inválido.');return json(expose(saved));
  }
  if(path==='checkout-url'&&post){
    if(!env.EZFY_CHECKOUT_URL)fail('Checkout indisponível. Configure o link do produto EzFy.',503);
    const o=await db.first('SELECT * FROM orders WHERE id=? AND uid=? AND provider=?',field(b.id,80),user.id,'ezfy');
    if(!o)fail('Pedido não encontrado.',404);
    if(['pago','estornado','contestado'].includes(o.status))fail('Este pedido não pode ser pago novamente.',409);
    let checkout;try{checkout=new URL(env.EZFY_CHECKOUT_URL);if(checkout.protocol!=='https:')throw Error()}catch{fail('O link do checkout EzFy não está configurado corretamente.',503)}
    let destination={};try{destination=JSON.parse(o.address||'{}')}catch{}
    const params=checkout.searchParams;
    params.set('nome',user.name);params.set('email',user.email);params.set('order_id',o.id);
    params.set('desc',`${o.quantity} livro(s) Poulpy + frete para ${destination.city||''}/${destination.state||''}`.trim());
    params.set('extra',((o.total-Number(env.BOOK_PRICE_CENTS||4990))/100).toFixed(2));
    for(const key of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term','src','sck']){
      const value=field(b.tracking?.[key],200);if(value)params.set(key,value);
    }
    return json({url:checkout.toString()});
  }
  if(['pay','status'].includes(path)&&post){
    const o=await db.first('SELECT * FROM orders WHERE id=? AND uid=?',b.id,user.id);
    if(!o) fail('Pedido não encontrado.',404);
    const attempt=await db.first('SELECT * FROM payment_attempts WHERE order_id=?',o.id);
    if(!o.payment && path==='status')return json(attempt?{...expose(o),status:'pendente'}:expose(o));
    const pix=b.form?.payment_method_id==='pix';
    const name=attempt?.gateway||(o.payment?o.provider:(pix?provider:'mercadopago'));
    const gateway=providers[name];
    if(!gateway?.config(env).ready){
      if(path==='status')return json(await paymentView(db,o));
      fail('Esta forma de pagamento está indisponível no momento.',503);
    }
    if(o.payment){
      try{return json(await recordPayment(db,o,await gateway.read(env,o.payment,o)))}
      catch{if(path==='status')return json(await paymentView(db,o));fail('Consulte o pagamento em Meus pedidos.',502)}
    }
    if(attempt && (name==='gladepay'||name!==(pix?provider:'mercadopago')))fail('O pagamento está sendo confirmado. Consulte Meus pedidos.',409);
    const claim=crypto.randomUUID();
    if(!attempt){
      await db.run('INSERT INTO payment_attempts (order_id,claim,gateway) VALUES (?,?,?) ON CONFLICT(order_id) DO NOTHING',o.id,claim,name);
      const lock=await db.first('SELECT claim FROM payment_attempts WHERE order_id=?',o.id);
      if(lock.claim!==claim)fail('Já existe um pagamento em processamento.',409);
    }
    await db.run('UPDATE orders SET provider=? WHERE id=? AND payment IS NULL',name,o.id);
    try{return json(await recordPayment(db,o,await gateway.charge(env,o,user,b.form||{})))}
    catch(e){
      if(e.declined && !attempt)await db.run('DELETE FROM payment_attempts WHERE order_id=? AND claim=?',o.id,claim);
      fail(e.declined?e.message:'A confirmação está em andamento. Consulte Meus pedidos.',502);
    }
  }
  fail('Recurso não encontrado.',404);
 } catch(e){return json({error:e.status?e.message:'Não foi possível concluir. Tente novamente.'},e.status||500)}
}

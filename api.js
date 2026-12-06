import {providers} from './payments.js';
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
const documentDigits=value=>field(value,24).replace(/\D/g,'');
function validCpfCnpj(value){
  const n=documentDigits(value);if(!/^\d{11}$|^\d{14}$/.test(n)||/^([0-9])\1+$/.test(n))return false;
  if(n.length===11){const sum=(len,factor)=>{let total=0;for(let i=0;i<len;i++)total+=Number(n[i])*(factor-i);const digit=(total*10)%11;return digit===10?0:digit};return sum(9,10)===Number(n[9])&&sum(10,11)===Number(n[10])}
  const digit=(base,weights)=>{const total=[...base].reduce((sum,c,i)=>sum+Number(c)*weights[i],0),mod=total%11;return mod<2?0:11-mod};
  const first=digit(n.slice(0,12),[5,4,3,2,9,8,7,6,5,4,3,2]);
  const second=digit(n.slice(0,13),[6,5,4,3,2,9,8,7,6,5,4,3,2]);
  return first===Number(n[12])&&second===Number(n[13]);
}
// Ordered list of shipping steps. Each step lasts 24 hours before the next one is applied.
export const SHIPPING_STEPS = [
  'saiu_loja',
  'chegou_correio',
  'em_preparacao',
  'saiu_entrega_1',
  'chegou_proximo_estado',
  'chegou_estado',
  'chegou_proximo_cidade',
  'chegou_cidade',
  'no_correio_cidade',
  'saiu_entrega_final',
  'entregue',
];
// 24 hours in milliseconds
const STEP_MS = 24 * 60 * 60 * 1000;

// Returns the step slug an order should be at given when shipping started.
export function computeShippingStep(shippingUpdatedIso) {
  const elapsed = Date.now() - new Date(shippingUpdatedIso).getTime();
  const step = Math.min(Math.floor(elapsed / STEP_MS), SHIPPING_STEPS.length - 1);
  return SHIPPING_STEPS[step];
}

const expose = row => {
  let address={};try{address=typeof row.address==='string'?JSON.parse(row.address||'{}'):(row.address||{})}catch{}
  const city=address.city||null, state=address.state||null;
  let deliveryStatus = row.shipping_status||(row.payment_status==='pago'?SHIPPING_STEPS[0]:null);
  // If the order is paid and has a shipping_updated timestamp, compute the step from elapsed time
  if(row.payment_status==='pago' && row.shipping_updated_at) {
    deliveryStatus = computeShippingStep(row.shipping_updated_at);
  }
  return {id:row.id,quantity:row.quantity,total:row.total_cents,shipping:row.shipping_cents,status:row.payment_status,created:row.created_at,provider:row.provider,
    deliveryStatus,deliveryUpdated:row.shipping_updated_at||row.created_at,city,state};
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
    if(String(payment.external_reference)!==o.id||Math.round(payment.transaction_amount*100)!==o.total_cents||payment.currency_id!=='BRL'||!payment.id) fail('Não foi possível conferir o pagamento.',502);
    if(o.payment_id && String(payment.id)!==o.payment_id && ['pago','estornado','contestado'].includes(o.payment_status))fail('Pagamento divergente.',409);
    const status=({approved:'pago',rejected:'recusado',cancelled:'cancelado',refunded:'estornado',partially_refunded:'estorno_parcial',charged_back:'contestado'})[payment.status]||'pendente';
    const pix=payment.point_of_interaction?.transaction_data;
    if(pix?.qr_code) await db.run('UPDATE payment_attempts SET pix_code=?,qr_url=? WHERE order_id=?',pix.qr_code,/^https:\/\//i.test(pix.qr_url||'')?pix.qr_url:null,o.id);
    await db.run(`UPDATE orders SET payment_id=?,payment_status=CASE WHEN payment_status IN ('pago','estornado','contestado') AND ? IN ('pendente','recusado','cancelado') THEN payment_status ELSE ? END,payment_method=?,shipping_status=CASE WHEN ?='pago' AND shipping_status IS NULL THEN 'saiu_loja' ELSE shipping_status END,shipping_updated_at=CASE WHEN ?='pago' AND shipping_status IS NULL THEN ? ELSE shipping_updated_at END WHERE id=? AND (payment_id IS NULL OR payment_id=? OR payment_status IN ('recusado','cancelado'))`,
      String(payment.id),status,status,payment.payment_method_id,status,status,new Date().toISOString(),o.id,String(payment.id));
    await db.run('INSERT INTO payment_transactions(transaction_hash,order_id,status) VALUES (?,?,?) ON CONFLICT(transaction_hash) DO UPDATE SET status=excluded.status,updated_at=now()',String(payment.id),o.id,status);
    const current=await db.first('SELECT * FROM orders WHERE id=?',o.id);
    if(current.payment_id!==String(payment.id))fail('Pagamento divergente.',409);
    return paymentView(db,current,pix);
}
async function paymentView(db,o,pix){
    if(o.payment_status!=='pendente')return expose(o);
    const cached=await db.first('SELECT pix_code,qr_url FROM payment_attempts WHERE order_id=?',o.id);
    return {...expose(o),qr:pix?.qr_code_base64,code:pix?.qr_code||cached?.pix_code,qrUrl:pix?.qr_url||cached?.qr_url};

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
  const user=session?await db.first('SELECT u.id,u.name,u.email FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?',session,Date.now()):null;
  const provider=env.PAYMENT_PROVIDER||'ironpay';
  const gateway=providers[provider],gatewayReady=Boolean(gateway?.config(env).ready);
  const price=Number(env.BOOK_PRICE_CENTS||4990);
  if(!Number.isSafeInteger(price)||price<=0) fail('Preço indisponível.',503);
  if(path==='store'&&!post) return json({price,user,ready:gatewayReady,pixReady:gatewayReady,cardReady:gatewayReady,provider});
  const cookie=(value,age)=>'poulpy='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age+((new URL(req.url).protocol==='https:'||env.COOKIE_SECURE==='true')?'; Secure':'');
  if(path==='logout'&&post){await db.run('DELETE FROM sessions WHERE token_hash=?',session);return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
  if(['login','register'].includes(path)&&post) {
    const email=field(b.email,254).toLowerCase(),name=field(b.name,80),password=b.password;
    if(!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length>256) fail('Confira o e-mail e a senha.');
    if(path==='register' && (name.length<2||password.length<8)) fail('Informe seu nome e uma senha com pelo menos 8 caracteres.');
    const now=Date.now(),bucket=await digest(ip+'|'+path);
    await db.run('DELETE FROM attempts WHERE expires_at<?',now);
    await db.run('INSERT INTO attempts(bucket,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=attempts.count+1',bucket,now+600000);
    if((await db.first('SELECT count FROM attempts WHERE bucket=?',bucket)).count>35) fail('Aguarde alguns minutos para tentar novamente.',429);
    let record=await db.first('SELECT * FROM users WHERE email=?',email);
    if(path==='register'){
      if(record) fail('Esse e-mail já tem cadastro. Entre para continuar.',409);
      const salt=crypto.randomUUID(),id=crypto.randomUUID(),hash=await passwordHash(password,salt);
      await db.run('INSERT INTO users(id,name,email,salt,password_hash) VALUES (?,?,?,?,?)',id,name,email,salt,hash);record={id,name,email};
    } else if(await passwordHash(password,record?.salt||'invalid')!==record?.password_hash) fail('E-mail ou senha incorretos.',401);
    const value=crypto.randomUUID();await db.run('DELETE FROM sessions WHERE expires_at<?',now);
    await db.run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)',await digest(value),record.id,now+604800000);
    return json({name:record.name,email:record.email},200,{'Set-Cookie':cookie(value,604800)});
  }
  if(path==='notifications/ironpay'&&post){
    const hash=field(b.transaction_hash||b.hash,120),orderId=field(new URL(req.url).searchParams.get('order_id'),80);
    if(!hash||!/^[0-9a-f-]{36}$/i.test(orderId))return json({received:true});
    const order=await db.first('SELECT o.*,u.email AS account_email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=? AND o.provider=?',orderId,'ironpay');
    if(!order)return json({received:true});
    const payment=await providers.ironpay.read(env,hash,order);
    if(payment.product_hash!==env.IRONPAY_PRODUCT_HASH)fail('Produto da transação divergente.',409);
    if(payment.payer_email&&payment.payer_email.toLowerCase()!==order.account_email.toLowerCase())fail('Cliente da transação divergente.',409);
    if(order.payment_id&&order.payment_id!==hash)return json({received:true});
    if(!order.payment_id){
      await db.run("UPDATE orders SET payment_id=? WHERE id=? AND payment_id IS NULL AND payment_status IN ('novo','pendente')",hash,orderId);
      order.payment_id=(await db.first('SELECT payment_id FROM orders WHERE id=?',orderId))?.payment_id;
      if(order.payment_id!==hash)return json({received:true});
    }
    if(!await db.first('SELECT transaction_hash FROM payment_transactions WHERE transaction_hash=? AND order_id=?',hash,orderId)){
      await db.run('INSERT INTO payment_transactions(transaction_hash,order_id,status) VALUES (?,?,?) ON CONFLICT(transaction_hash) DO NOTHING',hash,orderId,'pendente');
    }
    await recordPayment(db,order,payment);return json({received:true});
  }
  if(!user) fail('Entre na sua conta para continuar.',401);
  if(path==='shipping'&&post) return json(await shipping(b.cep));
  if(path==='orders'&&!post) return json((await db.all('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC',user.id)).map(expose));
  if(path==='orders'&&post){
    if(!Number.isInteger(b.quantity)||b.quantity<1||b.quantity>20) fail('Quantidade inválida.');
    const a=b.address||{},q=await shipping(a.cep);
    const phone=documentDigits(a.phone),document=documentDigits(a.document);
    if(!/^\d{10,11}$/.test(phone))fail('Informe um celular com DDD.');
    if(!validCpfCnpj(document))fail('Informe um CPF ou CNPJ válido.');
    const address={...q,street:field(a.street),district:field(a.district),number:field(a.number,15),extra:field(a.extra),phone,document};
    if(!address.street||!address.number||!address.district) fail('Complete o endereço de entrega.');
    if(!/^[0-9a-f-]{36}$/.test(b.id||'')) fail('Identificador inválido.');
    await db.run('INSERT INTO orders(id,user_id,quantity,total_cents,shipping_cents,address,created_at,provider) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',b.id,user.id,b.quantity,price*b.quantity+q.fee,q.fee,JSON.stringify(address),new Date().toISOString(),provider);
    const saved=await db.first('SELECT * FROM orders WHERE id=? AND user_id=?',b.id,user.id);
    if(!saved) fail('Pedido inválido.');return json(expose(saved));
  }
  if(['pay','status'].includes(path)&&post){
    let o=await db.first('SELECT * FROM orders WHERE id=? AND user_id=?',field(b.id,80),user.id);
    if(!o) fail('Pedido não encontrado.',404);
    if(path==='pay'&&['recusado','cancelado'].includes(o.payment_status)){
      await db.run('DELETE FROM payment_attempts WHERE order_id=?',o.id);
      await db.run("UPDATE orders SET payment_id=NULL,payment_status='novo',payment_method=NULL WHERE id=? AND user_id=?",o.id,user.id);
      o=await db.first('SELECT * FROM orders WHERE id=? AND user_id=?',o.id,user.id);
    }
    const attempt=await db.first('SELECT * FROM payment_attempts WHERE order_id=?',o.id);
    if(!o.payment_id && path==='status')return json(attempt?{...expose(o),status:'pendente'}:expose(o));
    const gateway=providers[attempt?.gateway||o.provider];
    if(!gateway?.config(env).ready){
      if(path==='status')return json(await paymentView(db,o));
      fail('Configure o token, produto e oferta da IronPay para habilitar pagamentos.',503);
    }
    if(o.payment_id){
      try{return json(await recordPayment(db,o,await gateway.read(env,o.payment_id,o)))}
      catch{if(path==='status')return json(await paymentView(db,o));fail('Consulte o pagamento em Meus pedidos.',502)}
    }
    if(attempt)fail('O pagamento está sendo preparado. Consulte Meus pedidos em instantes.',409);
    const claim=crypto.randomUUID();
    await db.run('INSERT INTO payment_attempts(order_id,claim,gateway) VALUES (?,?,?) ON CONFLICT(order_id) DO NOTHING',o.id,claim,o.provider);
    const lock=await db.first('SELECT claim FROM payment_attempts WHERE order_id=?',o.id);
    if(lock?.claim!==claim)fail('Já existe um pagamento em processamento.',409);
    try{return json(await recordPayment(db,o,await gateway.charge(env,o,user,b.form||{})))}
    catch(e){
      if(e.declined)await db.run('DELETE FROM payment_attempts WHERE order_id=? AND claim=?',o.id,claim);
      fail(e.declined?e.message:'A confirmação está em andamento. Consulte Meus pedidos.',502);
    }
  }
  fail('Recurso não encontrado.',404);
 } catch(e){return json({error:e.status?e.message:'Não foi possível concluir. Tente novamente.'},e.status||500)}
}


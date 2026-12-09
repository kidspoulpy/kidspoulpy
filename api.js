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
const digits = value => String(value||'').replace(/\D/g,'');
function validCPF(value){
  const cpf=digits(value);
  if(!/^\d{11}$/.test(cpf)||/^([0-9])\1{10}$/.test(cpf))return false;
  for(let length=9;length<=10;length++){
    let sum=0;for(let i=0;i<length;i++)sum+=Number(cpf[i])*(length+1-i);
    let check=(sum*10)%11;if(check===10)check=0;if(check!==Number(cpf[length]))return false;
  }
  return true;
}
const validPhone=value=>{
  const phone=digits(value),ddd=phone.slice(0,2);
  return ['11','12','13','14','15','16','17','18','19','21','22','24','27','28','31','32','33','34','35','37','38','41','42','43','44','45','46','47','48','49','51','53','54','55','61','62','63','64','65','66','67','68','69','71','73','74','75','77','79','81','82','83','84','85','86','87','88','89','91','92','93','94','95','96','97','98','99'].includes(ddd)&&((phone.length===11&&phone[2]==='9')||(phone.length===10&&/[2-5]/.test(phone[2]||'')));
};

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
  const lookup=async(url,alternate=false)=>{
    const res=await fetch(url,{signal:AbortSignal.timeout(6000),headers:{Accept:'application/json'}});
    let body={};try{body=await res.json()}catch{}
    if(!res.ok){const error=Error('CEP provider response');error.notFound=res.status===404;throw error}
    if(body.erro){const error=Error('CEP not found');error.notFound=true;throw error}
    const address={localidade:alternate?body.localidade||body.city:body.localidade,uf:alternate?body.uf||body.state:body.uf,
      logradouro:alternate?body.logradouro||body.street:body.logradouro,bairro:alternate?body.bairro||body.neighborhood:body.bairro};
    if(!address.localidade||!address.uf)throw Error('CEP response incomplete');
    return address;
  };
  let data;
  try{
    data=await Promise.any([
      lookup('https://viacep.com.br/ws/'+cep+'/json/'),
      lookup('https://ceplite.com.br/cep/'+cep,true)
    ]);
  }catch(error){
    const failures=error.errors||[];
    if(failures.length===2&&failures.every(item=>item.notFound))fail('CEP não encontrado. Confira os números.');
    fail('A consulta de CEP está indisponível. Tente novamente.',503);
  }
  const key=await digest(data.uf+'|'+data.localidade.normalize('NFC'));
  return {cep,city:data.localidade,state:data.uf,street:data.logradouro||'',district:data.bairro||'',fee:401+parseInt(key.slice(0,8),16)%599};
}

async function recordPayment(db,o,payment){
    if(String(payment.external_reference)!==o.id||Math.round(payment.transaction_amount*100)!==o.total||payment.currency_id!=='BRL'||!payment.id) fail('Não foi possível conferir o pagamento.',502);
    if(o.payment && String(payment.id)!==o.payment){
      const attempt=await db.first('SELECT session_id FROM payment_attempts WHERE order_id=?',o.id);
      if(o.provider==='eaglepay'&&payment.payment_method_id==='credit_card'&&attempt?.session_id===o.payment&&o.status==='pendente'){
        await db.run('UPDATE orders SET payment=? WHERE id=? AND payment=?',String(payment.id),o.id,o.payment);o={...o,payment:String(payment.id)};
      }else fail('Pagamento divergente.',409);
    }
    const status=({approved:'pago',rejected:'recusado',cancelled:'cancelado',refunded:'estornado',partially_refunded:'estorno_parcial',charged_back:'contestado'})[payment.status]||'pendente';
    const pix=payment.point_of_interaction?.transaction_data;
    if(pix?.qr_code) await db.run('UPDATE payment_attempts SET code=?,qr_url=? WHERE order_id=?',pix.qr_code,/^https:\/\//i.test(pix.qr_url||'')?pix.qr_url:null,o.id);
    if(payment.cardSession)await db.run('UPDATE payment_attempts SET session_id=?,element_token=?,session_secret=?,compat_date=? WHERE order_id=?',payment.cardSession.sessionId,payment.cardSession.elementToken,payment.cardSession.sessionSecret,payment.cardSession.compatDate,o.id);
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
    const cached=await db.first('SELECT code,qr_url,session_id,element_token,session_secret,compat_date FROM payment_attempts WHERE order_id=?',o.id);
    const cardSession=cached?.session_id&&cached.session_id===o.payment?{sessionId:cached.session_id,elementToken:cached.element_token,sessionSecret:cached.session_secret,compatDate:cached.compat_date}:undefined;
    return {...expose(o),qr:pix?.qr_code_base64,code:pix?.qr_code||cached?.code,qrUrl:cached?.qr_url,cardSession};
}

export async function api(req,env,db,ip) {
 let path='unknown',stage='request';
 try {
  path=new URL(req.url).pathname.slice(5);const post=req.method==='POST';
  stage='method-check';
  if(!post && req.method!=='GET') fail('Método inválido.',405);
  if(post && req.headers.get('origin')){
    const requestUrl=new URL(req.url),origin=req.headers.get('origin');
    const allowed=new Set([requestUrl.origin]);
    if(env.PUBLIC_ORIGIN){try{allowed.add(new URL(env.PUBLIC_ORIGIN).origin)}catch{}}
    const forwardedHost=req.headers.get('x-forwarded-host')?.split(',')[0].trim();
    const forwardedProto=req.headers.get('x-forwarded-proto')?.split(',')[0].trim();
    if(forwardedHost&&['http','https'].includes(forwardedProto)){
      try{allowed.add(new URL(`${forwardedProto}://${forwardedHost}`).origin)}catch{}
    }
    let accepted=allowed.has(origin);
    if(!accepted&&env.NODE_ENV!=='production'){
      try{
        const source=new URL(origin),loopback=new Set(['localhost','127.0.0.1','[::1]']);
        accepted=loopback.has(source.hostname)&&loopback.has(requestUrl.hostname)&&source.protocol===requestUrl.protocol;
      }catch{}
    }
    if(!accepted)fail('Origem inválida.',403);
  }
  let b={},raw;
  if(post){if(!req.headers.get('content-type')?.startsWith('application/json')) fail('Envie JSON.',415);
    raw=await req.text();if(raw.length>16000) fail('Dados muito longos.',413);try{b=JSON.parse(raw)}catch{fail('Dados inválidos.')}}
  stage='session-read';
  const token=(req.headers.get('cookie')||'').match(/(?:^|;\s*)poulpy=([0-9a-f-]{36})/)?.[1];
  const session=token?await digest(token):'';
  const user=session?await db.first('SELECT u.id,u.name,u.email FROM users u JOIN sessions s ON s.uid=u.id WHERE s.token=? AND s.expiry>?',session,Date.now()):null;
  const provider=env.PAYMENT_PROVIDER||'eaglepay';
  const providerConfig=providers[provider]?.config(env)||{};
  const providerReady=Boolean(providerConfig.ready||providerConfig.pixReady||providerConfig.cardReady);
  const price=Number(env.BOOK_PRICE_CENTS||4990);
  if(!Number.isSafeInteger(price)||price<=0) fail('Preço indisponível.',503);
  if(path==='store'&&!post) return json({price,user,ready:providerReady,checkoutSelected:false,checkoutReady:false,pixReady:Boolean(providerConfig.pixReady??providerReady),cardReady:Boolean(providerConfig.cardReady),publicKey:''});
  const cookie=(value,age)=>'poulpy='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age+((new URL(req.url).protocol==='https:'||env.COOKIE_SECURE==='true')?'; Secure':'');
  if(path==='logout'&&post){await db.run('DELETE FROM sessions WHERE token=?',session);return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
  if(['login','register'].includes(path)&&post) {
    stage='auth-attempt-limit';
    const email=field(b.email,254).toLowerCase(),name=field(b.name,80),password=b.password;
    if(!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length>256) fail('Confira o e-mail e a senha.');
    if(path==='register' && (name.length<2||password.length<8)) fail('Informe seu nome e uma senha com pelo menos 8 caracteres.');
    const now=Date.now(),bucket=await digest(ip+'|'+path);
    await db.run('DELETE FROM attempts WHERE expiry<?',now);
    await db.run('INSERT INTO attempts VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=attempts.count+1',bucket,now+600000);
    if((await db.first('SELECT count FROM attempts WHERE bucket=?',bucket)).count>35) fail('Aguarde alguns minutos para tentar novamente.',429);
    stage='auth-user-lookup';
    let record=await db.first('SELECT * FROM users WHERE email=?',email);
    if(path==='register'){
      if(record) fail('Esse e-mail já tem cadastro. Entre para continuar.',409);
      const salt=crypto.randomUUID(),id=crypto.randomUUID(),hash=await passwordHash(password,salt);
      stage='auth-user-create';
      await db.run('INSERT INTO users (id,name,email,salt,hash) VALUES (?,?,?,?,?)',id,name,email,salt,hash);record={id,name,email};
    } else if(await passwordHash(password,record?.salt||'invalid')!==record?.hash) fail('E-mail ou senha incorretos.',401);
    const value=crypto.randomUUID();await db.run('DELETE FROM sessions WHERE expiry<?',now);
    stage='auth-session-create';
    await db.run('INSERT INTO sessions (token,uid,expiry) VALUES (?,?,?)',await digest(value),record.id,now+604800000);
    return json({name:record.name,email:record.email},200,{'Set-Cookie':cookie(value,604800)});
  }
  if(path==='notifications/ironpay'&&post){
    if(!env.IRONPAY_API_TOKEN)return json({ok:false},503);
    const id=field(b.transaction_hash||b.hash||b.data?.transaction_hash,120);
    if(!id)return json({ok:true});
    const orderId=field(new URL(req.url).searchParams.get('order_id'),80);
    if(!/^[0-9a-f-]{36}$/i.test(orderId))return json({ok:true});
    const order=await db.first('SELECT * FROM orders WHERE id=? AND provider=?',orderId,'ironpay');
    if(!order)return json({ok:true});
    const payment=await providers.ironpay.read(env,id,order);
    if(!order.payment||order.payment===payment.id)await recordPayment(db,order,payment);
    return json({ok:true});
  }
  if(path==='notifications/cakto'&&post){
    if(!env.CAKTO_WEBHOOK_SECRET)return json({ok:false},503);
    const timestamp=req.headers.get('x-cakto-timestamp')||'',signature=req.headers.get('x-cakto-signature')||'';
    if(!/^\d{1,12}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||!/^v1=[a-f0-9]{64}$/i.test(signature))return json({error:'Assinatura inválida.'},401);
    const key=await crypto.subtle.importKey('raw',encoder.encode(env.CAKTO_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const expected=hex(await crypto.subtle.sign('HMAC',key,encoder.encode(`${timestamp}.${raw}`)));
    const received=signature.slice(3).toLowerCase();let diff=received.length^expected.length;
    for(let i=0;i<Math.max(received.length,expected.length);i++)diff|=(received.charCodeAt(i)||0)^(expected.charCodeAt(i)||0);
    if(diff!==0)return json({error:'Assinatura inválida.'},401);
    const event=field(b.event,100),items=Array.isArray(b.data)?b.data:[b.data||{}];
    if(!['purchase_approved','payment.approved','purchase_refunded','purchase_chargeback','purchase_canceled','purchase_cancelled'].includes(event))return json({ok:true});
    for(const item of items){
      const id=field(item.id,120);if(!id)continue;
      const order=await db.first('SELECT * FROM orders WHERE payment=? AND provider=?',id,'cakto');
      if(!order)continue;
      const payment=await providers.cakto.read(env,id,order);
      await recordPayment(db,order,payment);
    }
    return json({ok:true});
  }
  if(path==='notifications/eaglepay'&&post){
    const secret=env.EAGLE_SECRET_KEY;if(!secret)return json({ok:false},503);
    const timestamp=req.headers.get('x-eagle-timestamp')||'',signature=req.headers.get('x-eagle-signature')||'';
    if(!/^\d{1,12}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||!/^sha256=[a-f0-9]{64}$/i.test(signature))return json({error:'Assinatura inválida.'},401);
    const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
    const expected='sha256='+hex(await crypto.subtle.sign('HMAC',key,encoder.encode(`${timestamp}.${raw}`)));
    const received=signature.toLowerCase();let diff=received.length^expected.length;
    for(let i=0;i<Math.max(received.length,expected.length);i++)diff|=(received.charCodeAt(i)||0)^(expected.charCodeAt(i)||0);
    if(diff!==0)return json({error:'Assinatura inválida.'},401);
    const txId=field(b.transactionId||b.id,120);if(!txId)return json({ok:true});
    let orderId=field(new URL(req.url).searchParams.get('order_id'),80);
    if(!/^[0-9a-f-]{36}$/i.test(orderId))orderId=field(b.externalId,80);
    let order=/^[0-9a-f-]{36}$/i.test(orderId)?await db.first('SELECT * FROM orders WHERE id=? AND provider=?',orderId,'eaglepay'):null;
    if(!order)order=await db.first('SELECT * FROM orders WHERE payment=? AND provider=?',txId,'eaglepay');
    if(!order)return json({ok:true});
    const payment=await providers.eaglepay.read(env,txId,order);
    if(b.enStatusTransaction==='paid'&&payment.status!=='approved')return json({ok:false},503);
    await recordPayment(db,order,payment);return json({ok:true});
  }
  if(!user) fail('Entre na sua conta para continuar.',401);
  if(path==='profile'&&!post){
    const profile=await db.first('SELECT phone,document,cep,street,number,district,extra,city,state FROM user_profiles WHERE user_id=?',user.id);
    return json({name:user.name,email:user.email,...(profile||{phone:'',document:'',cep:'',street:'',number:'',district:'',extra:'',city:'',state:''})});
  }
  if(path==='profile'&&post){
    const name=field(b.name,80),phone=digits(b.phone),document=digits(b.document),cep=digits(b.cep);
    if(name.length<2)fail('Informe seu nome completo.');
    if(!validPhone(phone))fail('Informe um telefone válido com DDD.');
    if(!validCPF(document))fail('Informe um CPF válido.');
    if(!/^\d{8}$/.test(cep))fail('Informe um CEP com oito dígitos.');
    const place=await shipping(cep),street=field(b.street),number=field(b.number,15),district=field(b.district),extra=field(b.extra);
    if(!street||!number||!district)fail('Complete rua, número e bairro.');
    await db.run('UPDATE users SET name=? WHERE id=?',name,user.id);
    await db.run(`INSERT INTO user_profiles (user_id,phone,document,cep,street,number,district,extra,city,state,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET phone=EXCLUDED.phone,document=EXCLUDED.document,cep=EXCLUDED.cep,street=EXCLUDED.street,number=EXCLUDED.number,district=EXCLUDED.district,extra=EXCLUDED.extra,city=EXCLUDED.city,state=EXCLUDED.state,updated_at=EXCLUDED.updated_at`,
      user.id,phone,document,cep,street,number,district,extra,place.city,place.state,new Date().toISOString());
    return json({name,email:user.email,phone,document,cep,street,number,district,extra,city:place.city,state:place.state});
  }
  if(path==='shipping'&&post) return json(await shipping(b.cep));
  if(path==='orders'&&!post) return json((await db.all('SELECT * FROM orders WHERE uid=? ORDER BY created DESC',user.id)).map(expose));
  if(path==='orders'&&post){
    if(!Number.isInteger(b.quantity)||b.quantity<1||b.quantity>20) fail('Quantidade inválida.');
    const a=b.address||{},q=await shipping(a.cep);
    const address={...q,street:field(a.street),district:field(a.district),number:field(a.number,15),extra:field(a.extra)};
    if(!address.street||!address.number||!address.district) fail('Complete o endereço de entrega.');
    if(!validPhone(a.phone))fail('Informe um telefone válido com DDD.');
    if(!validCPF(a.document))fail('Informe um CPF válido.');
    address.phone=digits(a.phone);address.document=digits(a.document);
    if(!/^[0-9a-f-]{36}$/.test(b.id||'')) fail('Identificador inválido.');
    const orderProvider=provider;
    await db.run(`INSERT INTO user_profiles (user_id,phone,document,cep,street,number,district,extra,city,state,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET phone=EXCLUDED.phone,document=EXCLUDED.document,cep=EXCLUDED.cep,street=EXCLUDED.street,number=EXCLUDED.number,district=EXCLUDED.district,extra=EXCLUDED.extra,city=EXCLUDED.city,state=EXCLUDED.state,updated_at=EXCLUDED.updated_at`,
      user.id,address.phone,address.document,address.cep,address.street,address.number,address.district,address.extra,address.city,address.state,new Date().toISOString());
    await db.run('INSERT INTO orders(id,uid,quantity,total,shipping,address,created,provider) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',b.id,user.id,b.quantity,price*b.quantity+q.fee,q.fee,JSON.stringify(address),new Date().toISOString(),orderProvider);
    const saved=await db.first('SELECT * FROM orders WHERE id=? AND uid=?',b.id,user.id);
    if(!saved) fail('Pedido inválido.');return json(expose(saved));
  }
  if(['pay','status'].includes(path)&&post){
    const o=await db.first('SELECT * FROM orders WHERE id=? AND uid=?',b.id,user.id);
    if(!o) fail('Pedido não encontrado.',404);
    const attempt=await db.first('SELECT * FROM payment_attempts WHERE order_id=?',o.id);
    if(!o.payment && path==='status')return json(attempt?{...expose(o),status:'pendente'}:expose(o));
    const name=attempt?.gateway||(o.payment?o.provider:provider);
    const gateway=providers[name];
    const method=b.form?.payment_method_id||(o.method==='credit_card'?'credit_card':'pix');
    const config=gateway?.config(env)||{};
    const methodReady=method==='pix'?Boolean(config.pixReady??config.ready):Boolean(config.cardReady??config.ready);
    if(!gateway||!methodReady){
      if(path==='status')return json(await paymentView(db,o));
      fail('Esta forma de pagamento está indisponível no momento.',503);
    }
    if(o.payment&&attempt?.session_id===o.payment&&o.status==='pendente')return json(await paymentView(db,o));
    if(o.payment){
      try{return json(await recordPayment(db,o,await gateway.read(env,o.payment,o)))}
      catch{if(path==='status')return json(await paymentView(db,o));fail('Consulte o pagamento em Meus pedidos.',502)}
    }
    if(attempt && name!==provider)fail('O pagamento está sendo confirmado. Consulte Meus pedidos.',409);
    const claim=crypto.randomUUID();
    if(!attempt){
      await db.run('INSERT INTO payment_attempts (order_id,claim,gateway) VALUES (?,?,?) ON CONFLICT(order_id) DO NOTHING',o.id,claim,name);
      const lock=await db.first('SELECT claim FROM payment_attempts WHERE order_id=?',o.id);
      if(lock.claim!==claim)fail('Já existe um pagamento em processamento.',409);
    }
    await db.run('UPDATE orders SET provider=? WHERE id=? AND payment IS NULL',name,o.id);
    try{return json(await recordPayment(db,o,await gateway.charge(env,o,user,b.form||{},db,ip)))}
    catch(e){
      if(e.declined && !attempt)await db.run('DELETE FROM payment_attempts WHERE order_id=? AND claim=?',o.id,claim);
      fail(e.declined?e.message:'A confirmação está em andamento. Consulte Meus pedidos.',502);
    }
  }
  fail('Recurso não encontrado.',404);
 } catch(e){
   if(!e.status)console.error('[poulpy-api]',{path,stage,name:e?.name||'Error',code:e?.code||'UNKNOWN'});
   return json({error:e.status?e.message:'Não foi possível concluir. Tente novamente.'},e.status||500);
 }
}

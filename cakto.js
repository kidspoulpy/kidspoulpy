const base='https://api.cakto.com.br/public_api/';
let tokenCache=null, tokenExpiry=0;
const fail=(message,status=502)=>{throw Object.assign(new Error(message),{status,declined:status>=400&&status<500})};
const digits=value=>String(value||'').replace(/\D/g,'');

async function accessToken(env){
  if(tokenCache&&Date.now()<tokenExpiry)return tokenCache;
  const response=await fetch(base+'token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.CAKTO_CLIENT_ID,client_secret:env.CAKTO_CLIENT_SECRET}),signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.access_token){console.error('[cakto] token rejected',{status:response.status});fail('As credenciais da Cakto API estão inválidas ou sem acesso.',503)}
  tokenCache=data.access_token;tokenExpiry=Date.now()+(Math.max(60,Number(data.expires_in||36000)-60))*1000;return tokenCache;
}
async function request(env,path,{method='GET',body,headers={}}={}){
  const token=await accessToken(env);
  const response=await fetch(new URL(path,base),{method,headers:{Authorization:`Bearer ${token}`,Accept:'application/json',...(body&&{'Content-Type':'application/json'}),...headers},...(body&&{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){console.error('[cakto] API rejected request',{status:response.status,path});fail(response.status===401||response.status===403?'A API da Cakto recusou as credenciais ou permissões.':'Não foi possível gerar o pagamento na Cakto.',response.status>=400&&response.status<500?422:502)}
  return data?.data||data;
}
async function offerForTotal(env,db,total){
  const product=env.CAKTO_PRODUCT_ID;
  let saved=await db.first('SELECT offer_id FROM cakto_offers WHERE product_id=? AND amount_cents=?',product,total);
  if(saved?.offer_id)return saved.offer_id;
  const price=(total/100).toFixed(2);
  const offer=await request(env,'offers/',{method:'POST',body:{name:`Poulpy · total ${price}`,price:Number(price),product}});
  if(!offer.id)fail('A Cakto não retornou a oferta do pedido.',502);
  await db.run(`INSERT INTO cakto_offers(product_id,amount_cents,offer_id,created_at) VALUES (?,?,?,?) ON CONFLICT(product_id,amount_cents) DO UPDATE SET offer_id=EXCLUDED.offer_id,created_at=EXCLUDED.created_at`,product,total,String(offer.id),new Date().toISOString());
  return String(offer.id);
}
function normalize(data,order){
  const status=String(data.status||'waiting_payment').toLowerCase();
  const mapped=({paid:'approved',approved:'approved',purchase_approved:'approved',waiting_payment:'pending',pending:'pending',refunded:'refunded',chargedback:'charged_back',chargeback:'charged_back',canceled:'cancelled',cancelled:'cancelled',failed:'rejected',refused:'rejected'})[status]||'pending';
  const amount=Number(data.amount??data.offer?.price??order.total/100);
  const code=data.pix?.qrCode||data.pix?.qr_code||null;
  return {id:String(data.id||data.transaction_hash||data.refId||''),external_reference:order.id,transaction_amount:amount,currency_id:'BRL',status:mapped,payment_method_id:'pix',product_id:String(data.product?.id||''),point_of_interaction:{transaction_data:{qr_code:code,qr_code_base64:null,qr_url:null}}};
}

export const cakto={
  config(env){return {ready:Boolean(env.CAKTO_CLIENT_ID&&env.CAKTO_CLIENT_SECRET&&env.CAKTO_PRODUCT_ID)}},
  async charge(env,order,user,form={},db,ip=''){
    let address={};try{address=typeof order.address==='string'?JSON.parse(order.address):order.address||{}}catch{}
    const phone=digits(address.phone),document=digits(address.document);
    if(!user?.name||!user?.email||!/^\d{10,11}$/.test(phone)||!/^\d{11}$/.test(document))fail('Confira nome, e-mail, celular e CPF antes de pagar.',400);
    const offerId=await offerForTotal(env,db,order.total);
    const fingerprint=String(form.fingerprint||'').slice(0,160)||`fp_${order.uid||order.id}`;
    const tracking={};for(const key of ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','sck'])if(typeof form.tracking?.[key]==='string'&&form.tracking[key].length<=200)tracking[key]=form.tracking[key];
    const payload={paymentMethod:'pix',customer:{name:user.name,email:user.email,phone:`55${phone}`,docType:'cpf',docNumber:document,fingerprint,...(ip&&{ip})},address:{country:'BR',state:address.state,city:address.city,zipcode:digits(address.cep),street:address.street,neighborhood:address.district,number:address.number,complement:address.extra||''},items:[{offerId,quantity:1,offerType:'main'}],...(Object.keys(tracking).length&&{metadata:tracking})};
    const data=await request(env,'payments/',{method:'POST',headers:{'X-Idempotency-Key':order.id},body:payload});
    const payment=normalize(data,order);
    if(!payment.id||!payment.point_of_interaction.transaction_data.qr_code)fail('A Cakto não retornou o código Pix.',502);
    if(payment.product_id!==String(env.CAKTO_PRODUCT_ID))fail('A Cakto retornou um produto diferente do pedido.',502);
    if(Math.round(payment.transaction_amount*100)!==order.total)fail('O total retornado pela Cakto não confere com o pedido.',502);
    const QRCode=(await import('qrcode')).default;
    payment.point_of_interaction.transaction_data.qr_code_base64=(await QRCode.toDataURL(payment.point_of_interaction.transaction_data.qr_code,{width:256,margin:1})).split(',')[1];
    return payment;
  },
  async read(env,id,order){
    const data=await request(env,`orders/${encodeURIComponent(id)}/`);
    const payment=normalize(data,order);
    if(!payment.id||payment.id!==String(id))fail('A Cakto retornou um pedido diferente.',502);
    if(payment.product_id!==String(env.CAKTO_PRODUCT_ID))fail('A Cakto retornou um produto diferente do pedido.',502);
    if(Math.round(payment.transaction_amount*100)!==order.total)fail('O total confirmado pela Cakto não confere com o pedido.',502);
    const QRCode=(await import('qrcode')).default;
    const code=payment.point_of_interaction.transaction_data.qr_code;
    if(code)payment.point_of_interaction.transaction_data.qr_code_base64=(await QRCode.toDataURL(code,{width:256,margin:1})).split(',')[1];
    return payment;
  }
};

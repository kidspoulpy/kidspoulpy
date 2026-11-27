const endpoint='https://hubgladepay.com/v1';
export async function verifyGladeSignature(secret,raw,header){
  if(!secret||!header)return false;
  const fields=Object.fromEntries(header.split(',').map(part=>part.trim().split('=')));
  if(!/^\d{10}$/.test(fields.t)||!/^([\da-f]{2}){32}$/i.test(fields.v1)||Math.abs(Date.now()/1000-Number(fields.t))>=300)return false;
  const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const signature=Uint8Array.from(fields.v1.match(/../g),byte=>parseInt(byte,16));
  return crypto.subtle.verify('HMAC',key,signature,enc.encode(fields.t+'.'+raw));
}
export function gladePayment(tx,order,creation=false){
  const cents=tx.amountCents??Math.round(Number(tx.amount)*100);
  const id=tx.publicId||tx.id;
  if(!id||cents!==order.total||(!creation&&tx.reference!==order.id)||(tx.type&&tx.type!=='DEPOSIT'))
    throw Error('Não foi possível conferir os dados do Pix.');
  const states={SETTLED:'approved',PAID:'approved',EXPIRED:'cancelled',CANCELLED:'cancelled',CANCELED:'cancelled',FAILED:'rejected',REFUNDED:'refunded'};
  const refunded=Number(tx.refundedAmount||0);
  return {id,external_reference:order.id,transaction_amount:cents/100,currency_id:'BRL',payment_method_id:'pix',
    status:refunded>0?(Math.round(refunded*100)>=cents?'refunded':'partially_refunded'):(states[tx.status]||'pending'),
    point_of_interaction:{transaction_data:{qr_code:tx.qrCodeText,qr_url:tx.qrCodeUrl}}};
}
async function gladeRequest(env,path,options={}){
  const res=await fetch(endpoint+path,{...options,redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+env.GLADEPAY_API_KEY,'Content-Type':'application/json'}});
  if(!res.ok)throw Object.assign(Error('Não foi possível consultar o Pix agora.'),{declined:[400,401,403,422].includes(res.status)});
  return res.json();
}
export const gladePay={
  config:env=>({ready:Boolean(env.GLADEPAY_API_KEY)}),
  async charge(env,order,user){
    const body={amountCents:order.total,reference:order.id,description:'Livro Educativo Interativo Sonoro',customerName:user.name,customerEmail:user.email};
    if(env.PUBLIC_ORIGIN)body.callbackUrl=new URL('/api/notifications/gladepay',env.PUBLIC_ORIGIN).href;
    const tx=await gladeRequest(env,'/deposito',{method:'POST',body:JSON.stringify(body)});
    if(tx.ok!==true||!tx.publicId||!tx.qrCodeText)throw Error('Aguardando confirmação da criação do Pix.');
    return gladePayment(tx,order,true);
  },
  async read(env,id,order){
    const result=await gladeRequest(env,'/transacoes/'+encodeURIComponent(id));
    return gladePayment(result.transaction||result.data||result,order);
  }
};

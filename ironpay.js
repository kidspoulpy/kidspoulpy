const base='https://api.ironpayapp.com.br/api/public/v1';
const digits=value=>String(value||'').replace(/\D/g,'');
const ironFail=(message,status=502)=>{throw Object.assign(new Error(message),{status,declined:status>=400&&status<500})};

async function request(env,path,{method='GET',body}={}){
  const url=new URL(path.replace(/^\/+/,''),base+'/');
  url.searchParams.set('api_token',env.IRONPAY_API_TOKEN);
  let response;
  try{
    response=await fetch(url,{method,headers:{Accept:'application/json','Content-Type':'application/json'},...(body&&{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
  }catch{throw Error('IronPay está indisponível. Tente novamente.');}
  let payload={};try{payload=await response.json()}catch{}
  if(!response.ok||payload.success===false){
    const status=response.status===401?503:response.status;
    const raw=payload.message||payload.error||payload.errors||payload.data?.message;
    const reason=typeof raw==='string'?raw:raw&&typeof raw==='object'?Object.entries(raw).map(([key,value])=>`${key}: ${Array.isArray(value)?value.join(', '):String(value)}`).join('; '):'';
    const safeReason=reason.replace(/[\r\n\t]+/g,' ').slice(0,220);
    console.error('[ironpay] rejected request',{status:response.status,reason:safeReason||undefined,requestId:response.headers.get('x-request-id')||undefined});
    ironFail(response.status===401?'Credencial ou configuração da IronPay inválida.':response.status===404?'Produto/oferta não encontrado na IronPay.':response.status<500&&safeReason?`IronPay: ${safeReason}`:'A IronPay não aceitou a transação.',response.ok?422:status);
  }
  return payload;
}

function normalize(payload,order,fallbackMethod='pix'){
  const data=payload?.data||payload;
  const rawStatus=String(data.payment_status||data.status||'pending').toLowerCase();
  const status=({paid:'approved',approved:'approved',pending:'pending',processing:'pending',canceled:'cancelled',cancelled:'cancelled',failed:'rejected',refused:'rejected',refunded:'refunded',chargeback:'charged_back',chargedback:'charged_back'})[rawStatus]||'pending';
  const pix=data.pix||{};
  const amount=Number(data.amount_total??data.amount);
  return {
    id:String(data.hash||data.transaction_hash||data.id||''),
    external_reference:order.id,
    transaction_amount:amount/100,
    currency_id:'BRL',
    status,
    payment_method_id:String(data.payment_method||fallbackMethod),
    payer_email:data.customer?.email||null,
    product_hash:data.product?.hash||data.cart?.[0]?.product_hash||data.items?.[0]?.hash||null,
    point_of_interaction:{transaction_data:{qr_code:pix.pix_qr_code||pix.qr_code||pix.copy_paste||null,qr_code_base64:pix.pix_base64||pix.qr_code_base64||null,qr_url:pix.pix_url||null}}
  };
}

export const ironPay={
  config(env){return {ready:Boolean(env.IRONPAY_API_TOKEN&&env.IRONPAY_PRODUCT_HASH&&env.IRONPAY_OFFER_HASH)};},
  async charge(env,order,user,form={}){
    const method=form.payment_method_id;
    if(!['pix','credit_card'].includes(method))ironFail('Escolha Pix ou cartão.',400);
    let address={};try{address=typeof order.address==='string'?JSON.parse(order.address):order.address||{}}catch{}
    const phone=digits(address.phone),document=digits(address.document);
    if(!/^\d{10,11}$/.test(phone)||!/^(?:\d{11}|\d{14})$/.test(document))ironFail('Complete um celular e CPF/CNPJ válidos no endereço.',400);
    const card=method==='credit_card'?form.card:null;
    if(method==='credit_card'&&(!card||!/^\d{13,19}$/.test(digits(card.number))||!String(card.holder_name||'').trim()||!/^\d{1,2}$/.test(String(card.exp_month||''))||!/^\d{2,4}$/.test(String(card.exp_year||''))||!/^\d{3,4}$/.test(String(card.cvv||''))))ironFail('Confira os dados do cartão.',400);
    const origin=(env.PUBLIC_ORIGIN||'https://kidspoulpy.vercel.app').replace(/\/$/,'');
    const postback=new URL('/api/notifications/ironpay',origin);postback.searchParams.set('order_id',order.id);
    const tracking={};for(const key of ['src','utm_source','utm_medium','utm_campaign','utm_term','utm_content'])if(typeof form.tracking?.[key]==='string'&&form.tracking[key].length<=200)tracking[key]=form.tracking[key];
    const subtotal=order.total-order.shipping;
    const unitPrice=subtotal/order.quantity;
    if(!Number.isSafeInteger(unitPrice)||unitPrice<1||!Number.isSafeInteger(order.shipping)||order.shipping<0)ironFail('Não foi possível conferir o valor do pedido.',400);
    const cart=[{product_hash:env.IRONPAY_PRODUCT_HASH,title:'Livro Educativo Interativo Sonoro Poulpy',price:unitPrice,quantity:order.quantity,operation_type:1,tangible:true}];
    const requestBody={amount:order.total,amount_shipping:order.shipping,offer_hash:env.IRONPAY_OFFER_HASH,payment_method:method,customer:{name:user.name,email:user.email,phone_number:phone,document,street_name:address.street,number:address.number,complement:address.extra,neighborhood:address.district,city:address.city,state:address.state,zip_code:digits(address.cep)},cart,installments:method==='credit_card'?3:1,expire_in_days:1,transaction_origin:'api',tracking,postback_url:postback.toString(),...(card&&{card:{number:digits(card.number),holder_name:String(card.holder_name).trim().slice(0,100),exp_month:Number(card.exp_month),exp_year:Number(card.exp_year),cvv:String(card.cvv)}})};
    const response=await request(env,'/transactions',{method:'POST',body:requestBody});
    return normalize(response,order,method);
  },
  async read(env,hash,order){
    const response=await request(env,'/transactions/'+encodeURIComponent(hash));
    const payment=normalize(response,order);
    if(!payment.id||payment.id!==String(hash))ironFail('A IronPay retornou outra transação.',502);
    return payment;
  }
};

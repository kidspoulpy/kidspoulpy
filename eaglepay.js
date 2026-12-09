const base='https://api.eaglepagamentos.com.br';
const digits=value=>String(value||'').replace(/\D/g,'');
const fail=(message,status=502)=>{throw Object.assign(new Error(message),{status,declined:status>=400&&status<500})};

async function request(env,path,{method='GET',body,key='secret'}={}){
  const headers={'X-Client-Id':env.EAGLE_CLIENT_ID,'Accept':'application/json'};
  headers[key==='public'?'X-Public-Key':'X-Secret-Key']=key==='public'?env.EAGLE_PUBLIC_KEY:env.EAGLE_SECRET_KEY;
  if(body)headers['Content-Type']='application/json';
  let response;
  try{response=await fetch(new URL(path,base),{method,headers,...(body&&{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)})}
  catch{fail('EaglePay está indisponível. Tente novamente.')}
  const data=await response.json().catch(()=>({}));
  if(!response.ok){console.error('[eaglepay] API rejected request',{status:response.status,path});fail(response.status===401||response.status===403?'As credenciais ou permissões da EaglePay foram recusadas.':'A EaglePay não aceitou a cobrança.',response.status>=400&&response.status<500?422:502)}
  return data?.data||data;
}
function addressOf(order){try{return typeof order.address==='string'?JSON.parse(order.address):order.address||{}}catch{return {}}}
function customerOf(order,user){
  const address=addressOf(order),phone=digits(address.phone),document=digits(address.document);
  if(!user?.name||!user?.email||!/^\d{10,11}$/.test(phone)||!/^\d{11}$/.test(document))fail('Confira nome, e-mail, celular e CPF antes de pagar.',400);
  return {name:user.name,email:user.email,phone,externalRef:String(user.id),document:{number:document,type:'cpf'}};
}
function postbackUrl(env,order){
  const origin=(env.PUBLIC_ORIGIN||'https://kidspoulpy.vercel.app').replace(/\/$/,'');
  const url=new URL('/api/notifications/eaglepay',origin);url.searchParams.set('order_id',order.id);return url.toString();
}
function transaction(data,order){
  const raw=String(data.status||data.enStatusTransaction||'processing').toLowerCase();
  const status=({completed:'approved',paid:'approved',approved:'approved',processing:'pending',pending:'pending',rejected:'rejected',refunded:'refunded',chargeback:'charged_back'})[raw]||'pending';
  const method=String(data.paymentMethod||data.payment_method||'pix').toLowerCase();
  const pix=data.pix||{};
  return {id:String(data.id||data.transactionId||''),external_reference:order.id,transaction_amount:Number(data.amount??data.value*100)/100,currency_id:'BRL',status,payment_method_id:method==='credit'?'credit_card':method,point_of_interaction:{transaction_data:{qr_code:pix.brcode||null,qr_code_base64:typeof pix.qrcode==='string'&&pix.qrcode.includes(',')?pix.qrcode.split(',')[1]:null,qr_url:null}}};
}

export const eaglePay={
  config(env){const pixReady=Boolean(env.EAGLE_CLIENT_ID&&env.EAGLE_PUBLIC_KEY),cardReady=Boolean(env.EAGLE_CLIENT_ID&&env.EAGLE_SECRET_KEY);return {ready:pixReady&&cardReady,pixReady,cardReady}},
  async charge(env,order,user,form={}){
    const method=form.payment_method_id;
    if(!['pix','credit_card'].includes(method))fail('Escolha Pix ou cartão.',400);
    const customer=customerOf(order,user),address=addressOf(order);
    const payload={amount:order.total,paymentMethod:method==='pix'?'pix':'credit',currency:'BRL',customer,items:[{title:'Livro Educativo Interativo Sonoro Poulpy',unitPrice:4990,quantity:order.quantity,tangible:true,externalRef:'poulpy-book'},...(order.shipping>0?[{title:'Frete',unitPrice:order.shipping,quantity:1,tangible:true,externalRef:'poulpy-shipping'}]:[])],postbackUrl:postbackUrl(env,order)};
    if(method==='pix'){
      const data=await request(env,'/api/v1/public/payment/transaction',{method:'POST',body:{...payload,pix:{expiresInDays:1},metadata:order.id},key:'public'});
      const payment=transaction(data,order);
      if(!payment.id||!payment.point_of_interaction.transaction_data.qr_code)fail('A EaglePay não retornou os dados do Pix.',502);
      if(Math.round(payment.transaction_amount*100)!==order.total)fail('O total retornado pela EaglePay não confere com o pedido.',502);
      return payment;
    }
    const data=await request(env,'/api/v1/payment/transaction',{method:'POST',body:payload,key:'secret'});
    if(!data.sessionId||!data.elementToken||!data.sessionSecret||!data.compatDate)fail('A EaglePay não retornou uma sessão de cartão completa.',502);
    return {id:String(data.sessionId),external_reference:order.id,transaction_amount:order.total/100,currency_id:'BRL',status:'pending',payment_method_id:'credit_card',cardSession:{sessionId:String(data.sessionId),elementToken:String(data.elementToken),sessionSecret:String(data.sessionSecret),compatDate:String(data.compatDate)}};
  },
  async read(env,id,order){
    const data=await request(env,`/api/v1/public/payment/transaction/${encodeURIComponent(id)}`,{key:'secret'});
    const payment=transaction(data,order);
    if(!payment.id||payment.id!==String(id))fail('A EaglePay retornou uma transação diferente.',502);
    if(Math.round(payment.transaction_amount*100)!==order.total)fail('O valor confirmado pela EaglePay não confere com o pedido.',502);
    return payment;
  }
};

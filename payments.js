import {gladePay} from './gladepay.js';
const base = 'https://api.mercadopago.com';
async function request(env, path, options = {}) {
  const response = await fetch(base + path, {...options, signal: AbortSignal.timeout(15000),
    headers: {Authorization: 'Bearer ' + env.MP_ACCESS_TOKEN, 'Content-Type':'application/json', ...options.headers}});
  const body = await response.json();
  if (!response.ok) throw new Error('O pagamento não foi confirmado. Verifique os dados e tente novamente.');
  return body;
}
const mercadoPago = {
  config(env) { return {ready: Boolean(env.MP_PUBLIC_KEY && env.MP_ACCESS_TOKEN), publicKey: env.MP_PUBLIC_KEY || ''}; },
  async charge(env, order, user, form) {
    const pix = form.payment_method_id === 'pix';
    if (!pix) {
      if(Number(form.installments)!==3 || !/^\d{6,8}$/.test(form.bin||'')) throw Object.assign(Error('Selecione o parcelamento em 3x.'),{declined:true});
      const params=new URLSearchParams({amount:(order.total/100).toFixed(2),bin:form.bin,payment_method_id:form.payment_method_id});
      const plans=await request(env,'/v1/payment_methods/installments?'+params);
      const free=plans.some(plan=>String(plan.issuer?.id)===String(form.issuer_id) && plan.payer_costs?.some(cost=>
        cost.installments===3 && Number(cost.installment_rate)===0 && Math.round(cost.total_amount*100)===order.total));
      if(!free)throw Object.assign(Error('O parcelamento sem juros está indisponível para este cartão. Escolha Pix ou outro cartão.'),{declined:true});
      const methods = await request(env, '/v1/payment_methods');
      if (!form.token || !methods.some(m => m.id === form.payment_method_id && m.payment_type_id === 'credit_card'))
        throw new Error('Selecione Pix ou cartão de crédito.');
    }
    const payer = {email:user.email};
    if (form.payer?.identification) payer.identification = {type:form.payer.identification.type,number:form.payer.identification.number};
    return request(env, '/v1/payments', {method:'POST', headers:{'X-Idempotency-Key':order.id},
      body: JSON.stringify({transaction_amount:order.total / 100, external_reference:order.id,
        description:'Livro Educativo Interativo Sonoro Poulpy', payment_method_id:form.payment_method_id,
        payer, ...(env.PUBLIC_ORIGIN && {notification_url:new URL('/api/notifications/mercadopago',env.PUBLIC_ORIGIN).href}), ...(!pix && {token:form.token, installments:3, issuer_id:form.issuer_id})})});
  },
  read(env, id) { return request(env, '/v1/payments/' + encodeURIComponent(id)); }
};
export const providers = {mercadopago:mercadoPago,gladepay:gladePay};

let loading;
async function loadSDK(){
  if(window.MercadoPago)return;
  loading ||= new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://sdk.mercadopago.com/js/v2';script.onload=resolve;
    script.onerror=()=>{loading=null;script.remove();reject(Error('Não foi possível carregar o pagamento. Tente novamente.'))};
    document.head.append(script);
  });await loading;
}
export async function mount({element,publicKey,total,email,submit,report,isCurrent}){
  await loadSDK();if(!isCurrent())return;
  const mp=new MercadoPago(publicKey,{locale:'pt-BR'});
  return mp.bricks().create('payment',element,{
    initialization:{amount:total/100,payer:{email}},
    customization:{paymentMethods:{creditCard:'all',minInstallments:3,maxInstallments:3}},
    callbacks:{onReady:()=>{},onError:()=>report('Confira os dados de pagamento.'),onSubmit:({formData},additional)=>submit({...formData,bin:additional?.bin})}
  });
}
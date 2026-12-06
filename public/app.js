const $ = selector => document.querySelector(selector);
const panel = $('#panel'), screen = $('#screen');
const money = cents => (cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let store = {price:4990}, quantity = Math.max(0,Math.min(20,parseInt(localStorage.getItem('poulpy-cart'))||0));
let address = {}, quote, next = '', checkoutId, brick, view=0;
let checkoutEventId='';
const clipTitles={letras:'O alfabeto ganha voz',animais:'Quem é esse bicho?',frutas:'Uma feira de descobertas'};
const titles={estorno_parcial:'Estorno parcial',novo:'Aguardando pagamento',pendente:'Pagamento em análise',pago:'Pagamento aprovado',recusado:'Pagamento recusado',cancelado:'Pagamento cancelado',estornado:'Pagamento estornado',contestado:'Pagamento contestado'};
const productId='poulpy-livro-sonoro';
function metaTrack(event,params={},eventId){if(typeof window.fbq!=='function')return;eventId?window.fbq('track',event,params,{eventID:eventId}):window.fbq('track',event,params)}
function metaProductParams(count=quantity){return {content_ids:[productId],content_name:'Livro Educativo Interativo Sonoro Poulpy',content_type:'product',value:store.price*count/100,currency:'BRL',num_items:count}}
function metaOrderParams(order){return {...metaProductParams(order.quantity),value:order.total/100}}
function metaPurchase(order){
  const key='poulpy-meta-purchases';let ids=[];try{ids=JSON.parse(localStorage.getItem(key)||'[]')}catch{}
  if(ids.includes(order.id))return;ids.push(order.id);try{localStorage.setItem(key,JSON.stringify(ids.slice(-100)))}catch{}
  metaTrack('Purchase',metaOrderParams(order),order.id);
}
async function api(path,body){
  const res=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();if(!res.ok) throw Error(data.error||'Tente novamente.');return data;
}
function sync(){
  $('#count').textContent=quantity;localStorage.setItem('poulpy-cart',quantity);
  $('#price').textContent=money(store.price);$('#accountLabel').textContent=store.user?'Minha conta':'Entrar';
}
const ready=api('store').then(data=>{store=data;sync();metaTrack('ViewContent',metaProductParams(1))}).catch(()=>{});sync();
function display(title,html){
  view++;brick?.unmount();brick=null;screen.innerHTML='<h2 id="dialogTitle">'+title+'</h2>'+html+'<p id="notice" role="status"></p>';
  panel.setAttribute('aria-labelledby','dialogTitle');if(!panel.open)panel.showModal();panel.scrollTop=0;
}
function notice(message,error=false){const n=$('#notice');if(n){n.className=error?'error':'muted';n.textContent=message}}
function busy(button,flag){if(button){button.disabled=flag;button.classList.toggle('loading',flag)}}
const primary=(label,action)=>'<button class="primary wide" data-action="'+action+'">'+label+'</button>';
function cart(){
  display('Seu carrinho',quantity?`<div class="cartLine"><img src="/assets/livro.webp" alt=""><div><h3>Livro Educativo Interativo Sonoro</h3><div class="stepper"><button data-action="minus" aria-label="Diminuir quantidade">−</button><b>${quantity}</b><button data-action="plus" aria-label="Aumentar quantidade" ${quantity>=20?'disabled':''}>+</button></div></div></div><div class="line"><span>Subtotal</span><b>${money(quantity*store.price)}</b></div><p class="muted">O frete é calculado pelo CEP de entrega.</p>${primary('Continuar compra','checkout')}`:'<p>Seu carrinho está vazio.</p>'+primary('Escolher meu livro','buy'));
}
function auth(mode='login'){
  const reg=mode==='register';
  display(reg?'Crie sua conta':'Entre na sua conta',`<div class="switches"><button data-action="login" class="${reg?'':'on'}">Entrar</button><button data-action="register" class="${reg?'on':''}">Criar conta</button></div><form id="authForm" data-mode="${mode}">${reg?'<label>Seu nome<input name="name" required minlength="2" maxlength="80" autocomplete="name"></label>':''}<label>E-mail<input type="email" required name="email" autocomplete="email" maxlength="254"></label><label>Senha<input type="password" name="password" required ${reg?'minlength="8" placeholder="Pelo menos 8 caracteres"':''} autocomplete="${reg?'new-password':'current-password'}"></label><button class="primary">${reg?'Criar conta':'Entrar'}</button></form>`);
}
function account(){
  if(!store.user){auth();return}
  display('Minha conta',`<p><strong>${esc(store.user.name)}</strong><br>${esc(store.user.email)}</p>${primary('Meus pedidos','orders')}<button class="secondary wide" data-action="logout">Sair da conta</button>`);
}
function checkout(){
  if(!quantity){cart();return}
  if(!checkoutEventId){checkoutEventId=crypto.randomUUID();metaTrack('InitiateCheckout',metaProductParams())}
  if(!store.user){next='checkout';auth('register');return}
  delivery();
}
function delivery(){
  display('Entrega',`<form id="zipForm"><label>CEP de entrega<input name="cep" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" maxlength="9" required pattern="[0-9]{5}-?[0-9]{3}" value="${esc(address.cep)}"></label><button class="secondary" type="submit">Calcular frete</button></form><div id="addressArea"></div>`);
  if(quote) addressFields();
}
function addressFields(){
  const inputs=[['phone','Celular com DDD','tel'],['document','CPF ou CNPJ','off'],['street','Rua ou avenida','address-line1'],['number','Número','off'],['district','Bairro','off'],['extra','Complemento (opcional)','address-line2']];
  $('#addressArea').innerHTML=`<p>${esc(quote.city)} · ${esc(quote.state)} <b> · Frete ${money(quote.fee)}</b></p><form id="addressForm">${inputs.map(([key,label,auto])=>`<label>${label}<input name="${key}" value="${esc(address[key])}" maxlength="${key==='document'?18:key==='phone'?20:120}" autocomplete="${auto}" ${['phone','document'].includes(key)?'inputmode="numeric"':''} ${key==='extra'?'':'required'}></label>`).join('')}<div class="line"><span>Total com frete</span><strong>${money(store.price*quantity+quote.fee)}</strong></div><button class="primary">Ir para pagamento</button></form>`;
}
async function payment(o){
  display('Pagamento',`<div class="line"><span>${o.quantity} livro(s) + frete</span><strong>${money(o.total)}</strong></div><div id="paymentBrick"></div>`);const ticket=view;
  if(store.checkoutSelected){
    notice('Abrindo o checkout seguro da IronPay…');
    try{const {url}=await api('checkout-url',{id:o.id});if(ticket===view)location.assign(url)}catch(err){if(ticket===view)notice(err.message,true)}
    return;
  }
  if(!store.ready){notice('O pagamento ainda está sendo configurado. Seu pedido ficou salvo em Meus pedidos.');screen.insertAdjacentHTML('beforeend',primary('Meus pedidos','orders'));return}
  const container=$('#paymentBrick');container.innerHTML=`<div class="switches"><button id="selectPix">Pix</button><button id="selectCard">Cartão · 3x</button></div><div id="methodBody"></div>`;
  const tracking=Object.fromEntries(['utm_source','utm_medium','utm_campaign','utm_term','utm_content','src','sck'].map(key=>[key,new URLSearchParams(location.search).get(key)||'']));
  function select(method){
    $('#selectPix').classList.toggle('on',method==='pix');$('#selectCard').classList.toggle('on',method==='credit_card');const area=$('#methodBody');area.replaceChildren();notice('');
    if(method==='pix'){
      area.innerHTML='<p>Gere seu QR Code e pague no aplicativo do seu banco ou copie o código Pix.</p><button class="primary wide" type="button">Gerar Pix</button>';
      area.querySelector('button').onclick=async e=>{const button=e.currentTarget;busy(button,true);try{metaTrack('AddPaymentInfo',{...metaOrderParams(o),payment_method:'pix'});const result=await api('pay',{id:o.id,form:{payment_method_id:'pix',tracking}});if(ticket===view)resultView(result)}catch(err){if(ticket===view)notice(err.message,true)}finally{busy(button,false)}};return;
    }
    area.innerHTML=`<form id="cardForm" data-order="${esc(o.id)}" data-total="${o.total}" data-quantity="${o.quantity}"><label>Número do cartão<input name="number" inputmode="numeric" autocomplete="cc-number" required minlength="13" maxlength="23"></label><label>Nome impresso no cartão<input name="holder_name" autocomplete="cc-name" required maxlength="100"></label><div class="line"><label>Validade (mês)<input name="exp_month" inputmode="numeric" autocomplete="cc-exp-month" required minlength="1" maxlength="2" placeholder="MM"></label><label>Ano<input name="exp_year" inputmode="numeric" autocomplete="cc-exp-year" required minlength="2" maxlength="4" placeholder="AAAA"></label></div><label>CVV<input name="cvv" inputmode="numeric" autocomplete="cc-csc" required minlength="3" maxlength="4"></label><p class="muted">Parcelamento em 3 vezes, sujeito às condições do cartão.</p><button class="primary wide">Pagar com cartão</button></form>`;
  }
  $('#selectPix').onclick=()=>select('pix');$('#selectCard').onclick=()=>select('credit_card');select('pix');
}
const deliverySteps=[
  'saiu_loja','chegou_correio','em_preparacao','saiu_entrega_1',
  'chegou_proximo_estado','chegou_estado','chegou_proximo_cidade',
  'chegou_cidade','no_correio_cidade','saiu_entrega_final','entregue'
];
function deliveryLabels(o){
  const city=o.city?esc(o.city):'sua cidade', state=o.state?esc(o.state):'seu estado';
  return [
    'Saiu da loja',
    'Chegou no correio',
    'Em preparação',
    'Saiu para entrega',
    `Chegou próximo ao estado do CEP`,
    `Chegou no estado (${state})`,
    `Chegou próximo à cidade`,
    `Chegou na cidade (${city})`,
    `Preparando no correio de ${city}`,
    'Saiu para entrega final',
    'Entregue',
  ];
}
function tracker(o){
 const labels=deliveryLabels(o);
 const current=Math.max(0,deliverySteps.indexOf(o.deliveryStatus||deliverySteps[0]));
 const pct=Math.round(current/(deliverySteps.length-1)*100);
 return `<section class="tracking"><div class="tracking-head"><div><small>ACOMPANHAMENTO</small><h3>Seu pedido está: ${labels[current]}</h3></div><span class="tracking-icon">▰</span></div><div class="track-progress" role="progressbar" aria-label="Progresso do pedido" aria-valuemin="1" aria-valuemax="${deliverySteps.length}" aria-valuenow="${current+1}"><span style="width:${pct}%"></span></div><ol class="track-steps">${labels.map((label,index)=>`<li class="${index<current?'done':index===current?'current':''}"><span></span><div><b>${label}</b><small>${index<current?'Etapa concluída':index===current?'Atualização confirmada':'Aguardando atualização'}</small></div></li>`).join('')}</ol><p class="track-note">Cada etapa avança a cada 24 horas.</p></section>`;
}
function showTracking(o){display('Acompanhar pedido',`<p>Pedido <b>#${esc(o.id.slice(0,8).toUpperCase())}</b></p>${tracker(o)}`)}
async function trackOrder(id){const rows=await api('orders');const order=rows.find(item=>item.id===id);if(!order)throw Error('Pedido não encontrado.');showTracking(order)}
function resultView(o){
  if(o.status==='pago'){metaPurchase(o);if(o.id===checkoutId){quantity=0;checkoutId=null;checkoutEventId='';sync()}}
  display(o.code && o.status==='pendente'?'Pague com Pix':(titles[o.status]||'Seu pedido'),`<p>Pedido <b>#${esc(o.id.slice(0,8).toUpperCase())}</b> · ${money(o.total)}</p>${o.code?`<p>Escaneie o QR Code no aplicativo do seu banco ou copie o código Pix.</p>${o.qrUrl?`<img class="qr" alt="QR Code Pix" referrerpolicy="no-referrer" src="${esc(o.qrUrl)}">`:o.qr?`<img class="qr" alt="QR Code Pix" src="data:image/png;base64,${esc(o.qr)}">`:''}<label>Pix copia e cola<input id="pixCode" readonly value="${esc(o.code)}"></label><button class="secondary wide" data-action="copy">Copiar código Pix</button>`:''}${o.status==='pago'?`<button class="secondary wide" data-track="${esc(o.id)}">Acompanhar pedido</button>`:''}${primary('Ver meus pedidos','orders')}`);
  if(o.status==='pendente'){
    const ticket=view;
    async function refresh(){
      if(view!==ticket||!panel.open)return;
      if(!document.hidden){try{const updated=await api('status',{id:o.id});
        if(view!==ticket)return;
        if(updated.status!=='pendente'||(!o.code&&updated.code)){resultView(updated);return}
      }catch{/* A consulta seguinte retoma após uma falha de rede. */}}
      if(view===ticket)setTimeout(refresh,6500);
    }
    setTimeout(refresh,6500);
  }
}
async function orders(){
  if(!store.user){next='orders';auth();return}
  display('Meus pedidos','<p class="loading">Carregando pedidos…</p>');const ticket=view;
  const rows=await api('orders');if(view!==ticket)return;
  display('Meus pedidos',rows.length?rows.map(o=>`<div class="order"><div class="line"><b>#${esc(o.id.slice(0,8).toUpperCase())}</b><span>${money(o.total)}</span></div><p>${o.quantity} livro(s) · ${new Date(o.created).toLocaleDateString('pt-BR')}</p><p>${titles[o.status]||'Em análise'}</p>${['novo','pendente','recusado','cancelado'].includes(o.status)?`<button class="secondary" data-order="${esc(o.id)}">${['recusado','cancelado'].includes(o.status)?'Tentar novamente':o.status==='novo'?'Abrir pagamento':'Consultar pagamento'}</button>`:''}${o.status==='pago'?`<button class="secondary" data-track="${esc(o.id)}">Acompanhar pedido</button>`:''}</div>`).join(''):'<p>Você ainda não fez pedidos.</p>'+primary('Escolher meu livro','buy'));
}
document.addEventListener('click',async e=>{
 const button=e.target.closest('[data-action],[data-order],[data-track]');if(!button)return;
 await ready;
 try{
 if(button.dataset.track){busy(button,true);await trackOrder(button.dataset.track);return}
  if(button.dataset.order){busy(button,true);let id=button.dataset.order;
  if(store.checkoutSelected){const {url}=await api('checkout-url',{id});location.assign(url);return}
  if(!store.ready){const o=(await api('orders')).find(r=>r.id===id);if(!o)throw Error('Pedido não encontrado.');await payment(o);return}
  const o=await api('status',{id});if(['novo','recusado','cancelado'].includes(o.status))await payment(o);else resultView(o);return}
 switch(button.dataset.action){
 case 'buy':if(!quantity){quantity=1;metaTrack('AddToCart',metaProductParams(1))}sync();cart();break;
 case 'minus':case 'plus':{const delta=button.dataset.action==='plus'?1:-1,previous=quantity;quantity=Math.max(0,Math.min(20,quantity+delta));if(delta>0&&quantity>previous)metaTrack('AddToCart',metaProductParams(1));checkoutId=null;checkoutEventId='';sync();cart();break}
 case 'cart':cart();break;case 'checkout':checkout();break;case 'account':next='';account();break;
 case 'login':case 'register':auth(button.dataset.action);break;case 'orders':await orders();break;
 case 'logout':await api('logout',{});store.user=null;address={};quote=null;checkoutId=null;next='';sync();panel.close();break;
 case 'demo':display('O livro em ação','<video controls playsinline autoplay preload="metadata" src="/assets/demo.mp4"></video>'+primary('Quero meu livro','buy'));break;
 case 'clip':{const slug=button.dataset.clip;if(!Object.hasOwn(clipTitles,slug))break;display(clipTitles[slug],`<video controls playsinline autoplay preload="metadata" poster="/assets/clip-${slug}.webp" src="/assets/clip-${slug}.mp4"></video>`+primary('Quero meu livro','buy'));break}
 case 'copy':{const input=$('#pixCode');try{await navigator.clipboard.writeText(input.value);notice('Código Pix copiado.')}catch{input.focus();input.select();notice(document.execCommand('copy')?'Código Pix copiado.':'Toque e segure para copiar o código selecionado.')}break}
 }
 }catch(err){notice(err.message,true)}finally{if(button.dataset.order)busy(button,false)}
});
document.addEventListener('input',e=>{if(e.target.name==='cep'){address.cep=e.target.value;quote=null;checkoutId=null;$('#addressArea').innerHTML=''}});
document.addEventListener('submit',async e=>{
 const f=e.target;if(!['authForm','zipForm','addressForm','cardForm'].includes(f.id))return;
 e.preventDefault();const button=f.querySelector('[type=submit],button'),data=Object.fromEntries(new FormData(f)),ticket=view;busy(button,true);notice('');
 try{
  if(f.id==='authForm'){
    store.user=await api(f.dataset.mode,data);sync();if(ticket!==view)return;
    if(f.dataset.mode==='register')metaTrack('CompleteRegistration');
    const destination=next;next='';if(destination==='checkout')checkout();else if(destination==='orders')await orders();else account();
  }
  if(f.id==='zipForm'){button.textContent='Calculando frete…';const q=await api('shipping',data);if(ticket!==view||f.elements.cep.value!==data.cep)return;quote=q;checkoutId=null;address={...q};addressFields();notice('Frete calculado.')}
  if(f.id==='addressForm'){const updated={...address,...data};if(JSON.stringify(updated)!==JSON.stringify(address))checkoutId=null;address=updated;checkoutId ||= crypto.randomUUID();const o=await api('orders',{id:checkoutId,address,quantity});if(ticket===view)await payment(o)}
  if(f.id==='cardForm'){metaTrack('AddPaymentInfo',{...metaOrderParams({total:Number(f.dataset.total),quantity:Number(f.dataset.quantity)}),payment_method:'credit_card'});const card={number:data.number,holder_name:data.holder_name,exp_month:data.exp_month,exp_year:data.exp_year,cvv:data.cvv};const result=await api('pay',{id:f.dataset.order,form:{payment_method_id:'credit_card',installments:3,card,tracking:Object.fromEntries(['utm_source','utm_medium','utm_campaign','utm_term','utm_content','src','sck'].map(key=>[key,new URLSearchParams(location.search).get(key)||'']))}});if(ticket===view)resultView(result)}
 }catch(err){if(ticket===view)notice(err.message,true)}finally{busy(button,false);if(f.id==='zipForm')button.textContent='Calcular frete'}
});
$('#close').onclick=()=>panel.close();panel.addEventListener('click',e=>{if(e.target===panel){const r=panel.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)panel.close()}});
panel.addEventListener('close',()=>{view++;brick?.unmount();brick=null;screen.replaceChildren();next=''});
const photos=[['livro','Capa do livro'],['alfabeto','Página do alfabeto'],['animais','Página dos animais'],['frutas','Página das frutas']];
const dots=$('.dots');photos.forEach(([file,label],i)=>{const b=document.createElement('button');b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',i===0);b.onclick=()=>{const img=$('#heroBook');img.src='/assets/'+file+'.webp';img.alt=label;img.classList.toggle('inside',i>0);[...dots.children].forEach(x=>x.setAttribute('aria-pressed',x===b))};dots.append(b)});
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
if(!reduce){const observer=new IntersectionObserver(entries=>entries.forEach(({isIntersecting,target})=>{if(isIntersecting){target.classList.remove('waiting');observer.unobserve(target)}}),{threshold:.06});
 document.querySelectorAll('.cards article,.endcap').forEach(el=>{el.classList.add('waiting');observer.observe(el)});
 const stage=$('.stage');
 let scheduled=false;
 function parallax(){stage.style.setProperty('--lift',Math.min(scrollY*0.065,20)+'px');scheduled=false}
 addEventListener('scroll',()=>{if(!scheduled){scheduled=true;requestAnimationFrame(parallax)}},{passive:true});
 stage.onpointermove=e=>{if(e.pointerType==='mouse'){const r=stage.getBoundingClientRect();stage.style.setProperty('--ry',((e.clientX-r.left)/r.width-.5)*13+'deg')}};stage.onpointerleave=()=>stage.style.setProperty('--ry','0deg');
}

const $ = selector => document.querySelector(selector);
const panel = $('#panel'), screen = $('#screen');
const money = cents => (cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digits = value => String(value||'').replace(/\D/g,'');
function maskCPF(value){return digits(value).slice(0,11).replace(/(\d{3})(\d)/,'$1.$2').replace(/(\d{3})(\d)/,'$1.$2').replace(/(\d{3})(\d{1,2})$/,'$1-$2')}
function maskPhone(value){const d=digits(value).slice(0,11);return d.length>10?d.replace(/(\d{2})(\d{5})(\d{0,4})/,'($1) $2-$3'):d.replace(/(\d{2})(\d{4})(\d{0,4})/,'($1) $2-$3')}
function maskCEP(value){return digits(value).slice(0,8).replace(/(\d{5})(\d)/,'$1-$2')}
function validCPF(value){const d=digits(value);if(d.length!==11||/^([0-9])\1{10}$/.test(d))return false;for(let n=9;n<=10;n++){let sum=0;for(let i=0;i<n;i++)sum+=Number(d[i])*(n+1-i);let check=sum*10%11;if(check===10)check=0;if(check!==Number(d[n]))return false}return true}
let store = {price:4990}, quantity = Math.max(0,Math.min(20,parseInt(localStorage.getItem('poulpy-cart'))||0));
let address = {}, quote, next = '', checkoutId, brick, view=0;
let checkoutEventId='',cardMessageHandler=null;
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
  if(cardMessageHandler){window.removeEventListener('message',cardMessageHandler);cardMessageHandler=null}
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
  display('Minha conta',`<section class="accountHero"><span class="accountAvatar">${esc(store.user.name.slice(0,1).toUpperCase())}</span><div><small>CONTA POULPY</small><h3>${esc(store.user.name)}</h3><p>${esc(store.user.email)}</p></div></section><div class="accountLinks"><button class="accountTile" data-action="orders"><span>📦</span><b>Histórico de compras</b><small>Acompanhe pagamentos e entregas</small></button><button class="accountTile" data-action="settings"><span>👤</span><b>Perfil e endereço</b><small>CPF, telefone e dados de entrega</small></button></div><button class="secondary wide" data-action="logout">Sair da conta</button>`);
}
async function profileSettings(){
  if(!store.user){auth();return}
  display('Perfil e endereço','<p class="loading">Carregando suas informações…</p>');const ticket=view;
  const p=await api('profile');if(view!==ticket)return;
  display('Perfil e endereço',`<p class="muted">Salve seus dados uma vez para preencher a próxima compra mais rápido.</p><form id="profileForm"><label>Nome completo<input name="name" value="${esc(p.name)}" autocomplete="name" required minlength="2" maxlength="80"></label><label>E-mail<input value="${esc(p.email)}" disabled autocomplete="email"></label><div class="pair"><label>Celular com DDD<input name="phone" data-mask="phone" inputmode="tel" value="${esc(maskPhone(p.phone))}" autocomplete="tel" placeholder="(11) 99999-9999" required></label><label>CPF<input name="document" data-mask="cpf" inputmode="numeric" value="${esc(maskCPF(p.document))}" autocomplete="off" placeholder="000.000.000-00" required></label></div><label>CEP<input name="cep" data-mask="cep" inputmode="numeric" value="${esc(maskCEP(p.cep))}" autocomplete="postal-code" placeholder="00000-000" required></label><label>Rua ou avenida<input name="street" value="${esc(p.street)}" autocomplete="address-line1" required></label><div class="pair"><label>Número<input name="number" value="${esc(p.number)}" required maxlength="15"></label><label>Bairro<input name="district" value="${esc(p.district)}" required></label></div><label>Complemento (opcional)<input name="extra" value="${esc(p.extra)}" autocomplete="address-line2"></label>${p.city?`<p class="muted">${esc(p.city)} · ${esc(p.state)}</p>`:''}<button class="primary wide">Salvar perfil</button></form>`);
}
function checkout(){
  if(!quantity){cart();return}
  if(!checkoutEventId){checkoutEventId=crypto.randomUUID();metaTrack('InitiateCheckout',metaProductParams())}
  if(!store.user){next='checkout';auth('register');return}
  delivery();
}
function delivery(){
  display('Entrega',`<form id="zipForm"><label>CEP de entrega<input name="cep" data-mask="cep" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" maxlength="9" required pattern="[0-9]{5}-?[0-9]{3}" value="${esc(maskCEP(address.cep))}"></label><button class="secondary" type="submit">Calcular frete</button></form><div id="addressArea"></div>`);
  const ticket=view;if(quote)addressFields();
  else if(store.user&&!address.cep)(async()=>{try{const p=await api('profile');if(view!==ticket||!p.cep||address.cep)return;const q=await api('shipping',{cep:p.cep});if(view!==ticket)return;address={...p,...q};quote=q;const input=$('#zipForm [name="cep"]');if(input)input.value=maskCEP(p.cep);addressFields()}catch{}})();
}
function addressFields(){
  const inputs=[['phone','Celular com DDD','tel','phone'],['document','CPF','off','cpf'],['street','Rua ou avenida','address-line1',''],['number','Número','off',''],['district','Bairro','off',''],['extra','Complemento (opcional)','address-line2','']];
  $('#addressArea').innerHTML=`<p>${esc(quote.city)} · ${esc(quote.state)} <b> · Frete ${money(quote.fee)}</b></p><form id="addressForm">${inputs.map(([key,label,auto,mask])=>`<label>${label}<input name="${key}" value="${esc(mask==='phone'?maskPhone(address[key]):mask==='cpf'?maskCPF(address[key]):address[key])}" maxlength="${mask==='cpf'?14:mask==='phone'?15:120}" autocomplete="${auto}" ${mask?`data-mask="${mask}" inputmode="numeric"`:''} ${key==='extra'?'':'required'}></label>`).join('')}<div class="line"><span>Total com frete</span><strong>${money(store.price*quantity+quote.fee)}</strong></div><button class="primary">Ir para pagamento</button></form>`;
}
async function payment(o){
  display('Pagamento',`<div class="line"><span>${o.quantity} livro(s) + frete</span><strong>${money(o.total)}</strong></div><div id="paymentBrick"></div>`);const ticket=view;
  if(!store.ready){notice('O pagamento ainda está sendo configurado. Seu pedido ficou salvo em Meus pedidos.');screen.insertAdjacentHTML('beforeend',primary('Meus pedidos','orders'));return}
  const container=$('#paymentBrick');container.innerHTML=`<p>Escolha como quer pagar o total do pedido, incluindo frete.</p><button id="generatePix" class="primary wide" type="button">Pagar com Pix</button>${store.cardReady?'<button id="generateCard" class="secondary wide" type="button">Pagar com cartão</button>':''}`;
  const tracking=Object.fromEntries(['utm_source','utm_medium','utm_campaign','utm_term','utm_content','src','sck'].map(key=>[key,new URLSearchParams(location.search).get(key)||'']));
  const start=method=>async e=>{const button=e.currentTarget;busy(button,true);try{metaTrack('AddPaymentInfo',{...metaOrderParams(o),payment_method:method});const result=await api('pay',{id:o.id,form:{payment_method_id:method,tracking}});if(ticket===view)resultView(result)}catch(err){if(ticket===view)notice(err.message,true)}finally{busy(button,false)}};
  $('#generatePix').onclick=start('pix');$('#generateCard')?.addEventListener('click',start('credit_card'));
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
 return `<section class="tracking"><div class="tracking-head"><div><small>ACOMPANHAMENTO</small><h3>Seu pedido está: ${labels[current]}</h3></div><span class="tracking-icon">▰</span></div><div class="track-progress" role="progressbar" aria-label="Progresso do pedido" aria-valuemin="1" aria-valuemax="${deliverySteps.length}" aria-valuenow="${current+1}"><span style="width:${pct}%"></span></div><ol class="track-steps">${labels.map((label,index)=>`<li class="${index<current?'done':index===current?'current':''}"><span></span><div><b>${label}</b><small>${index<current?'Etapa concluída':index===current?'Etapa atual':'Próxima etapa'}</small></div></li>`).join('')}</ol><p class="track-note">Acompanhe por aqui cada atualização da entrega.</p></section>`;
}
function showTracking(o){display('Acompanhar pedido',`<p>Pedido <b>#${esc(o.id.slice(0,8).toUpperCase())}</b></p>${tracker(o)}`)}
async function trackOrder(id){const rows=await api('orders');const order=rows.find(item=>item.id===id);if(!order)throw Error('Pedido não encontrado.');showTracking(order)}
function resultView(o){
  if(o.status==='pago'){metaPurchase(o);if(o.id===checkoutId){quantity=0;checkoutId=null;checkoutEventId='';sync()}}
  display(o.cardSession&&o.status==='pendente'?'Pagamento com cartão':o.code&&o.status==='pendente'?'Pague com Pix':(titles[o.status]||'Seu pedido'),`<p>Pedido <b>#${esc(o.id.slice(0,8).toUpperCase())}</b> · ${money(o.total)}</p>${o.cardSession&&o.status==='pendente'?`<p>Preencha os dados no formulário seguro da EaglePay para concluir o pagamento.</p><iframe id="eagleCardFrame" title="Pagamento seguro com cartão" src="https://checkout.eaglepagamentos.com.br/embed/global-card" allow="payment" referrerpolicy="no-referrer" style="display:block;width:100%;min-height:520px;border:0;border-radius:14px;background:#fff"></iframe>`:''}${o.code?`<p>Escaneie o QR Code no aplicativo do seu banco ou copie o código Pix.</p>${o.qrUrl?`<img class="qr" alt="QR Code Pix" referrerpolicy="no-referrer" src="${esc(o.qrUrl)}">`:o.qr?`<img class="qr" alt="QR Code Pix" src="data:image/png;base64,${esc(o.qr)}">`:''}<label>Pix copia e cola<input id="pixCode" readonly value="${esc(o.code)}"></label><button class="secondary wide" data-action="copy">Copiar código Pix</button>`:''}${o.status==='pago'?`<button class="secondary wide" data-track="${esc(o.id)}">Acompanhar pedido</button>`:''}${primary('Ver meus pedidos','orders')}`);
  if(o.cardSession&&o.status==='pendente'){
    const frame=$('#eagleCardFrame'),origin='https://checkout.eaglepagamentos.com.br',session=o.cardSession;
    cardMessageHandler=event=>{
      if(event.origin!==origin||event.source!==frame.contentWindow)return;
      const type=event.data?.type;
      if(type==='eagle-embed:ready')frame.contentWindow.postMessage({type:'eagle-embed:init',sessionId:session.sessionId,elementToken:session.elementToken,sessionSecret:session.sessionSecret,compatDate:session.compatDate,locale:'pt'},origin);
      if(type==='eagle-embed:paid')notice('Pagamento enviado. Confirmando com a EaglePay…');
      if(type==='eagle-embed:error')notice(String(event.data?.message||'Não foi possível concluir o pagamento.'),true);
    };
    window.addEventListener('message',cardMessageHandler);
  }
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
  display('Meus pedidos',rows.length?`<p class="muted">Seu histórico de compras e as atualizações de cada pedido.</p>`+rows.map(o=>`<article class="order orderCard"><div class="orderTop"><div><small>POULPY · ${new Date(o.created).toLocaleDateString('pt-BR')}</small><h3>Pedido #${esc(o.id.slice(0,8).toUpperCase())}</h3></div><span class="orderStatus ${o.status==='pago'?'isPaid':''}">${titles[o.status]||'Em análise'}</span></div><div class="orderProduct"><img src="/assets/livro.webp" alt=""><div><b>Livro Educativo Interativo Sonoro</b><small>${o.quantity} unidade(s) · Frete ${money(o.shipping)}</small></div><strong>${money(o.total)}</strong></div>${o.status==='pago'?`<div class="orderMiniProgress"><span style="width:${Math.round(Math.max(0,deliverySteps.indexOf(o.deliveryStatus||deliverySteps[0]))/(deliverySteps.length-1)*100)}%"></span></div><button class="secondary wide" data-track="${esc(o.id)}">Acompanhar entrega</button>`:''}${['novo','pendente','recusado','cancelado'].includes(o.status)?`<button class="secondary wide" data-order="${esc(o.id)}">${['recusado','cancelado'].includes(o.status)?'Tentar novamente':o.status==='novo'?'Continuar pagamento':'Consultar pagamento'}</button>`:''}</article>`).join(''):'<p>Você ainda não fez pedidos.</p>'+primary('Escolher meu livro','buy'));
}
document.addEventListener('click',async e=>{
 const button=e.target.closest('[data-action],[data-order],[data-track]');if(!button)return;
 await ready;
 try{
 if(button.dataset.track){busy(button,true);await trackOrder(button.dataset.track);return}
  if(button.dataset.order){busy(button,true);let id=button.dataset.order;
  if(!store.ready){const o=(await api('orders')).find(r=>r.id===id);if(!o)throw Error('Pedido não encontrado.');await payment(o);return}
  const o=await api('status',{id});if(['novo','recusado','cancelado'].includes(o.status))await payment(o);else resultView(o);return}
 switch(button.dataset.action){
 case 'buy':if(!quantity){quantity=1;metaTrack('AddToCart',metaProductParams(1))}sync();cart();break;
 case 'minus':case 'plus':{const delta=button.dataset.action==='plus'?1:-1,previous=quantity;quantity=Math.max(0,Math.min(20,quantity+delta));if(delta>0&&quantity>previous)metaTrack('AddToCart',metaProductParams(1));checkoutId=null;checkoutEventId='';sync();cart();break}
 case 'cart':cart();break;case 'checkout':checkout();break;case 'account':next='';account();break;
 case 'login':case 'register':auth(button.dataset.action);break;case 'orders':await orders();break;case 'settings':await profileSettings();break;
 case 'logout':await api('logout',{});store.user=null;address={};quote=null;checkoutId=null;next='';sync();panel.close();break;
 case 'demo':display('O livro em ação','<video controls playsinline autoplay preload="metadata" src="/assets/demo.mp4"></video>'+primary('Quero meu livro','buy'));break;
 case 'clip':{const slug=button.dataset.clip;if(!Object.hasOwn(clipTitles,slug))break;display(clipTitles[slug],`<video controls playsinline autoplay preload="metadata" poster="/assets/clip-${slug}.webp" src="/assets/clip-${slug}.mp4"></video>`+primary('Quero meu livro','buy'));break}
 case 'copy':{const input=$('#pixCode');try{await navigator.clipboard.writeText(input.value);notice('Código Pix copiado.')}catch{input.focus();input.select();notice(document.execCommand('copy')?'Código Pix copiado.':'Toque e segure para copiar o código selecionado.')}break}
 }
 }catch(err){notice(err.message,true)}finally{if(button.dataset.order)busy(button,false)}
});
document.addEventListener('focusin',e=>{const input=e.target;if(input.dataset.mask)input.value=digits(input.value)});
document.addEventListener('input',e=>{const input=e.target,mask=input.dataset.mask;if(mask){const max=mask==='cpf'?11:mask==='phone'?11:8;input.value=digits(input.value).slice(0,max)}if(input.name==='cep'){address.cep=digits(input.value);quote=null;checkoutId=null;const area=$('#addressArea');if(area)area.innerHTML=''}});
document.addEventListener('focusout',e=>{const input=e.target,mask=input.dataset.mask,d=digits(input.value);if(!mask)return;if(mask==='cpf'&&d.length===11)input.value=maskCPF(d);else if(mask==='phone'&&(d.length===10||d.length===11))input.value=maskPhone(d);else if(mask==='cep'&&d.length===8)input.value=maskCEP(d)});
document.addEventListener('submit',async e=>{
 const f=e.target;if(!['authForm','zipForm','addressForm','profileForm'].includes(f.id))return;
 e.preventDefault();const button=f.querySelector('[type=submit],button'),data=Object.fromEntries(new FormData(f)),ticket=view;busy(button,true);notice('');
 try{
  if(f.id==='authForm'){
    store.user=await api(f.dataset.mode,data);sync();if(ticket!==view)return;
    if(f.dataset.mode==='register')metaTrack('CompleteRegistration');
    const destination=next;next='';if(destination==='checkout')checkout();else if(destination==='orders')await orders();else account();
  }
  if(f.id==='zipForm'){data.cep=digits(data.cep);button.textContent='Calculando frete…';const q=await api('shipping',data);if(ticket!==view||digits(f.elements.cep.value)!==data.cep)return;quote=q;checkoutId=null;address={...address,...q};addressFields();notice('Frete calculado.')}
  if(f.id==='addressForm'){data.phone=digits(data.phone);data.document=digits(data.document);if(!validCPF(data.document))throw Error('Confira o CPF informado.');const updated={...address,...data};if(JSON.stringify(updated)!==JSON.stringify(address))checkoutId=null;address=updated;checkoutId ||= crypto.randomUUID();const o=await api('orders',{id:checkoutId,address,quantity});if(ticket===view)await payment(o)}
  if(f.id==='profileForm'){data.phone=digits(data.phone);data.document=digits(data.document);data.cep=digits(data.cep);if(!validCPF(data.document))throw Error('Confira o CPF informado.');const saved=await api('profile',data);store.user.name=saved.name;address={...saved};quote=null;sync();if(ticket===view){notice('Perfil e endereço salvos com segurança.');setTimeout(()=>{if(view===ticket)profileSettings()},500)}}
 }catch(err){if(ticket===view)notice(err.message,true)}finally{busy(button,false);if(f.id==='zipForm')button.textContent='Calcular frete'}
});
$('#close').onclick=()=>panel.close();panel.addEventListener('click',e=>{if(e.target===panel){const r=panel.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)panel.close()}});
panel.addEventListener('close',()=>{view++;if(cardMessageHandler){window.removeEventListener('message',cardMessageHandler);cardMessageHandler=null}brick?.unmount();brick=null;screen.replaceChildren();next=''});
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

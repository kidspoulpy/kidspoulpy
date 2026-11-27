(() => {
  const pages = [
    {name:'Alfabeto',mark:'Aa',prompt:'Cadê a letra do seu nome?',image:'alfabeto',color:'#ffe7a1'},
    {name:'Animais',mark:'♪',prompt:'Quem vive na fazenda?',image:'animais',color:'#b8e7da'},
    {name:'Frutas',mark:'?',prompt:'Qual fruta vai no seu lanche?',image:'frutas',color:'#ffd6b3'}
  ];
  const spread=document.querySelector('#spread'), label=document.querySelector('#pageLabel');
  const stage=document.querySelector('.reader-stage'), prev=document.querySelector('#prevPage'), next=document.querySelector('#nextPage');
  let index=0, turning=false, touch;
  function leaf(page,side){
    const node=document.createElement('div');
    node.className='leaf '+side;node.style.setProperty('--leaf',page.color);
    if(side==='left'){
      node.innerHTML='<span class="page-mark" aria-hidden="true"></span><small>Para brincar juntos</small><strong></strong>';
      node.firstChild.textContent=page.mark;node.lastChild.textContent=page.prompt;
    }else{
      const photo=new Image();photo.src='/assets/'+page.image+'.webp';photo.alt='Detalhe da página de '+page.name.toLowerCase()+' do livro';
      node.append(photo);
    }
    return node;
  }
  function render(){
    spread.replaceChildren(leaf(pages[index],'left'),leaf(pages[index],'right'));
    label.textContent=pages[index].name+' · '+(index+1)+' de '+pages.length;
    prev.disabled=index===0;next.disabled=index===pages.length-1;
  }
  async function turn(dir){
    const target=index+dir;
    if(turning||!pages[target])return;
    const before=pages[index],after=pages[target];
    if(matchMedia('(prefers-reduced-motion: reduce)').matches){index=target;render();return}
    turning=true;
    const forward=dir>0;
    const side=forward?'right':'left',other=forward?'left':'right';
    const sheet=document.createElement('div');sheet.setAttribute('aria-hidden','true');sheet.className='turn-sheet '+side;
    const front=leaf(before,side),back=leaf(after,other);back.classList.add('reverse');sheet.append(front,back);
    spread.replaceChildren(leaf(forward?before:after,'left'),leaf(forward?after:before,'right'),sheet);
    try {await sheet.animate([{transform:'rotateY(0deg)'},{transform:'rotateY('+(-dir*180)+'deg)'}],{duration:610,easing:'cubic-bezier(.42,0,.2,1)',fill:'forwards'}).finished}
    finally{index=target;turning=false;render()}
  }
  prev.onclick=()=>turn(-1);next.onclick=()=>turn(1);
  stage.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();turn(e.key==='ArrowRight'?1:-1)}};
  spread.addEventListener('touchstart',e=>{touch=e.touches[0]},{passive:true});
  spread.addEventListener('touchend',e=>{if(!touch)return;const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY;
    if(Math.abs(dx)>38&&Math.abs(dx)>Math.abs(dy)*1.25)turn(dx<0?1:-1);touch=null},{passive:true});
  render();
})();
'use strict';
const $=id=>document.getElementById(id);
const chars={
 violet:{name:'维多利加',skins:{0:'圣玛格丽特书斋',1:'蔷薇茶会',2:'藏书阁',library:'书梯上的维多利加',armchair:'午后的扶手椅'}},
 ember:{name:'开司',skins:['琥珀邮局','海风邮局']}
};
let portraitData=null;
function artwork(c,skin){
  if(c==='violet'&&['library','armchair'].includes(skin))return '../assets/originals/'+skin+'.png';
  if(c==='violet'&&skin==='custom'&&portraitData)return portraitData;
  if(c==='violet'&&(skin===2||skin==='custom'))return '../assets/characters/victorica-atelier.svg';
  const suffix=skin ? (c==='violet'?'-rose':'-sea'):'';
  return '../assets/characters/'+(c==='violet'?'victorica':c)+suffix+'.svg';
}
function theme(prefs) {
  const c=prefs.character, skin=prefs.skins[c];
  document.documentElement.dataset.palette=c+skin;
  if(skin==='custom'&&!portraitData)desk.portrait().then(data=>{
    if(data){portraitData=data; if(document.documentElement.dataset.palette===c+skin)theme(prefs);}
  });
  for(const img of document.querySelectorAll('img.actor')){
    const portrait=img.closest('#portrait') && c==='violet'&&['library','armchair'].includes(skin);
    const src=portrait?'../assets/originals/'+skin+'-avatar.png':artwork(c,skin);
    if(img.dataset.source!==c+skin||img.getAttribute('src')!==src){
      img.src=src;
      img.dataset.source=c+skin;
    }
    img.alt=chars[c].name;
  }
}
function draggable(node,tap,start,stop) {
 let anchor=null, moved=false;
 node.addEventListener('pointerdown',e=>{
   if(e.button!==0 || e.target.closest('button,input,select'))return;
   anchor={x:e.screenX,y:e.screenY};moved=false;
   node.setPointerCapture(e.pointerId);desk.drag('start');
 });
 node.addEventListener('pointermove',e=>{
   if(!anchor)return;
   if(!moved&&Math.hypot(anchor.x-e.screenX,anchor.y-e.screenY)>4){moved=true;start?.();}
   if(moved)desk.drag('step');
 });
 for(const ev of ['pointerup','pointercancel','lostpointercapture']){
   node.addEventListener(ev,e=>{
     if(!anchor)return;
     anchor=null;desk.drag('stop');
     if(moved)stop?.();
     if(!moved && ev==='pointerup')tap?.(e);
   });
 }
}

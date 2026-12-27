'use strict';
const $=id=>document.getElementById(id);
const chars={
 violet:{name:'维多利加',skins:{0:'圣玛格丽特书斋',1:'蔷薇茶会',2:'藏书阁',library:'书梯上的维多利加',armchair:'午后的扶手椅'}},
 // Preserve the stored character and skin IDs when upgrading from 0.3.0.
 ember:{name:'\u4f0a\u85e4开司',skins:['绿格衬衫','绷带与酒红夹克'],art:['kaiji-plaid','kaiji-jacket']}
};
let portraitData=null;
function artwork(c,skin){
  if(c==='ember')return '../assets/characters/'+chars.ember.art[skin]+'.png';
  if(c==='violet'&&['library','armchair'].includes(skin))return '../assets/originals/'+skin+'.png';
  if(c==='violet'&&skin==='custom'&&portraitData)return portraitData;
  if(c==='violet'&&(skin===2||skin==='custom'))return '../assets/characters/victorica-atelier.svg';
  return '../assets/characters/victorica'+(skin?'-rose':'')+'.svg';
}
function theme(prefs) {
  const c=prefs.character, skin=prefs.skins[c];
  document.documentElement.dataset.palette=c+skin;
  document.documentElement.dataset.character=c;
  if(skin==='custom'&&!portraitData)desk.portrait().then(data=>{
    if(data){portraitData=data; if(document.documentElement.dataset.palette===c+skin)theme(prefs);}
  });
  for(const img of document.querySelectorAll('img.actor')){
    let src=artwork(c,skin);
    if(img.closest('#portrait')){
      if(c==='ember')src='../assets/characters/'+chars.ember.art[skin]+'-avatar.png';
      else if(['library','armchair'].includes(skin))src='../assets/originals/'+skin+'-avatar.png';
    }
    if(img.dataset.source!==c+skin||img.getAttribute('src')!==src){
      img.src=src;
      img.dataset.source=c+skin;
    }
    img.alt=chars[c].name;
  }
}
function draggable(node,tap,start,stop,step) {
 let anchor=null, moved=false, lastX=0, lastTime=0;
 node.addEventListener('pointerdown',e=>{
   if(e.button!==0 || e.target.closest('button,input,select'))return;
   anchor={x:e.screenX,y:e.screenY};lastX=e.screenX;lastTime=Date.now();moved=false;
   node.setPointerCapture(e.pointerId);desk.drag('start');
 });
 node.addEventListener('pointermove',e=>{
   if(!anchor)return;
   if(!moved&&Math.hypot(anchor.x-e.screenX,anchor.y-e.screenY)>4){moved=true;start?.();}
   if(moved){
     desk.drag('step');
     const now=Date.now(), dt=Math.max(8,now-lastTime);
     const vx=(e.screenX-lastX)/dt*16;
     lastX=e.screenX;lastTime=now;
     step?.({dx:e.screenX-anchor.x,dy:e.screenY-anchor.y,vx,screenX:e.screenX,screenY:e.screenY});
   }
 });
 for(const ev of ['pointerup','pointercancel','lostpointercapture']){
   node.addEventListener(ev,e=>{
     if(!anchor)return;
     anchor=null;desk.drag('stop');
     if(moved)stop?.({screenX:e.screenX,screenY:e.screenY,cancelled:ev!=='pointerup'});
     if(!moved && ev==='pointerup')tap?.(e);
   });
 }
}

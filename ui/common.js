'use strict';
const $=id=>document.getElementById(id);
const chars={
 violet:{name:'维多利加',skins:['圣玛格丽特书斋','蔷薇茶会']},
 ember:{name:'开司',skins:['琥珀邮局','海风邮局']}
};
function artwork(c,skin){
  const suffix=skin ? (c==='violet'?'-rose':'-sea'):'';
  return '../assets/characters/'+(c==='violet'?'victorica':c)+suffix+'.svg';
}
function theme(prefs) {
  const c=prefs.character, skin=prefs.skins[c];
  document.documentElement.dataset.palette=c+skin;
  for(const img of document.querySelectorAll('img.actor')){
    if(img.dataset.source!==c+skin){
      img.src=artwork(c,skin);
      img.dataset.source=c+skin;
    }
    img.alt=chars[c].name;
  }
}
function draggable(node,tap) {
 let anchor=null, moved=false;
 node.addEventListener('pointerdown',e=>{
   if(e.button!==0 || e.target.closest('button,input,select'))return;
   anchor={x:e.screenX,y:e.screenY};moved=false;
   node.setPointerCapture(e.pointerId);desk.drag('start');
 });
 node.addEventListener('pointermove',e=>{
   if(!anchor)return;
   if(Math.hypot(anchor.x-e.screenX,anchor.y-e.screenY)>4)moved=true;
   if(moved)desk.drag('step');
 });
 for(const ev of ['pointerup','pointercancel','lostpointercapture']){
   node.addEventListener(ev,e=>{
     if(!anchor)return;
     anchor=null;desk.drag('stop');
     if(!moved && ev==='pointerup')tap?.();
   });
 }
}

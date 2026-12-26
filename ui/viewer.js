'use strict';
const by=id=>document.getElementById(id);
const photo=by('photo'),stage=by('stage');
let x=0,y=0,scale=1,drag=null;
function draw(){
  const limit=(v,n)=>Math.min(Math.max(v,-n),n);
  x=limit(x,Math.max(0,(photo.naturalWidth*scale-stage.clientWidth)/2));
  y=limit(y,Math.max(0,(photo.naturalHeight*scale-stage.clientHeight)/2));
  photo.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
  by('zoom').textContent=Math.round(scale*100)+'%';
}
function fit(){x=0;y=0;scale=Math.min(1,stage.clientWidth/photo.naturalWidth,stage.clientHeight/photo.naturalHeight);draw();}
function zoom(f){scale=Math.max(.01,Math.min(8,scale*f));draw();}
photo.onload=fit;
desk.onAction(data=>{photo.src=data;});
by('minus').onclick=()=>zoom(.8);by('plus').onclick=()=>zoom(1.25);
by('zoom').onclick=()=>{scale=1;draw();};by('reset').onclick=fit;
by('close').onclick=()=>desk.viewerClose();
stage.ondblclick=()=>scale===1?fit():by('zoom').click();
stage.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.15:1/1.15);};
stage.onpointerdown=e=>{stage.setPointerCapture(e.pointerId);drag={x:e.clientX-x,y:e.clientY-y};};
stage.onpointermove=e=>{if(drag){x=e.clientX-drag.x;y=e.clientY-drag.y;draw();}};
stage.onlostpointercapture=()=>drag=null;
window.onkeydown=e=>{if(e.key==='Escape')desk.viewerClose();};
window.onresize=()=>{if(photo.naturalWidth)fit();};

'use strict';
// The two uploaded illustrations each have their own eye curves, tilt,
// eyelash contour, skin palette and cheek positions in original image pixels.
// Nothing scales or displaces the artwork; only these local layers change.
const eyes={
  library:{
    width:500,height:750,
    lids:[[214,153.7,24,.01],[260,151.5,23,-.23]],
    cheeks:[[226,166],[272,162]], hue:['#d2ae80','#e7c59a','#e4c399'],
  },
  armchair:{
    width:370,height:540,
    lids:[[161.5,145.3,35.4,.43],[217,168.4,33,.23]],
    cheeks:[[173,170],[230,187]], hue:['#cfaeac','#ead7d6','#ecd9da']
  }
};
let illustration=null,started=0,holding=false,blushUntil=0,eyeMode='idle',frame;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const canvas=$('face'),pen=canvas.getContext('2d');
function expression(mode='idle'){
  if(!illustration||reduced.matches)return;
  started=performance.now();eyeMode=mode;
  if(mode!=='idle')blushUntil=started+(mode==='pull'?1000:1800);
  if(mode==='pull')holding=true;
  if(mode==='land')holding=false;
  cancelAnimationFrame(frame);frame=requestAnimationFrame(drawFace);
}
function chooseFace(prefs){
  const key=prefs.character==='violet'?prefs.skins.violet:'';
  const next=eyes[key]||null;
  if(next===illustration)return;
  cancelAnimationFrame(frame);
  illustration=next;holding=false;blushUntil=0;
  canvas.hidden=!next;
  if(next){canvas.width=next.width*2;canvas.height=next.height*2;pen.setTransform(2,0,0,2,0,0);}
}
function drawFace(now){
  if(!illustration)return;
  const {width,height,lids,cheeks,hue}=illustration;
  pen.clearRect(0,0,width,height);
  if(reduced.matches)return;
  const t=now-started;
  const hold=eyeMode==='idle'?30:eyeMode==='pull'?110:140;
  const q=Math.max(0,Math.min(1,t/80,1-(t-80-hold)/125));
  const shut=q*q*(3-2*q);
  const rose=holding ? .4 : Math.max(0,Math.min(.42,(blushUntil-now)/2200));
  if(rose>0){
    for(const [x,y] of cheeks){
      pen.save();pen.translate(x,y);pen.scale(1,.5);
      const glow=pen.createRadialGradient(0,0,0,0,0,12);
      glow.addColorStop(0,'rgba(234,91,97,'+rose+')');glow.addColorStop(1,'rgba(240,110,117,0)');
      pen.fillStyle=glow;pen.fillRect(-13,-13,26,26);pen.restore();
    }
  }
  for(const [n,[x,y,w,angle]] of lids.entries()){
    if(shut===0||(n===1&&eyeMode==='wink'))continue;
    pen.save();pen.translate(x,y);pen.rotate(angle);pen.scale(w/24,w/24);
    const b=illustration===eyes.armchair;
    const pigment=pen.createLinearGradient(0,-2,0,10);
    hue.forEach((h,i)=>pigment.addColorStop(i/2,h));
    const bottom=shut*(b?10.6:13);
    pen.beginPath();pen.moveTo(-.2,.2);
    pen.quadraticCurveTo(11,b?-2.8:-6,24.8,-.3);
    pen.lineTo(23,1+shut*5);
    pen.quadraticCurveTo(11,bottom*1.05+3,3.4,1+shut*5);
    pen.closePath();pen.fillStyle=pigment;pen.fill();
    pen.beginPath();pen.moveTo(-.4,shut*2);
    pen.quadraticCurveTo(11,-5+shut*16,24,shut*2.5);
    pen.quadraticCurveTo(11,(b?-1:1)+shut*16,1.3,shut*2+1.5);
    pen.closePath();pen.fillStyle=b?'#322c37':'#39251b';pen.fill();pen.restore();
  }
  if(t<hold+210||(!holding&&now<blushUntil))frame=requestAnimationFrame(drawFace);
}
reduced.addEventListener('change',()=>{
  cancelAnimationFrame(frame);
  holding=false;blushUntil=0;
  if(illustration)pen.clearRect(0,0,illustration.width,illustration.height);
});
function cycle(){
  setTimeout(()=>{if(!holding&&!document.hidden&&performance.now()-started>1800)expression();cycle();},4200+Math.random()*3500);
}
cycle();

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
let illustration=null,started=0,holding=false,blushUntil=0,eyeMode='idle',frame,secondBlink=false;
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const canvas=$('face'),pen=canvas.getContext('2d');

function expression(mode='idle'){
  if(!illustration||reduced.matches)return;
  started=performance.now();eyeMode=mode;
  secondBlink=mode==='idle'&&Math.random()<0.22;
  if(mode==='happy')blushUntil=started+2600;
  else if(mode==='pout')blushUntil=started+2800;
  else if(mode==='pull')blushUntil=started+1400;
  else if(mode!=='idle'&&mode!=='drowsy')blushUntil=started+1900;
  if(mode==='pull')holding=true;
  if(mode==='land')holding=false;
  cancelAnimationFrame(frame);frame=requestAnimationFrame(drawFace);
}

function chooseFace(prefs){
  const key=prefs.character==='violet'?prefs.skins.violet:'';
  const next=eyes[key]||null;
  if(next===illustration)return;
  cancelAnimationFrame(frame);
  illustration=next;holding=false;blushUntil=0;secondBlink=false;
  canvas.hidden=!next;
  if(next){canvas.width=next.width*2;canvas.height=next.height*2;pen.setTransform(2,0,0,2,0,0);}
}

function drawFace(now){
  if(!illustration)return;
  const {width,height,lids,cheeks,hue}=illustration;
  pen.clearRect(0,0,width,height);
  if(reduced.matches)return;
  const t=now-started;
  const hold=eyeMode==='idle'?30:eyeMode==='drowsy'?380:eyeMode==='happy'?820:eyeMode==='pout'?920:eyeMode==='pull'?110:140;
  const openMs=eyeMode==='drowsy'?240:125;
  const closeMs=eyeMode==='drowsy'?180:80;
  let q=Math.max(0,Math.min(1,t/closeMs,1-(t-closeMs-hold)/openMs));
  // Subtle natural double-blink on idle cycles
  if(secondBlink&&t>closeMs+hold+openMs+55){
    const t2=t-(closeMs+hold+openMs+55);
    q=Math.max(0,Math.min(1,t2/70,1-(t2-70-25)/110));
  }
  const shut=(eyeMode==='drowsy'?0.64:1)*q*q*(3-2*q);
  const blushPeak=eyeMode==='pout'?0.52:eyeMode==='happy'?0.48:0.42;
  const rose=holding ? 0.42 : Math.max(0,Math.min(blushPeak,(blushUntil-now)/2200));
  const b=illustration===eyes.armchair;

  if(rose>0){
    const radius=eyeMode==='pout'?14:12.5;
    for(const [x,y] of cheeks){
      pen.save();pen.translate(x,y);pen.scale(1,.54);
      const glow=pen.createRadialGradient(0,0,0,0,0,radius);
      const rgb=eyeMode==='pout'?'226,72,84':'236,96,108';
      glow.addColorStop(0,'rgba('+rgb+','+rose+')');
      glow.addColorStop(1,'rgba('+rgb+',0)');
      pen.fillStyle=glow;pen.fillRect(-16,-16,32,32);pen.restore();
    }
  }

  for(const [n,[x,y,w,angle]] of lids.entries()){
    if(shut<=0.001||(n===1&&eyeMode==='wink'))continue;
    pen.save();pen.translate(x,y);pen.rotate(angle);pen.scale(w/24,w/24);
    const pigment=pen.createLinearGradient(0,-2,0,10);
    hue.forEach((h,i)=>pigment.addColorStop(i/2,h));
    const bottom=shut*(b?10.8:13.2);
    // Cover upper eye area cleanly with local skin gradient
    pen.beginPath();pen.moveTo(-.2,.2);
    pen.quadraticCurveTo(11,b?-2.8:-6,24.8,-.3);
    pen.lineTo(23,1+shut*5.4);
    pen.quadraticCurveTo(11,bottom*1.06+3,3.2,1+shut*5.4);
    pen.closePath();pen.fillStyle=pigment;pen.fill();

    const lash=b?'#322c37':'#39251b';
    if(eyeMode==='happy'){
      // Gentle upward crescent smiling eyelashes (^ ^)
      pen.beginPath();
      pen.moveTo(1.2,bottom*0.72+2.4);
      pen.quadraticCurveTo(12,bottom*0.18-1.4,22.8,bottom*0.72+2.2);
      pen.lineWidth=2.3;pen.lineCap='round';pen.strokeStyle=lash;pen.stroke();
    }else if(eyeMode==='pout'){
      // Narrowed sulking lids + subtle inward-tilted brow stroke
      pen.beginPath();pen.moveTo(-.4,shut*2.2);
      pen.quadraticCurveTo(11,-3+shut*14.2,24,shut*2.4);
      pen.quadraticCurveTo(11,(b?0:2)+shut*14.2,1.3,shut*2+1.6);
      pen.closePath();pen.fillStyle=lash;pen.fill();
      pen.beginPath();
      const innerY=n===0?-4.2:-7.8, outerY=n===0?-7.8:-4.2;
      pen.moveTo(2.5,outerY);
      pen.quadraticCurveTo(12,-7.6,21.5,innerY);
      pen.lineWidth=1.45;pen.lineCap='round';pen.strokeStyle='rgba(78,52,36,'+(0.75*shut)+')';pen.stroke();
    }else{
      pen.beginPath();pen.moveTo(-.4,shut*2);
      pen.quadraticCurveTo(11,-5+shut*16,24,shut*2.5);
      pen.quadraticCurveTo(11,(b?-1:1)+shut*16,1.3,shut*2+1.5);
      pen.closePath();pen.fillStyle=lash;pen.fill();
    }
    pen.restore();
  }

  const endTime=secondBlink?closeMs+hold+openMs+265:closeMs+hold+openMs+15;
  if(t<endTime||(!holding&&now<blushUntil))frame=requestAnimationFrame(drawFace);
}

reduced.addEventListener('change',()=>{
  cancelAnimationFrame(frame);
  holding=false;blushUntil=0;secondBlink=false;
  if(illustration)pen.clearRect(0,0,illustration.width,illustration.height);
});

function cycle(){
  setTimeout(()=>{
    if(!holding&&!document.hidden&&performance.now()-started>2200){
      const h=new Date().getHours();
      const drowsyChance=(h>=23||h<5||h===13||h===14)?0.18:0.07;
      expression(Math.random()<drowsyChance?'drowsy':'idle');
    }
    cycle();
  },4200+Math.random()*3600);
}
cycle();

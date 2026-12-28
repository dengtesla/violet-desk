'use strict';
let count=0,tick,dragLongTimer,animTimer,glanceTimer,character='violet',skin='library',paused=false;
let taps=[],pokeCursor=0,poutCursor=0,patCursor=0,grabCursor=0,dropCursor=0,treatCursor=0,oracleCursor=0,arriveCursor=0,dizzyCursor=0,peekCursor=0,scoldCursor=0;
let dragActive=false,lastPatAt=0,lastDizzyAt=0,lastPeekGreetAt=0;
let patState={lastX:0,dir:0,flips:0,dist:0,since:0};
let shakeState={dir:0,flips:0,since:0};
let featurePrefs={peekEdge:true,petTray:true,chatResonance:true,soundFx:true};
let peekSide='',panelSide='left',panelOpen=false,focusState={active:false,paused:false,remainingSec:0,deferred:0};
let waitingBot=false;

const noMotion=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;

function sfx(kind){
  if(featurePrefs.soundFx&&typeof playSound==='function')playSound(kind,true);
}

function lines(){
  return getPersona(character).pet;
}

function say(text,duration=3200){
  if(!text)return;
  const box=$('notice');
  box.textContent=text;
  box.hidden=false;
  clearTimeout(tick);
  tick=setTimeout(()=>{box.hidden=true;},duration);
}

function pulseStage(cls,ms=480){
  const petEl=$('pet');
  if(!petEl||noMotion())return;
  petEl.classList.remove('landing','nodding','shaking','hopping','dizzy');
  petEl.classList.add(cls);
  clearTimeout(animTimer);
  animTimer=setTimeout(()=>petEl.classList.remove(cls),ms);
}

function spawnFx(kind,items){
  const host=$('fx');
  if(!host||noMotion()||typeof document.createElement!=='function')return;
  while(host.childElementCount>10)host.firstElementChild?.remove();
  for(const spec of items){
    const el=document.createElement('span');
    el.className='fx-item fx-'+kind;
    if(spec.text)el.textContent=spec.text;
    el.style.left=spec.x+'%';
    el.style.top=spec.y+'%';
    if(spec.dx!==undefined)el.style.setProperty('--dx',spec.dx+'px');
    if(spec.delay)el.style.animationDelay=spec.delay+'ms';
    host.appendChild(el);
    setTimeout(()=>el.remove(),(spec.ttl||1500)+(spec.delay||0));
  }
}

function spawnZawa(n=2){
  const host=$('fx');
  if(host&&typeof host.querySelectorAll==='function'){
    for(const old of host.querySelectorAll('.fx-zawa'))old.remove();
  }
  const slots=[
    {x:8,y:20,dx:-8},
    {x:72,y:34,dx:8},
    {x:12,y:50,dx:-6},
  ];
  const specs=slots.slice(0,Math.min(3,n)).map((slot,i)=>({
    text:'ざわ…',
    x:slot.x,
    y:slot.y,
    dx:slot.dx,
    delay:i*160,
    ttl:1600,
  }));
  spawnFx('zawa',specs);
}

function spawnSparkles(kind='spark'){
  const glyphs=kind==='heart'?['♡','✦','✧']:['✦','✧','⋆'];
  const xs=[16,78,24];
  const ys=[12,18,6];
  spawnFx(kind,glyphs.map((g,i)=>({
    text:g,
    x:xs[i],
    y:ys[i],
    dx:(i===1?9:-9),
    delay:i*120,
    ttl:1250,
  })));
}

function syncPeekClasses(){
  const petEl=$('pet');
  if(!petEl)return;
  const shouldPeek=Boolean(featurePrefs.peekEdge&&peekSide&&!panelOpen&&!count&&!dragActive&&!paused);
  petEl.classList.toggle('peek-left',shouldPeek&&peekSide==='left');
  petEl.classList.toggle('peek-right',shouldPeek&&peekSide==='right');
  petEl.classList.toggle('dock-left',peekSide==='right'||panelSide==='right');
}

function syncPropDock(){
  const dock=$('propDock');
  if(!dock)return;
  dock.hidden=!featurePrefs.petTray;
  const props=getPersona(character).props;
  if($('propTreat')){
    $('propTreat').textContent=props.treat.icon;
    $('propTreat').title=props.treat.label;
  }
  if($('propArcade')){
    $('propArcade').textContent=props.arcade.icon;
    $('propArcade').title=props.arcade.label;
  }
  if($('propFocus')){
    $('propFocus').textContent=props.focus.icon;
    $('propFocus').title=props.focus.label;
  }
}

function syncFocusPill(){
  const pill=$('focusPill');
  if(!pill)return;
  if(!focusState?.active){pill.hidden=true;return;}
  const sec=Math.max(0,focusState.remainingSec||0);
  const mm=String(Math.floor(sec/60)).padStart(2,'0');
  const ss=String(sec%60).padStart(2,'0');
  const badge=focusState.deferred>0?' · +'+focusState.deferred:'';
  pill.textContent=(focusState.paused?'⏸ ':'⏱ ')+mm+':'+ss+badge;
  pill.hidden=false;
}

function react(){
  const p=lines();
  if(focusState.active&&!focusState.paused){
    expression('pout');
    pulseStage('shaking',340);
    say(pickCycle(p.focusScold,scoldCursor++),3200);
    return;
  }
  const now=Date.now();
  taps=taps.filter(n=>now-n<5000).concat(now);
  const repeat=taps.length>=3;
  expression(repeat?'pout':'wink');
  if(repeat){
    taps=[];
    pulseStage('shaking',360);
    sfx('dizzy');
    if(character==='ember')spawnZawa(3);
    else spawnFx('puff',[{text:'💢',x:66,y:16,ttl:900}]);
    say(pickCycle(p.pout,poutCursor++),3600);
    return;
  }
  pulseStage('nodding',420);
  sfx(character==='ember'?'card':'page');
  if(character==='ember')spawnZawa(2);
  else spawnSparkles('spark');
  const pool=p.skinPokes?.[skin]?[...p.pokes,p.skinPokes[skin]]:p.pokes;
  say(pickCycle(pool,pokeCursor++),3200);
}

function headpat(){
  const now=Date.now();
  if(now-lastPatAt<3200)return;
  lastPatAt=now;
  expression('happy');
  pulseStage('nodding',480);
  sfx('pat');
  if(character==='ember')spawnSparkles('spark');
  else spawnSparkles('heart');
  say(pickCycle(lines().headpats,patCursor++),3600);
}

function triggerDizzy(){
  const now=Date.now();
  if(now-lastDizzyAt<4500)return;
  lastDizzyAt=now;
  expression('pout');
  pulseStage('dizzy',640);
  sfx('dizzy');
  spawnFx('dizzy',[
    {text:'💫',x:22,y:12,dx:-14,delay:0,ttl:1350},
    {text:'✦',x:74,y:16,dx:14,delay:140,ttl:1350},
  ]);
  say(pickCycle(lines().dizzy,dizzyCursor++),4000);
}

function handleSignal(signal){
  if(!featurePrefs.chatResonance||paused||dragActive)return;
  const petEl=$('pet');
  if(signal==='typing'){
    petEl.classList.toggle('glance-left',panelSide==='left');
    petEl.classList.toggle('glance-right',panelSide==='right');
    clearTimeout(glanceTimer);
    glanceTimer=setTimeout(()=>{petEl.classList.remove('glance-left','glance-right');},2600);
  }else if(signal==='idle'){
    clearTimeout(glanceTimer);
    petEl.classList.remove('glance-left','glance-right');
  }else if(signal==='sent'){
    expression('wink');
    pulseStage('nodding',380);
    if(character==='ember')spawnZawa(1);
    else if(skin==='library')spawnFx('smoke',[{x:34,y:25,dx:-10,ttl:2400}]);
  }else if(signal==='replied'){
    expression(character==='violet'?'happy':'wink');
    pulseStage('nodding',420);
    sfx('chime');
    if(character==='ember')spawnZawa(1);
    else spawnSparkles('spark');
  }else if(signal==='repliedImage'){
    expression('happy');
    pulseStage('hopping',420);
    sfx('candy');
    spawnSparkles('spark');
  }
}

function performAction(action){
  const kind=typeof action==='string'?action:action?.kind;
  const p=lines();
  if(kind==='treat'){
    expression('happy');
    pulseStage('hopping',440);
    sfx(character==='ember'?'beer':'candy');
    if(character==='ember'){
      spawnFx('fizz',[
        {x:36,y:26,dx:-6,delay:0,ttl:1150},
        {x:52,y:20,dx:5,delay:120,ttl:1150},
        {x:64,y:28,dx:8,delay:240,ttl:1150},
      ]);
    }else{
      spawnSparkles('heart');
    }
    say(pickCycle(p.treats,treatCursor++),3800);
  }else if(kind==='oracle'){
    expression('wink');
    pulseStage('nodding',460);
    sfx(character==='ember'?'card':'page');
    if(character==='ember')spawnZawa(2);
    else spawnSparkles('spark');
    say(pickCycle(p.oracles,oracleCursor++),4400);
  }else if(kind==='greet'){
    expression('wink');
    pulseStage('nodding',420);
    say(p.timeGreet[timeBucket()],3800);
  }else if(kind==='headpat'){
    lastPatAt=0;
    headpat();
  }else if(kind==='arriveBound'){
    expression(character==='violet'?'happy':'wink');
    pulseStage('hopping',460);
    sfx('chime');
    if(character==='ember')spawnZawa(2);
    else spawnSparkles('spark');
    clearTimeout(tick);$('notice').hidden=true;
  }else if(kind==='arriveOther'){
    expression('wink');
    pulseStage('nodding',420);
    sfx('chime');
    if(character==='ember')spawnZawa(1);
    else spawnFx('spark',[{text:'✦',x:78,y:16,dx:8,delay:0,ttl:1200}]);
    clearTimeout(tick);$('notice').hidden=true;
  }else if(kind==='signal'){
    handleSignal(action.signal);
  }else if(kind==='focusStart'){
    expression('wink');
    pulseStage('nodding',420);
    sfx('page');
    say(p.focusStart(action.minutes||25),4200);
  }else if(kind==='focusDone'){
    expression('happy');
    pulseStage('hopping',480);
    sfx('bell');
    spawnSparkles('spark');
    say(p.focusDone(action.deferred||0),5500);
  }else if(kind==='arcadeReact'){
    const outcome=action.outcome;
    if(outcome==='win'){expression('happy');pulseStage('hopping',440);sfx('win');spawnSparkles('spark');}
    else if(outcome==='lose'){expression('pout');pulseStage('shaking',360);sfx('lose');if(character==='ember')spawnZawa(2);}
    else {expression('wink');pulseStage('nodding',400);sfx('draw');}
  }
}

desk.listen(data=>{
  const prevPeek=peekSide;
  character=data.prefs.character;
  skin=data.prefs.skins[character];
  paused=!!data.paused;
  featurePrefs={
    peekEdge:data.prefs.peekEdge!==false,
    petTray:data.prefs.petTray!==false,
    chatResonance:data.prefs.chatResonance!==false,
    soundFx:data.prefs.soundFx!==false,
  };
  peekSide=data.peekSide||'';
  panelSide=data.panelSide||'left';
  panelOpen=!!data.panelOpen;
  waitingBot=!!data.waiting;
  focusState=data.focus||{active:false,paused:false,remainingSec:0,deferred:0};
  theme(data.prefs);
  chooseFace(data.prefs);
  syncPropDock();
  syncFocusPill();
  $('name').textContent=chars[data.prefs.character].name;
  $('tag').classList.toggle('idle',!!data.error||paused||!data.ready);
  $('pet').classList.toggle('paused',paused);
  $('pet').classList.toggle('unread',data.unread>0);
  $('badge').hidden=!data.unread;
  $('badge').textContent=data.unread>99?'99+':data.unread;
  if(data.unread>count){
    expression('wink');
    pulseStage('hopping',440);
    sfx('chime');
    if(character==='ember')spawnZawa(2);
    else spawnSparkles('spark');
    if(!paused&&!dragActive&&!data.alertPopup)say(pickCycle(lines().arrive,arriveCursor++),3600);
  }
  count=data.unread;
  syncPeekClasses();
  if(featurePrefs.peekEdge&&peekSide&&!prevPeek&&!panelOpen&&!dragActive&&$('notice').hidden){
    say(pickCycle(lines().peekHide,peekCursor++),3000);
  }
});

desk.onAction?.(performAction);

function grabPet(){
  dragActive=true;
  shakeState={dir:0,flips:0,since:Date.now()};
  expression('pull');
  $('pet').classList.remove('landing','nodding','shaking','hopping','dizzy','glance-left','glance-right');
  $('pet').classList.add('moving');
  syncPeekClasses();
  if(character==='ember')spawnZawa(1);
  say(pickCycle(lines().grabs,grabCursor++),10000);
  clearTimeout(dragLongTimer);
  dragLongTimer=setTimeout(()=>{
    if(dragActive)say(lines().longDrag,6000);
  },2400);
}

function stepPet(info){
  const stage=$('stage');
  if(!info)return;
  if(stage?.style&&!noMotion()){
    const tilt=Math.max(-7.5,Math.min(7.5,(info.vx||0)*0.42));
    stage.style.setProperty('--tilt',tilt.toFixed(1)+'deg');
  }
  // Shake-to-dizzy easter egg while dragging
  if(featurePrefs.petTray&&Math.abs(info.vx||0)>=9){
    const now=Date.now();
    if(now-shakeState.since>1150){shakeState={dir:0,flips:0,since:now};}
    const dir=info.vx>0?1:-1;
    if(shakeState.dir&&dir!==shakeState.dir)shakeState.flips++;
    shakeState.dir=dir;
    if(shakeState.flips>=5){
      shakeState={dir:0,flips:0,since:now};
      triggerDizzy();
    }
  }
}

function dropPet(info){
  dragActive=false;
  clearTimeout(dragLongTimer);
  const stage=$('stage');
  if(stage?.style)stage.style.setProperty('--tilt','0deg');
  expression('land');
  $('pet').classList.remove('moving');
  pulseStage('landing',360);
  syncPeekClasses();
  const drops=lines().drops;
  let line=pickCycle(drops.normal,dropCursor++);
  if(info&&!info.cancelled&&typeof screen!=='undefined'&&screen.availHeight>400&&screen.availWidth>400){
    const topEdge=(screen.availTop||0)+135;
    const leftEdge=(screen.availLeft||0)+135;
    const rightEdge=(screen.availLeft||0)+screen.availWidth-135;
    if(Number.isFinite(info.screenY)&&info.screenY<=topEdge)line=drops.top;
    else if(Number.isFinite(info.screenX)&&(info.screenX<=leftEdge||info.screenX>=rightEdge)){
      line=featurePrefs.peekEdge?pickCycle(lines().peekHide,peekCursor++):drops.side;
    }
  }
  say(line,3400);
}

// Drag-to-mouth feeding from #propTreat (supports both simple click and drag-and-drop!)
const propTreat=$('propTreat');
if(propTreat&&typeof propTreat.addEventListener==='function'){
  let propDrag=null, warnedHover=false;
  propTreat.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    e.stopPropagation();
    propDrag={x:e.clientX,y:e.clientY,moved:false};
    warnedHover=false;
    propTreat.setPointerCapture?.(e.pointerId);
  });
  propTreat.addEventListener('pointermove',e=>{
    if(!propDrag)return;
    if(!propDrag.moved&&Math.hypot(e.clientX-propDrag.x,e.clientY-propDrag.y)>5){
      propDrag.moved=true;
      const ghost=$('dragProp');
      if(ghost){ghost.textContent=getPersona(character).props.treat.icon;ghost.hidden=false;}
    }
    if(propDrag.moved){
      const ghost=$('dragProp');
      if(ghost){ghost.style.left=e.clientX+'px';ghost.style.top=e.clientY+'px';}
      const rect=$('art')?.getBoundingClientRect?.();
      const over=rect&&e.clientX>=rect.left-12&&e.clientX<=rect.right+12&&e.clientY>=rect.top-12&&e.clientY<=rect.bottom+12;
      $('pet').classList.toggle('expecting',!!over);
      if(over&&!warnedHover){
        warnedHover=true;
        expression('wink');
        say(lines().feedHover,2600);
      }
    }
  });
  const endProp=e=>{
    if(!propDrag)return;
    const wasMoved=propDrag.moved;
    propDrag=null;
    const ghost=$('dragProp');
    if(ghost)ghost.hidden=true;
    const over=$('pet').classList.contains('expecting');
    $('pet').classList.remove('expecting');
    if(!wasMoved||(over&&e.type==='pointerup'))performAction('treat');
  };
  for(const ev of ['pointerup','pointercancel','lostpointercapture'])propTreat.addEventListener(ev,endProp);
}
$('propArcade')?.addEventListener?.('click',e=>{e.stopPropagation();desk.openArcade?.();});
$('propFocus')?.addEventListener?.('click',e=>{e.stopPropagation();desk.openFocus?.();});
$('focusPill')?.addEventListener?.('click',e=>{e.stopPropagation();desk.openFocus?.();});

// Peek greeting when user gently hovers a tucked-away pet
$('pet').addEventListener('pointerenter',()=>{
  if(!featurePrefs.peekEdge||!peekSide||panelOpen||dragActive||paused)return;
  const now=Date.now();
  if(now-lastPeekGreetAt>14000&&$('notice').hidden){
    lastPeekGreetAt=now;
    expression('wink');
    say(pickCycle(lines().peekOut,peekCursor++),2600);
  }
});

// Gentle hover-rub headpat detection in the upper portion of the character
$('pet').addEventListener('pointermove',e=>{
  if(dragActive||paused||e.buttons)return;
  const rect=$('art')?.getBoundingClientRect?.();
  if(!rect||rect.height<40)return;
  const relY=(e.clientY-rect.top)/rect.height;
  if(relY<0||relY>0.42){patState.flips=0;patState.dist=0;return;}
  const now=Date.now();
  if(now-patState.since>1600){patState={lastX:e.clientX,dir:0,flips:0,dist:0,since:now};return;}
  const dx=e.clientX-patState.lastX;
  if(Math.abs(dx)<3)return;
  const dir=dx>0?1:-1;
  if(patState.dir&&dir!==patState.dir)patState.flips++;
  patState.dir=dir;
  patState.dist+=Math.abs(dx);
  patState.lastX=e.clientX;
  if(patState.flips>=3&&patState.dist>=42){
    patState={lastX:e.clientX,dir:0,flips:0,dist:0,since:now};
    headpat();
  }
});
$('pet').addEventListener('pointerleave',()=>{patState.flips=0;patState.dist=0;});

// Subtle ambient pipe smoke for Victorique (library) and thinking cues while waiting for bot
function ambientLoop(){
  setTimeout(()=>{
    if(!dragActive&&!paused&&!document.hidden){
      if(featurePrefs.chatResonance&&waitingBot){
        if(character==='ember')spawnZawa(1);
        else if(skin==='library')spawnFx('smoke',[{x:34,y:25,dx:-10,ttl:2700}]);
      }else if(character==='violet'&&skin==='library'){
        spawnFx('smoke',[{x:34,y:25,dx:-9-Math.round(Math.random()*6),ttl:2950}]);
      }
    }
    ambientLoop();
  },14000+Math.random()*10000);
}
if(typeof setTimeout==='function'&&typeof document.createElement==='function')ambientLoop();

draggable($('pet'),e=>{
  if(e?.shiftKey)react();
  else if(e?.altKey){lastPatAt=0;headpat();}
  else {expression('idle');desk.toggle();}
},grabPet,dropPet,stepPet);

$('pet').title='单击打开私聊 · 拖动换位置（贴边可探头）· 轻抚头顶摸头 · Shift + 单击互动 · 右键趣玩与菜单';
$('notice').onclick=()=>desk.toggle();
document.addEventListener('contextmenu',e=>{e.preventDefault();desk.menu();});
document.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')desk.toggle();});

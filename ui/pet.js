'use strict';
let count=0,tick,dragLongTimer,animTimer,character='violet',skin='library',paused=false;
let taps=[],pokeCursor=0,poutCursor=0,patCursor=0,grabCursor=0,dropCursor=0,treatCursor=0,oracleCursor=0,arriveCursor=0;
let dragActive=false,lastPatAt=0,patState={lastX:0,dir:0,flips:0,dist:0,since:0};

const noMotion=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  petEl.classList.remove('landing','nodding','shaking','hopping');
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

function react(){
  const now=Date.now();
  taps=taps.filter(n=>now-n<5000).concat(now);
  const repeat=taps.length>=3;
  const p=lines();
  expression(repeat?'pout':'wink');
  if(repeat){
    taps=[];
    pulseStage('shaking',360);
    if(character==='ember')spawnZawa(3);
    else spawnFx('puff',[{text:'💢',x:66,y:16,ttl:900}]);
    say(pickCycle(p.pout,poutCursor++),3600);
    return;
  }
  pulseStage('nodding',420);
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
  if(character==='ember')spawnSparkles('spark');
  else spawnSparkles('heart');
  say(pickCycle(lines().headpats,patCursor++),3600);
}

function performAction(action){
  const kind=typeof action==='string'?action:action?.kind;
  const p=lines();
  if(kind==='treat'){
    expression('happy');
    pulseStage('hopping',440);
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
    // Distinct lively reaction when the bound bot replies; hide notice to avoid clashing with the toast card.
    expression(character==='violet'?'happy':'wink');
    pulseStage('hopping',460);
    if(character==='ember')spawnZawa(2);
    else spawnSparkles('spark');
    clearTimeout(tick);$('notice').hidden=true;
  }else if(kind==='arriveOther'){
    // Calmer, peripheral nod when another Feishu chat gets a message.
    expression('wink');
    pulseStage('nodding',420);
    if(character==='ember')spawnZawa(1);
    else spawnFx('spark',[{text:'✦',x:78,y:16,dx:8,delay:0,ttl:1200}]);
    clearTimeout(tick);$('notice').hidden=true;
  }
}

desk.listen(data=>{
  character=data.prefs.character;
  skin=data.prefs.skins[character];
  paused=!!data.paused;
  theme(data.prefs);
  chooseFace(data.prefs);
  $('name').textContent=chars[data.prefs.character].name;
  $('tag').classList.toggle('idle',!!data.error||paused||!data.ready);
  $('pet').classList.toggle('paused',paused);
  $('pet').classList.toggle('unread',data.unread>0);
  $('badge').hidden=!data.unread;
  $('badge').textContent=data.unread>99?'99+':data.unread;
  if(data.unread>count){
    expression('wink');
    pulseStage('hopping',440);
    if(character==='ember')spawnZawa(2);
    else spawnSparkles('spark');
    if(!paused&&!dragActive&&!data.alertPopup)say(pickCycle(lines().arrive,arriveCursor++),3600);
  }
  count=data.unread;
});

desk.onAction?.(performAction);

function grabPet(){
  dragActive=true;
  expression('pull');
  $('pet').classList.remove('landing','nodding','shaking','hopping');
  $('pet').classList.add('moving');
  if(character==='ember')spawnZawa(1);
  say(pickCycle(lines().grabs,grabCursor++),10000);
  clearTimeout(dragLongTimer);
  dragLongTimer=setTimeout(()=>{
    if(dragActive)say(lines().longDrag,6000);
  },2400);
}

function stepPet(info){
  const stage=$('stage');
  if(!stage?.style||!info||noMotion())return;
  const tilt=Math.max(-7.5,Math.min(7.5,(info.vx||0)*0.42));
  stage.style.setProperty('--tilt',tilt.toFixed(1)+'deg');
}

function dropPet(info){
  dragActive=false;
  clearTimeout(dragLongTimer);
  const stage=$('stage');
  if(stage?.style)stage.style.setProperty('--tilt','0deg');
  expression('land');
  $('pet').classList.remove('moving');
  pulseStage('landing',360);
  const drops=lines().drops;
  let line=pickCycle(drops.normal,dropCursor++);
  if(info&&!info.cancelled&&typeof screen!=='undefined'&&screen.availHeight>400&&screen.availWidth>400){
    const topEdge=(screen.availTop||0)+135;
    const leftEdge=(screen.availLeft||0)+135;
    const rightEdge=(screen.availLeft||0)+screen.availWidth-135;
    if(Number.isFinite(info.screenY)&&info.screenY<=topEdge)line=drops.top;
    else if(Number.isFinite(info.screenX)&&(info.screenX<=leftEdge||info.screenX>=rightEdge))line=drops.side;
  }
  say(line,3400);
}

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

// Subtle ambient pipe smoke for Victorique on the library ladder skin
function ambientLoop(){
  setTimeout(()=>{
    if(!dragActive&&!paused&&!document.hidden&&character==='violet'&&skin==='library'){
      spawnFx('smoke',[{x:34,y:25,dx:-9-Math.round(Math.random()*6),ttl:2950}]);
    }
    ambientLoop();
  },15000+Math.random()*11000);
}
if(typeof setTimeout==='function'&&typeof document.createElement==='function')ambientLoop();

draggable($('pet'),e=>{
  if(e?.shiftKey)react();
  else if(e?.altKey){lastPatAt=0;headpat();}
  else {expression('idle');desk.toggle();}
},grabPet,dropPet,stepPet);

$('pet').title='单击打开私聊 · 拖动换位置 · 轻抚头顶摸头 · Shift + 单击互动 · 右键趣玩与菜单';
$('notice').onclick=()=>desk.toggle();
document.addEventListener('contextmenu',e=>{e.preventDefault();desk.menu();});
document.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')desk.toggle();});

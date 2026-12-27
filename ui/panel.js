'use strict';
let state, draft, currentId='', previous='', toastTimer, submitting=false;
const drafts=new Map();
const photos=new IntersectionObserver(entries=>{
  for(const e of entries)if(e.isIntersecting){
    photos.unobserve(e.target);
    e.target.load?.();
  }
},{root:$('scroll'),rootMargin:'80px'});
let active=0;
const jobs=[];
function pump(){
  while(jobs.length&&active<2){
    const {node,load}=jobs.shift();
    if(!node.isConnected)continue;
    active++;load().finally(()=>{active--;pump();});
  }
}
function thumbnail(message,id){
  const el=document.createElement('button');
  el.className='media'; el.textContent='载入图片…';
  el.load=()=>{
    el.disabled=true;el.textContent='载入图片…';
    jobs.push({node:el,load:async()=>{
      try{
        const img=new Image();
        img.alt='聊天图片，点击放大';
        img.src=await desk.image(id,message.id);
        await img.decode();
        if(!el.isConnected||currentId!==id)return;
        const follow=nearEnd();
        el.replaceChildren(img);el.classList.add('loaded');
        el.title='查看大图';
        el.onclick=()=>desk.view(id,message.id).catch(e=>toast(e.message));
        if(follow)requestAnimationFrame(goBottom);
      }catch(e){
        el.title=e.message;
        el.textContent='图片加载失败 · 点击重试';
        el.onclick=()=>{toast(el.title);el.load();};
      }finally{el.disabled=false;}
    }});
    pump();
  };
  photos.observe(el);return el;
}
const fmt=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
function toast(text){
  $('toast').textContent=text;$('toast').hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4200);
}
function on(id,fun){
  $(id).addEventListener('click',async()=>{try{await fun();}catch(e){toast(e.message);}});
}
function validate(){
  $('send').disabled=!!(!state?.ready || state.sending || submitting || state.auth || !$('text').value.trim());
}
function nearEnd(){const e=$('scroll');return e.scrollHeight-e.clientHeight-e.scrollTop<65;}
function goBottom(){const el=$('scroll');el.scrollTop=el.scrollHeight;$('bottom').hidden=true;}
function render(next){
  const changed=currentId!==(next.chat?.chatId||'');
  const wasHistory=state?.canShowHistory;
  const near=nearEnd()||changed;
  if(changed){
    if(currentId)drafts.set(currentId,$('text').value);
    currentId=next.chat?.chatId||'';
    $('text').value=drafts.get(currentId)||'';
  }
  state=next;
  const {prefs,chat,ready,sending,loading,waiting,unread,messages,error,paused,demo,auth}=state;
  const persona=chars[prefs.character];
  if(!draft)theme(prefs);
  if(!draft)$('character').textContent=persona.name;
  $('status').textContent=auth?'等待飞书授权':loading?'正在连接飞书':paused?'已暂停接收':demo?'离线体验':error?'同步异常':ready?'飞书已连接':'未连接';
  $('dot').classList.toggle('alerted',Boolean(error||!ready||paused||demo));
  $('status').title=next.synced?'上次同步 '+new Date(next.synced).toLocaleTimeString():'';
  $('peer').textContent=chat?.name||'选择飞书会话';
  $('refresh').disabled=!ready||loading||sending;
  $('link').disabled=!ready||demo;
  $('alert').hidden=!error&&!paused;
  $('repair').textContent=paused?'继续接收':state.needsPair?'配置应用':'重新连接';
  $('error').textContent=paused?'自动检查已暂停，仍可手动刷新。':error;
  $('past').hidden=!state.canShowHistory;
  $('empty').hidden=messages.length>0;
  $('greet').textContent=persona.skins[prefs.skins[prefs.character]]||'我的书房';
  $('hint').textContent=loading?'正在连接你的飞书私聊…':demo?'离线体验 · 只模拟回复，不发送到飞书':ready?'发给「'+chat.name+'」的消息会同步到飞书':'请在「会话与偏好」里连接飞书。';
  const sig=JSON.stringify(messages);
  if(sig!==previous){
    previous=sig;
    photos.disconnect();
    const kept=new Map([...$('list').children].map(el=>[el.dataset.id,el]));
    const rows=messages.map(m=>{
      const existing=kept.get(m.id);
      const version=JSON.stringify(m);
      if(existing?.version===version){
        const photo=existing.querySelector('.media:not(.loaded)');
        if(photo&&!photo.disabled&&!photo.onclick)photos.observe(photo);
        return existing;
      }
      const el=document.createElement('div');el.className='msg '+m.role;
      el.dataset.id=m.id;el.version=version;
      const stamp=document.createElement('small'),body=document.createElement('p');
      const t=new Date(m.createdAt);
      const date=new Date().toDateString()===t.toDateString()?'':(t.getMonth()+1)+'/'+t.getDate()+' ';
      stamp.textContent=(m.role==='me'?'我':chat.name)+'  ·  '+date+fmt.format(t);
      body.textContent=m.text;body.classList.toggle('recalled',Boolean(m.deleted));
      el.append(stamp);
      if(!m.image||m.text!=='图片')el.append(body);
      if(m.image)el.append(thumbnail(m,currentId));
      return el;
    });
    $('list').replaceChildren(...rows);
    if(near || (wasHistory&&!next.canShowHistory) || messages.at(-1)?.role==='me')requestAnimationFrame(goBottom);
    else $('bottom').hidden=false;
  }
  $('waiting').hidden=!waiting;
  $('text').disabled=!ready||sending||auth;
  $('text').placeholder=ready?(demo?'模拟发给 '+chat.name:'发给 '+chat.name+'…'):'等待连接…';
  $('send').querySelector('span').textContent=sending?'发送中':demo?'模拟':'发送';
  validate();
  $('pairing').hidden=!state.needsPair;
  $('pair').disabled=auth||loading;
  $('auth').disabled=auth||loading||sending||demo||state.needsPair;
  $('auth').textContent=auth?'等待授权…':'重新授权飞书';
  $('pause').textContent=paused?'继续接收消息':'暂停接收消息';
  $('apply').disabled=loading||sending||auth;
  if(draft && !loading && $('recipient').dataset.ids!==JSON.stringify(state.bots))fillLists();
}
function fillLists(){
  const sel=$('recipient');sel.replaceChildren();sel.dataset.ids=JSON.stringify(state.bots);
  const counts=new Map();
  for(const bot of state.bots)counts.set(bot.name,(counts.get(bot.name)||0)+1);
  for(const bot of state.bots){
    const suffix=counts.get(bot.name)>1?' · '+bot.chatId.slice(-6):'';
    sel.add(new Option(bot.name+suffix,bot.chatId));
  }
  sel.add(new Option(state.bots.length?'选择已聊过的机器人':'未找到机器人单聊',''),0);
  sel.value=state.bots.some(x=>x.chatId===draft.binding)?draft.binding:(state.chat?.chatId||'');
  sel.disabled=!state.bots.length;
  $('interval').value=String(draft.interval);
  $('pinned').checked=draft.pinned;
  updateSummary();
}
function updateSummary(){
  if(!draft)return;
  const b=state.bots.find(b=>b.chatId===$('recipient').value);
  $('summary').textContent=b?($('recipient').value===currentId?'收件人不变 · ':'切换到 · ')+b.name:'未绑定收件人';
  $('apply').textContent=b&&b.chatId!==currentId?'确认切换':'应用设置';
}
function paint(){
  theme(draft);
  const c=draft.character,look=chars[c];
  $('character').textContent=look.name;
  document.querySelectorAll('[data-char]').forEach(el=>{
    const src=artwork(el.dataset.char,draft.skins[el.dataset.char]);
    if(el.querySelector('img').getAttribute('src')!==src)el.querySelector('img').src=src;
    el.classList.toggle('selected',el.dataset.char===c);
  });
  $('skins').classList.toggle('ember',c==='ember');
  $('extra').hidden=c!=='violet';
  $('originals').hidden=c!=='violet';
  $('original').hidden=c==='violet'&&!['library','armchair'].includes(draft.skins.violet);
  $('original').textContent=c==='ember'?'放大查看立绘 ↗':'查看完整原图 ↗';
  for(const id of ['library','armchair'])$(id).classList.toggle('selected',draft.skins.violet===id);
  $('atelier').classList.toggle('selected',draft.skins.violet===2);
  $('custom').classList.toggle('selected',draft.skins.violet==='custom');
  $('custom').textContent=state.custom?'本机立绘':'＋ 导入本机立绘';
  $('replace').hidden=c!=='violet'||!state.custom;
  ['one','two'].forEach((id,n)=>{
    $(id).classList.toggle('selected',draft.skins[c]===n);
    $(id).querySelector('span').textContent=look.skins[n];
  });
  document.querySelectorAll('[data-size]').forEach(el=>el.classList.toggle('selected',Number(el.dataset.size)===draft.size));
}
function preferences(look){
  if(!state)return;
  if(!draft){draft=structuredClone(state.prefs);fillLists();}
  $('chat').hidden=true;$('preferences').hidden=false;
  $('look').hidden=!look;$('account').hidden=look;
  $('tabLook').classList.toggle('selected',look);$('tabAccount').classList.toggle('selected',!look);
  paint();
  if(state.custom&&!portraitData)desk.portrait().then(data=>{portraitData=data;if(draft)paint();});
}
function back(){
  if(!state)return;
  draft=null;$('preferences').hidden=true;$('chat').hidden=false;
  render(state);requestAnimationFrame(goBottom);
}
on('wardrobe',()=>preferences(true));on('settings',()=>preferences(false));
on('binding',()=>preferences(false));on('back',back);
on('tabLook',()=>preferences(true));on('tabAccount',()=>preferences(false));
document.querySelectorAll('[data-char]').forEach(el=>el.onclick=()=>{draft.character=el.dataset.char;paint();});
document.querySelectorAll('[data-size]').forEach(el=>el.onclick=()=>{draft.size=Number(el.dataset.size);paint();});
for(const [i,id] of ['one','two'].entries())on(id,()=>{draft.skins[draft.character]=i;paint();});
on('atelier',()=>{draft.skins.violet=2;paint();});
for(const id of ['library','armchair'])on(id,()=>{draft.skins.violet=id;paint();});
on('original',()=>desk.original(draft.character==='ember'?chars.ember.art[draft.skins.ember]:draft.skins.violet));
async function choosePortrait(){
  const data=await desk.pickPortrait();
  if(!data||!draft)return;
  portraitData=data;draft.skins.violet='custom';paint();
}
on('custom',()=>{if(!state.custom)return choosePortrait();draft.skins.violet='custom';paint();});
on('replace',choosePortrait);
$('recipient').onchange=updateSummary;
on('apply',async()=>{
  if(state.bots.length&&!$('recipient').value){preferences(false);throw Error('请选择收件人。');}
  draft.binding=$('recipient').value||state.prefs.binding;
  draft.interval=Number($('interval').value);draft.pinned=$('pinned').checked;
  $('apply').disabled=true;
  try{await desk.apply(draft);back();}
  finally{$('apply').disabled=false;}
});
on('auth',async()=>{await desk.login();toast('已完成授权，请核对绑定的会话。');});
on('pair',async()=>{if(await desk.pair($('appId').value.trim())){$('appId').value='';toast('已登记本机，请继续授权飞书。');}});
on('pause',()=>desk.later());
on('quit',()=>desk.quit());on('hide',()=>desk.hide());
on('link',()=>desk.openChat());on('past',()=>desk.reveal());
on('repair',()=>state.paused?desk.later():state.needsPair?preferences(false):desk.connect());
on('refresh',async()=>{await desk.refresh(); if(!state.error)toast('已检查新消息');});
on('bottom',goBottom);$('scroll').onscroll=()=>{if(nearEnd())$('bottom').hidden=true;};
async function send(){
  validate();
  if($('send').disabled||draft)return;
  const id=currentId,text=$('text').value;
  submitting=true;validate();
  try{
    await desk.send(id,text);
    drafts.delete(id);
    if(id===currentId&&$('text').value===text)$('text').value='';
    requestAnimationFrame(goBottom);
  }catch(e){toast(e.message);}
  finally{submitting=false;validate();$('text').focus();}
}
on('send',send);
$('text').addEventListener('input',validate);
$('text').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault();if(!e.repeat)send();
  }
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(draft)back();else desk.hide();}});
draggable($('bar'));
desk.onAction(action=>{if(action==='settings')preferences(true);else back();});
desk.listen(render);
desk.snapshot().then(data=>{if(!state)render(data);});

'use strict';
let state, draft, currentId='', previous='', toastTimer, submitting=false;
let alertDraft, savedAlerts, alertDirectory, lastMode='all', saving=false, alertAuth=false;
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
  if(draft && !saving && !alertsChanged() && !sameAlerts(savedAlerts,alertConfig(state.alerts))){
    beginAlerts();
    if(!$('alerts').hidden)paintAlerts();
  }
  updateApply();
  if(draft && !$('alerts').hidden)alertHealth();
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
  if(alertDraft?.mode==='selected'&&!alertDraft.selected.length)$('summary').textContent='请至少选择一个提醒会话';
  else if(!$('alerts').hidden&&(!b||b.chatId===currentId)){
    $('summary').textContent=alertDraft.mode==='off'?'不显示飞书提醒':alertDraft.mode==='selected'?'提醒 · 已选 '+alertDraft.selected.length+' 个会话':'提醒 · '+$('alertsMode').selectedOptions[0].textContent;
  }
  updateApply();
}
function updateApply(){
  const invalid=alertDraft?.mode==='selected'&&!alertDraft.selected.length;
  $('apply').disabled=Boolean(saving||alertAuth||state.loading||state.sending||state.auth||invalid);
}
function alertConfig(raw){
  return {mode:raw?.mode||'off',selected:[...new Set(raw?.selected||[])]};
}
function sameAlerts(a,b){
  if(a.mode!==b.mode||a.selected.length!==b.selected.length)return false;
  const ids=new Set(a.selected);
  return b.selected.every(id=>ids.has(id));
}
function alertsChanged(){return !!alertDraft&&!sameAlerts(savedAlerts,alertDraft);}
function newDirectory(){
  return {rows:new Map(),seen:new Set(),token:'',loaded:false,busy:false,error:'',limit:60};
}
function beginAlerts(){
  savedAlerts=alertConfig(state.alerts);
  alertDraft=structuredClone(savedAlerts);
  lastMode=alertDraft.mode==='off'?'all':alertDraft.mode;
  alertDirectory=newDirectory();
  $('alertSearch').value='';
}
function alertHealth(){
  const live=state.alerts||{};
  const enabled=alertDraft.mode!=='off';
  const error=alertDraft.mode==='selected'&&alertDirectory.error||live.error||'';
  const current=live.status||(enabled?'等待检查新消息':'提醒已关闭');
  $('alertStatus').textContent=current+(alertsChanged()?' · 有待应用的更改':'');
  $('alertSynced').textContent=live.synced?'上次检查 · '+new Date(live.synced).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'';
  $('alertProblem').hidden=!error;
  $('alertError').textContent=error;
  $('alertAuthorize').disabled=Boolean(alertAuth||state.auth||state.loading||state.needsPair);
  $('alertAuthorize').textContent=alertAuth||state.auth?'授权中…':'授权飞书';
}
function paintAlerts(){
  const enabled=alertDraft.mode!=='off';
  $('alertsEnabled').checked=enabled;
  $('alertScope').hidden=!enabled;
  $('alertsMode').value=enabled?alertDraft.mode:lastMode;
  $('alertPicker').hidden=alertDraft.mode!=='selected';
  if(!$('alertPicker').hidden){
    showAlertRows();
    loadAlertPage();
  }
  alertHealth();
  updateSummary();
}
function alertName(id){
  const chat=alertDirectory.rows.get(id);
  if(!chat)return alertDirectory.busy||!alertDirectory.loaded||alertDirectory.token?'正在查找…':'未找到的会话 · '+id.slice(-6);
  return alertDirectory.duplicates.has(chat.kind+'\n'+chat.name)?chat.name+' · '+id.slice(-6):chat.name;
}
function showSelection(){
  const selected=new Set(alertDraft.selected);
  $('alertCount').textContent='已选 '+selected.size;
  $('alertClear').disabled=!selected.size;
  const chips=alertDraft.selected.map(id=>{
    const name=alertName(id);
    const chip=document.createElement('button'),label=document.createElement('span');
    label.textContent=name;
    chip.className='alert-chip';chip.append(label);
    chip.title='取消选择「'+name+'」';chip.setAttribute('aria-label',chip.title);
    chip.onclick=()=>toggleAlert(id);
    return chip;
  });
  $('alertSelected').replaceChildren(...chips);
  for(const row of $('alertResults').children)row.setAttribute('aria-pressed',String(selected.has(row.dataset.id)));
  updateSummary();
}
function toggleAlert(id){
  const ids=new Set(alertDraft.selected);
  const adding=!ids.has(id);
  if(adding)ids.add(id);else ids.delete(id);
  alertDraft.selected=[...ids];
  showSelection();alertHealth();
  if(adding)$('alertSelected').scrollLeft=$('alertSelected').scrollWidth;
}
function alertQuery(){return $('alertSearch').value.trim().toLocaleLowerCase();}
function showAlertRows(){
  const dir=alertDirectory,query=alertQuery(),results=$('alertResults');
  const labels={bot:'机器人',group:'群聊',user:'单聊'};
  const seen=new Set();
  dir.duplicates=new Set();
  const matches=[...dir.rows.values()].filter(chat=>{
    const key=chat.kind+'\n'+chat.name;
    if(seen.has(key))dir.duplicates.add(key);
    seen.add(key);
    return chat.name.toLocaleLowerCase().includes(query)||labels[chat.kind]?.includes(query);
  });
  const rows=matches.slice(0,dir.limit).map(chat=>{
    const row=document.createElement('button'),label=document.createElement('span'),type=document.createElement('small');
    row.className='alert-chat';row.dataset.id=chat.chatId;
    row.title=label.textContent=alertName(chat.chatId);
    type.textContent=labels[chat.kind]||'会话';
    row.append(label,type);
    row.onclick=()=>toggleAlert(chat.chatId);
    return row;
  });
  const previous=results.scrollTop;
  results.replaceChildren(...rows);results.scrollTop=previous;
  showSelection();
  const moreLocal=dir.hasHiddenRows=matches.length>dir.limit;
  $('alertMore').hidden=!moreLocal&&!dir.token&&!dir.error;
  $('alertMore').disabled=dir.busy&&!moreLocal;
  $('alertMore').textContent=moreLocal?'显示更多':dir.error?'重试':'加载更多';
  $('alertProgress').textContent=dir.busy?(query?'正在搜索更多会话…':'正在载入会话…'):
    dir.error?'会话未加载完整':matches.length?(query?'找到 ':'已载入 ')+matches.length+' 个会话':
    query?'没有匹配的会话':dir.loaded?'暂无可选会话':'';
}
function pickerVisible(){return alertDraft?.mode==='selected'&&!$('alerts').hidden;}
async function loadAlertPage(manual=false){
  const dir=alertDirectory;
  if(!pickerVisible()||dir.busy||dir.error&&!manual)return;
  // Fetch a page on demand. Keep searching later pages while a filter is
  // active, or until previously selected IDs have names. Cache only in this draft.
  while(dir===alertDirectory && pickerVisible()){
    const unresolved=alertDraft.selected.some(id=>!dir.rows.has(id));
    if(dir.loaded&&(!dir.token||!manual&&!alertQuery()&&!unresolved))return;
    manual=false;
    dir.busy=true;dir.error='';showAlertRows();alertHealth();
    try{
      const page=await desk.notificationChats(dir.token);
      if(dir!==alertDirectory)return;
      const next=page.token||'';
      if(next&&dir.seen.has(next))throw Error('会话列表分页异常，请重试。');
      if(next)dir.seen.add(next);
      for(const chat of page.chats)dir.rows.set(chat.chatId,chat);
      dir.token=next;dir.loaded=true;
    }catch(e){dir.error=e.message||'读取会话列表失败。';}
    finally{dir.busy=false;}
    if(dir!==alertDirectory||!pickerVisible())return;
    showAlertRows();alertHealth();
    if(dir.error)return;
  }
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
function preferences(tab){
  if(!state)return;
  if(!draft){draft=structuredClone(state.prefs);beginAlerts();fillLists();}
  $('chat').hidden=true;$('preferences').hidden=false;
  for(const page of ['Look','Account','Alerts']){
    $(page.toLowerCase()).hidden=tab!==page;
    $('tab'+page).classList.toggle('selected',tab===page);
  }
  document.querySelector('.pages').scrollTop=0;
  if(tab==='Alerts')paintAlerts();
  else updateSummary();
  paint();
  if(state.custom&&!portraitData)desk.portrait().then(data=>{portraitData=data;if(draft)paint();});
}
function back(){
  if(!state)return;
  alertDraft=savedAlerts=alertDirectory=null;
  $('alertResults').replaceChildren();$('alertSelected').replaceChildren();$('alertSearch').value='';
  draft=null;$('preferences').hidden=true;$('chat').hidden=false;
  render(state);requestAnimationFrame(goBottom);
}
on('wardrobe',()=>preferences('Look'));on('settings',()=>preferences('Account'));
on('binding',()=>preferences('Account'));on('back',back);
for(const page of ['Look','Account','Alerts'])on('tab'+page,()=>preferences(page));
$('alertsEnabled').onchange=()=>{
  alertDraft.mode=$('alertsEnabled').checked?lastMode:'off';
  paintAlerts();
};
$('alertsMode').onchange=()=>{
  lastMode=alertDraft.mode=$('alertsMode').value;
  paintAlerts();
};
$('alertSearch').oninput=()=>{
  alertDirectory.limit=60;$('alertResults').scrollTop=0;
  showAlertRows();loadAlertPage();
};
on('alertClear',()=>{alertDraft.selected=[];showSelection();alertHealth();});
on('alertMore',()=>{
  alertDirectory.limit+=60;
  if(alertDirectory.hasHiddenRows)showAlertRows();
  else return loadAlertPage(true);
});
on('alertTry',async()=>{
  $('alertTry').disabled=true;
  try{await desk.tryAlert();}
  finally{$('alertTry').disabled=false;}
});
on('alertAuthorize',async()=>{
  const editing=draft;
  alertAuth=true;alertHealth();updateApply();
  try{
    await desk.authorizeAlerts();
    if(!draft||draft!==editing)return;
    alertDirectory=newDirectory();
    if(!$('alerts').hidden)paintAlerts();
    toast('授权已完成。');
  }finally{
    alertAuth=false;
    if(draft)alertHealth();
    updateApply();
  }
});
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
  if(alertDraft.mode==='selected'&&!alertDraft.selected.length){
    preferences('Alerts');throw Error('请至少选择一个提醒会话。');
  }
  if(state.bots.length&&!$('recipient').value&&!alertsChanged()){preferences('Account');throw Error('请选择收件人。');}
  draft.binding=$('recipient').value||state.prefs.binding;
  draft.interval=Number($('interval').value);draft.pinned=$('pinned').checked;
  saving=true;updateApply();
  try{await desk.apply(draft,alertsChanged()?alertConfig(alertDraft):undefined);back();}
  finally{saving=false;updateApply();}
});
on('auth',async()=>{await desk.login();toast('已完成授权，请核对绑定的会话。');});
on('pair',async()=>{if(await desk.pair($('appId').value.trim())){$('appId').value='';toast('已登记本机，请继续授权飞书。');}});
on('pause',()=>desk.later());
on('quit',()=>desk.quit());on('hide',()=>desk.hide());
on('link',()=>desk.openChat());on('past',()=>desk.reveal());
on('repair',()=>state.paused?desk.later():state.needsPair?preferences('Account'):desk.connect());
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
desk.onAction(action=>{if(action==='settings')preferences('Look');else if(action==='alerts')preferences('Alerts');else back();});
desk.listen(render);
desk.snapshot().then(data=>{if(!state)render(data);});

'use strict';
let state, draft, currentId='', previous='', toastTimer, submitting=false, whisperCursor=0, typingPing=0, lastMsgCount=0;
let alertDraft, savedAlerts, alertDirectory, lastMode='all', saving=false, alertAuth=false;
let pendingImage=null, dragDepth=0;
const drafts=new Map();
let parkedDraft=null;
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

function copyText(text,btn){
  navigator.clipboard?.writeText(text).then(()=>{
    if(!btn)return toast('已复制到剪贴板');
    const prev=btn.textContent;
    btn.textContent='已复制';
    setTimeout(()=>{if(btn.isConnected)btn.textContent=prev;},1500);
  },()=>toast('复制失败，请手动选中复制。'));
}

// Pure-DOM safe rich text renderer: fenced code blocks, inline `code`, **bold**.
// Zero innerHTML, zero HTML injection surface.
function appendInline(parent,text){
  const token=/`([^`\n]{1,200})`|\*\*([^*\n]{1,300})\*\*/g;
  let last=0, match;
  while((match=token.exec(text))){
    if(match.index>last)parent.append(document.createTextNode(text.slice(last,match.index)));
    if(match[1]!==undefined){
      const code=document.createElement('code');
      code.textContent=match[1];
      parent.append(code);
    }else{
      const strong=document.createElement('strong');
      strong.textContent=match[2];
      parent.append(strong);
    }
    last=match.index+match[0].length;
  }
  if(last<text.length)parent.append(document.createTextNode(text.slice(last)));
}

function renderRichText(container,text){
  container.replaceChildren();
  const fence=/```[^\n]*\n([\s\S]*?)```/g;
  let last=0, match;
  while((match=fence.exec(text))){
    if(match.index>last)appendInline(container,text.slice(last,match.index));
    const wrap=document.createElement('div');
    wrap.className='code-wrap';
    const pre=document.createElement('pre');
    const code=document.createElement('code');
    const snippet=match[1].replace(/\n$/,'');
    code.textContent=snippet;
    pre.append(code);
    const copyBtn=document.createElement('button');
    copyBtn.type='button';
    copyBtn.className='copy-code';
    copyBtn.textContent='复制';
    copyBtn.onclick=()=>copyText(snippet,copyBtn);
    wrap.append(pre,copyBtn);
    container.append(wrap);
    last=match.index+match[0].length;
  }
  if(last<text.length)appendInline(container,text.slice(last));
}

function dayLabel(ms){
  const d=new Date(ms), now=new Date();
  if(d.toDateString()===now.toDateString())return '今天';
  const y=new Date(now);y.setDate(now.getDate()-1);
  if(d.toDateString()===y.toDateString())return '昨天';
  return (d.getMonth()+1)+'月'+d.getDate()+'日';
}

const fmt=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
function toast(text){
  $('toast').textContent=text;$('toast').hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3800);
}
function on(id,fun){
  $(id).addEventListener('click',async()=>{try{await fun();}catch(e){toast(e.message);}});
}
function resizeInput(){
  const ta=$('text');
  ta.style.height='auto';
  ta.style.height=Math.max(42,Math.min(132,ta.scrollHeight))+'px';
  const len=ta.value.length;
  $('charCount').hidden=len<3000;
  if(len>=3000)$('charCount').textContent=len+' / 4000';
}
function formatBytes(n){
  if(!Number.isFinite(n)||n<=0)return '';
  if(n<1024)return n+' B';
  if(n<1048576)return Math.round(n/1024)+' KB';
  return (n/1048576).toFixed(1)+' MB';
}
function setAttachment(img){
  pendingImage=img||null;
  $('attachBar').hidden=!pendingImage;
  if(pendingImage){
    const preview=document.createElement('img');
    preview.alt='待发送图片预览';
    preview.src=pendingImage.dataUrl;
    $('attachThumb').replaceChildren(preview);
    $('attachName').textContent=pendingImage.name||'待发送图片';
    const sz=formatBytes(pendingImage.size);
    $('attachSize').textContent=(sz?sz+' · ':'')+'可直接发送，或补充文字一起发';
  }else{
    $('attachThumb').replaceChildren();
  }
  validate();
}
function readImageFile(file){
  if(!file)return;
  const mime=String(file.type||'').toLowerCase();
  if(!['image/png','image/jpeg','image/jpg','image/webp','image/gif'].includes(mime)){
    toast('仅支持发送 PNG、JPEG、WebP 或 GIF 图片。');
    return;
  }
  if(file.size>8*1024*1024){
    toast('图片过大，请控制在 8 MB 以内。');
    return;
  }
  const reader=new FileReader();
  reader.onload=()=>{
    if(typeof reader.result==='string'&&reader.result.startsWith('data:image/')){
      setAttachment({dataUrl:reader.result,name:file.name||'剪贴板图片',size:file.size});
      $('text').focus();
    }else{
      toast('无法读取该图片，请重试。');
    }
  };
  reader.onerror=()=>toast('无法读取该图片，请重试。');
  reader.readAsDataURL(file);
}
function validate(){
  const blocked=!state?.ready || state.sending || submitting || state.auth;
  $('send').disabled=Boolean(blocked || (!$('text').value.trim() && !pendingImage));
  $('pickImage').disabled=Boolean(blocked);
  $('attachClear').disabled=Boolean(state?.sending || submitting);
  resizeInput();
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
    setAttachment(null);
    lastMsgCount=next.messages.length;
  }
  state=next;
  const {prefs,chat,ready,sending,loading,waiting,messages,error,paused,demo,auth}=state;
  const persona=chars[prefs.character];
  const skin=prefs.skins[prefs.character];
  const scene=getSceneMeta(prefs.character,skin);
  const copy=getPersona(prefs.character).panel;
  if(!draft)theme(prefs);
  if(!draft)$('character').textContent=persona.name;
  $('openFocus').classList.toggle('focus-on',Boolean(state.focus?.active));
  if(typeof renderSheet==='function'&&!$('sheet').hidden)renderSheet();
  if(!changed&&messages.length>lastMsgCount&&prefs.chatResonance!==false){
    const newest=messages.at(-1);
    if(newest&&newest.role==='bot'&&!newest.deleted){
      desk.petSignal(newest.image?'repliedImage':'replied').catch(()=>{});
    }
  }
  lastMsgCount=messages.length;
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
  $('greet').textContent=scene.title;
  $('sceneSubtitle').textContent=scene.subtitle;
  $('sceneQuote').textContent='「'+scene.quote+'」';
  $('hint').textContent=loading?'正在连接你的飞书私聊…':demo?'离线体验 · 模拟对话不发往飞书，可用于预览体验':ready?copy.emptyReady(chat.name):'请在「会话与偏好」里连接飞书。';
  $('waitingText').textContent=copy.waiting;
  const sig=JSON.stringify(messages);
  if(sig!==previous){
    previous=sig;
    photos.disconnect();
    const kept=new Map([...$('list').children].filter(el=>el.dataset.id).map(el=>[el.dataset.id,el]));
    const nodes=[];
    let prevDay='', prevRole='', prevTime=0;
    for(const m of messages){
      const t=new Date(m.createdAt);
      const dayKey=t.toDateString();
      if(dayKey!==prevDay){
        const div=document.createElement('div');
        div.className='day-divider';
        div.textContent=dayLabel(m.createdAt);
        nodes.push(div);
        prevDay=dayKey;prevRole='';prevTime=0;
      }
      const grouped=m.role===prevRole&&Math.abs(m.createdAt-prevTime)<120000;
      const existing=kept.get(m.id);
      const version=JSON.stringify(m)+'|'+grouped;
      if(existing?.version===version){
        const photo=existing.querySelector('.media:not(.loaded)');
        if(photo&&!photo.disabled&&!photo.onclick)photos.observe(photo);
        nodes.push(existing);
      }else{
        const el=document.createElement('div');
        el.className='msg '+m.role+(grouped?' grouped':'');
        el.dataset.id=m.id;el.version=version;
        const head=document.createElement('div');
        head.className='msg-head';
        const stamp=document.createElement('small');
        stamp.textContent=(grouped?'':(m.role==='me'?'我':chat.name)+'  ·  ')+fmt.format(t);
        head.append(stamp);
        if(!m.deleted&&m.text&&(!m.image||m.text!=='图片')){
          const cp=document.createElement('button');
          cp.type='button';cp.className='msg-copy';cp.title='复制消息';
          const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
          const use=document.createElementNS('http://www.w3.org/2000/svg','use');
          use.setAttribute('href','#copy');
          svg.append(use);
          const lbl=document.createElement('span');lbl.textContent='复制';
          cp.append(svg,lbl);
          cp.onclick=()=>copyText(m.text,lbl);
          head.append(cp);
        }
        el.append(head);
        if(!m.image||m.text!=='图片'){
          const body=document.createElement('div');
          body.className='bubble'+(m.deleted?' recalled':'');
          if(m.deleted)body.textContent=m.text;
          else renderRichText(body,m.text);
          el.append(body);
        }
        if(m.image)el.append(thumbnail(m,currentId));
        nodes.push(el);
      }
      prevRole=m.role;prevTime=m.createdAt;
    }
    $('list').replaceChildren(...nodes);
    if(near || (wasHistory&&!next.canShowHistory) || messages.at(-1)?.role==='me')requestAnimationFrame(goBottom);
    else $('bottom').hidden=false;
  }
  $('waiting').hidden=!waiting;
  $('text').disabled=!ready||sending||auth;
  $('text').placeholder=ready?(demo?copy.demoPlaceholder(chat.name):copy.placeholder(chat.name)):'等待连接…';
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
  $('peekEdge').checked=draft.peekEdge!==false;
  $('petTray').checked=draft.petTray!==false;
  $('chatResonance').checked=draft.chatResonance!==false;
  $('soundFx').checked=draft.soundFx!==false;
  $('panelOpacity').value=String(draft.panelOpacity??100);
  $('opacityVal').textContent=(draft.panelOpacity??100)+'%';
  document.querySelectorAll('[data-panel-size]').forEach(el=>el.classList.toggle('selected',el.dataset.panelSize===(draft.panelSize||'standard')));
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
  const click=['direct','feishu','none'].includes(raw?.click)?raw.click:'direct';
  return {mode:raw?.mode||'off',selected:[...new Set(raw?.selected||[])],click};
}
function sameAlerts(a,b){
  if(a.mode!==b.mode||a.click!==b.click||a.selected.length!==b.selected.length)return false;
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
  $('alertClickRow').hidden=!enabled;
  $('alertsMode').value=enabled?alertDraft.mode:lastMode;
  $('alertsClick').value=alertDraft.click||'direct';
  $('alertPicker').hidden=alertDraft.mode!=='selected';
  const scopeTip=alertDraft.mode==='p2p'?'仅监控未静音的个人单聊与机器人，屏蔽全部群聊。':'';
  $('alertInfo').textContent=scopeTip+(alertDraft.click==='none'
    ?'当前为仅提示模式：提醒隐藏消息正文，卡片仅作安静提示、不可点击跳转。'
    :alertDraft.click==='feishu'
      ?'提醒隐藏消息正文，点击后通过飞书协议直接打开对应会话，聊天收件人不变。'
      :'提醒隐藏消息正文：当前机器人点击展开桌宠对话，其他会话直达飞书客户端。');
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
function pickerVisible(){return !!draft&&alertDraft?.mode==='selected'&&!$('alerts').hidden;}
async function loadAlertPage(manual=false){
  const dir=alertDirectory;
  if(!pickerVisible()||dir.busy||dir.error&&!manual)return;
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
  const c=draft.character,look=chars[c],skin=draft.skins[c];
  const scene=getSceneMeta(c,skin);
  $('character').textContent=look.name;
  $('wardrobeQuote').textContent='「'+scene.quote+'」';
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
  document.querySelectorAll('[data-panel-size]').forEach(el=>el.classList.toggle('selected',el.dataset.panelSize===(draft.panelSize||'standard')));
  $('panelOpacity').value=String(draft.panelOpacity??100);
  $('opacityVal').textContent=(draft.panelOpacity??100)+'%';
}
function preferences(tab){
  if(!state)return;
  if(parkedDraft){
    draft=parkedDraft;parkedDraft=null;
    if($('recipient').dataset.ids!==JSON.stringify(state.bots))fillLists();
    desk.previewPanel({panelSize:draft.panelSize,panelOpacity:draft.panelOpacity}).catch(()=>{});
  }
  if(!draft){draft=structuredClone(state.prefs);beginAlerts();fillLists();}
  $('chat').hidden=true;$('preferences').hidden=false;
  desk.chatView(false).catch(()=>{});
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
function syncFormToDraft(){
  if(!draft)return;
  if($('recipient').value)draft.binding=$('recipient').value;
  draft.interval=Number($('interval').value);
  draft.pinned=$('pinned').checked;
  draft.peekEdge=$('peekEdge').checked;
  draft.petTray=$('petTray').checked;
  draft.chatResonance=$('chatResonance').checked;
  draft.soundFx=$('soundFx').checked;
}
function back(keepSettings=false){
  if(!state)return;
  if(draft)desk.previewPanel(null).catch(()=>{});
  if(draft&&keepSettings){
    syncFormToDraft();
    parkedDraft=draft;
    toast('设置已暂存，重新打开设置即可继续编辑。');
  }else if(draft){
    alertDraft=savedAlerts=alertDirectory=null;
    $('alertResults').replaceChildren();$('alertSelected').replaceChildren();$('alertSearch').value='';
  }
  draft=null;$('preferences').hidden=true;$('chat').hidden=false;
  desk.chatView(true).catch(()=>{});
  render(state);requestAnimationFrame(goBottom);
}
on('wardrobe',()=>preferences('Look'));on('settings',()=>preferences('Account'));
on('binding',()=>preferences('Account'));on('back',back);
on('portrait',()=>{
  const who=(draft||state?.prefs)?.character||'violet';
  toast(pickCycle(getPersona(who).panel.whispers,whisperCursor++));
});
for(const page of ['Look','Account','Alerts'])on('tab'+page,()=>preferences(page));
$('alertsEnabled').onchange=()=>{
  alertDraft.mode=$('alertsEnabled').checked?lastMode:'off';
  paintAlerts();
};
$('alertsMode').onchange=()=>{
  lastMode=alertDraft.mode=$('alertsMode').value;
  paintAlerts();
};
$('alertsClick').onchange=()=>{
  alertDraft.click=$('alertsClick').value;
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
  try{await desk.tryAlert(alertDraft?.click||'direct');}
  finally{$('alertTry').disabled=false;}
});
on('alertAuthorize',async()=>{
  const editing=draft;
  alertAuth=true;alertHealth();updateApply();
  try{
    await desk.authorizeAlerts(alertDraft?.mode);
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
document.querySelectorAll('[data-panel-size]').forEach(el=>el.onclick=()=>{
  draft.panelSize=el.dataset.panelSize;
  paint();
  desk.previewPanel({panelSize:draft.panelSize,panelOpacity:draft.panelOpacity}).catch(()=>{});
});
$('panelOpacity').addEventListener('input',()=>{
  draft.panelOpacity=Number($('panelOpacity').value);
  $('opacityVal').textContent=draft.panelOpacity+'%';
  desk.previewPanel({panelSize:draft.panelSize,panelOpacity:draft.panelOpacity}).catch(()=>{});
});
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
  draft.peekEdge=$('peekEdge').checked;draft.petTray=$('petTray').checked;
  draft.chatResonance=$('chatResonance').checked;draft.soundFx=$('soundFx').checked;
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
  const id=currentId,text=$('text').value,photo=pendingImage;
  submitting=true;validate();
  try{
    if(photo){
      await desk.sendImage(id,photo.dataUrl,text);
      if(id===currentId){
        setAttachment(null);
        if($('text').value===text)$('text').value='';
      }
      drafts.delete(id);
    }else{
      await desk.send(id,text);
      drafts.delete(id);
      if(id===currentId&&$('text').value===text)$('text').value='';
    }
    if(state?.prefs?.chatResonance!==false)desk.petSignal('sent').catch(()=>{});
    requestAnimationFrame(goBottom);
  }catch(e){toast(e.message);}
  finally{submitting=false;validate();$('text').focus();}
}
on('send',send);
on('pickImage',async()=>{
  if($('pickImage').disabled||draft)return;
  const picked=await desk.pickImage();
  if(picked){setAttachment(picked);$('text').focus();}
});
on('attachClear',()=>{setAttachment(null);$('text').focus();});
document.addEventListener('paste',e=>{
  if(draft||$('chat').hidden||$('pickImage').disabled)return;
  const items=[...(e.clipboardData?.items||[])];
  const imgItem=items.find(it=>it.kind==='file'&&String(it.type||'').startsWith('image/'));
  if(!imgItem)return;
  e.preventDefault();
  readImageFile(imgItem.getAsFile());
});
$('chat').addEventListener('dragenter',e=>{
  if(draft||$('pickImage').disabled||!e.dataTransfer?.types?.includes('Files'))return;
  e.preventDefault();dragDepth++;$('composer').classList.add('drop-over');
});
$('chat').addEventListener('dragover',e=>{
  if(draft||$('pickImage').disabled||!e.dataTransfer?.types?.includes('Files'))return;
  e.preventDefault();e.dataTransfer.dropEffect='copy';
});
$('chat').addEventListener('dragleave',e=>{
  if(!dragDepth)return;
  e.preventDefault();dragDepth=Math.max(0,dragDepth-1);
  if(!dragDepth)$('composer').classList.remove('drop-over');
});
$('chat').addEventListener('drop',e=>{
  dragDepth=0;$('composer').classList.remove('drop-over');
  if(draft||$('pickImage').disabled||!e.dataTransfer?.files?.length)return;
  e.preventDefault();
  const files=[...e.dataTransfer.files];
  const img=files.find(f=>String(f.type||'').startsWith('image/'))||files[0];
  readImageFile(img);
});
$('text').addEventListener('input',()=>{
  validate();
  if(state?.prefs?.chatResonance!==false&&$('text').value.trim()){
    const now=Date.now();
    if(now-typingPing>1200){typingPing=now;desk.petSignal('typing').catch(()=>{});}
  }
});
$('text').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault();if(!e.repeat)send();
  }
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(typeof closeSheet==='function'&&!$('sheet').hidden)closeSheet();
    else if(draft)back();
    else desk.hide();
  }
  else if((e.metaKey||e.ctrlKey)&&e.key===','){e.preventDefault();preferences('Account');}
  else if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='r'&&!draft&&!$('refresh').disabled){
    e.preventDefault();$('refresh').click();
  }
});
draggable($('bar'));
desk.onAction(action=>{
  if(action==='settings')preferences('Look');
  else if(action==='alerts')preferences('Alerts');
  else if(action==='arcade'&&typeof openSheet==='function')openSheet('arcade');
  else if(action==='focus'&&typeof openSheet==='function')openSheet('focus');
  else if(action!=='alertChat'||!saving)back(action==='alertChat');
});
desk.listen(render);
desk.snapshot().then(data=>{if(!state)render(data);});

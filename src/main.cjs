'use strict';
const {app,BrowserWindow,screen,Tray,Menu,ipcMain,shell,powerMonitor,nativeImage,session}=require('electron');
const fs=require('node:fs'), path=require('node:path');
const {Session,preferences}=require('./session.cjs');
const {Feishu}=require('./feishu.cjs');
const {Demo}=require('./demo.cjs');
const {configured,pair}=require('./pair.cjs');
const {Pictures}=require('./pictures.cjs');
const {Alerts,alertSettings,validChat,sameAlertScope,alertTarget}=require('./alerts.cjs');
const {Toast}=require('./toast.cjs');
const {capturePlacement,restorePlacement,fitBounds}=require('./window-utils.cjs');
const demo=process.argv.includes('--demo'),smoke=demo&&process.argv.includes('--smoke');
const asset=file=>path.join(__dirname,'..','assets',file);
let pet,panel,tray,model,placement,timer,moving,quitting=false,paused=false,locked=false,initialized=false,auth=false;
let needsPair=false;
let pictures,alerts,popup,alertTimer,previousUnread=0,boundBadge=0,alertRun=0,panelPreview=null,inPreferences=false;
let peekSide='',panelSide='left';
const focus={active:false,paused:false,remainingSec:0,totalSec:0,deferAlerts:true,timer:null,deferred:new Map()};
const PANEL_SIZES={compact:{width:344,height:496},standard:{width:380,height:548},large:{width:426,height:638}};
const alertDirectory=new Set();
const config=()=>path.join(app.getPath('userData'),'preferences.json');
if(demo)app.setPath('userData',path.join(app.getPath('userData'),smoke?'check':'preview'));
function read(){
  if(demo)return {};
  try{return JSON.parse(fs.readFileSync(config(),'utf8'))||{};}catch{return {};}
}
function save(prefs){
  if(demo)return;
  const data=JSON.stringify({...preferences(prefs),placement,artEdition:1,alerts:alerts.prefs});
  fs.writeFileSync(config()+'.tmp',data,{mode:0o600});
  fs.renameSync(config()+'.tmp',config());
}
function petSize(){
  const width=model.prefs.size+48;
  return {width,height:Math.round(model.prefs.size*1.125)+112};
}
function place(){
  const bounds=restorePlacement(placement,petSize(),screen.getAllDisplays().map(d=>d.workArea),screen.getPrimaryDisplay().workArea);
  pet.setBounds(bounds);
  align();
}
function panelBox(){
  const key=panelPreview?.panelSize||model.prefs.panelSize;
  return PANEL_SIZES[key]||PANEL_SIZES.standard;
}
function applyPanelOpacity(){
  if(!panel||panel.isDestroyed()||typeof panel.setOpacity!=='function')return;
  const pct=panelPreview?.panelOpacity??model.prefs.panelOpacity;
  panel.setOpacity(Math.max(0.55,Math.min(1,pct/100)));
}
function computePeekSide(){
  if(!pet||pet.isDestroyed())return '';
  const b=pet.getBounds(),area=screen.getDisplayMatching(b).workArea;
  if(b.x<=area.x+28)return 'left';
  if(b.x+b.width>=area.x+area.width-28)return 'right';
  return '';
}
function focusSnapshot(){
  return {active:focus.active,paused:focus.paused,remainingSec:focus.remainingSec,
    totalSec:focus.totalSec,deferAlerts:focus.deferAlerts,deferred:focus.deferred.size};
}
function flushDeferredFocus(completed=false){
  const items=[...focus.deferred.values()];
  focus.deferred.clear();
  if(completed)petAct({kind:'focusDone',deferred:items.length});
  if(items.length&&canAlert()&&alerts.prefs.mode!=='off')notify(items);
}
function stopFocus(completed=false){
  clearInterval(focus.timer);focus.timer=null;
  const wasActive=focus.active;
  focus.active=false;focus.paused=false;focus.remainingSec=0;focus.totalSec=0;
  if(wasActive)flushDeferredFocus(completed);
  push();
}
function startFocus(minutes,deferAlerts=true){
  const mins=Math.max(1,Math.min(120,Math.round(Number(minutes)||25)));
  clearInterval(focus.timer);
  focus.active=true;focus.paused=false;focus.totalSec=mins*60;focus.remainingSec=mins*60;
  focus.deferAlerts=deferAlerts!==false;focus.deferred.clear();
  petAct({kind:'focusStart',minutes:mins});
  focus.timer=setInterval(()=>{
    if(!focus.active||focus.paused||quitting)return;
    focus.remainingSec=Math.max(0,focus.remainingSec-1);
    if(focus.remainingSec<=0)stopFocus(true);
    else push();
  },1000);
  push();
}
function align(){
  const b=pet.getBounds(),area=screen.getDisplayMatching(b).workArea,
    target=panelBox(),
    width=Math.min(area.width,target.width),height=Math.min(area.height,target.height),
    left=b.x-area.x,right=area.x+area.width-b.x-b.width;
  const placeLeft=left>=width-10 || left>=right;
  const x=placeLeft ? b.x-width+12 : b.x+b.width-12;
  const y=b.y+b.height-height+3;
  panelSide=placeLeft?'left':'right';
  peekSide=computePeekSide();
  panel.setBounds(fitBounds({x,y,width,height},area));
  applyPanelOpacity();
  popup?.position();
}
function setPin(){
  for(const win of [panel,pet])win.setAlwaysOnTop(model.prefs.pinned,'floating');
}
function schedule(delay=model.delay()){
  clearTimeout(timer);
  if(!model.ready || paused || locked || quitting || smoke)return;
  timer=setTimeout(async()=>{await model.poll();schedule();},delay);
}
async function openFeishuChat(id){
  if(!validChat(id))return;
  const query='applink.feishu.cn/client/chat/open?openChatId='+encodeURIComponent(id);
  // Prefer native desktop protocol to jump straight into Feishu without opening a browser tab.
  for(const url of ['feishu://'+query,'https://'+query]){
    try{await shell.openExternal(url);return;}catch{}
  }
  throw Error('无法打开飞书。');
}
function isViewingBoundChat(){
  if(!initialized||quitting||!panel||panel.isDestroyed()||!panel.isVisible()||!model.visible||inPreferences||!model.ready||!model.chat?.chatId)return false;
  return model.prefs.pinned||panel.isFocused();
}
function syncBoundRead(){
  if(!isViewingBoundChat())return;
  const chatId=model.chat.chatId;
  alerts?.markSeen(model.messages);
  popup?.dismissChat(chatId);
  focus.deferred.delete(chatId);
  boundBadge=0;
}
function canAlert(){return !paused&&!locked&&!auth&&!quitting&&!needsPair;}
function notify(rows){
  if(!canAlert()||alerts.prefs.mode==='off')return;
  const activeId=isViewingBoundChat()?model.chat.chatId:null;
  const filtered=activeId?rows.filter(r=>r.chatId!==activeId):rows;
  if(!filtered.length)return;
  if(alerts.prefs.mode==='bound'&&(!model.ready||filtered[0]?.chatId!==model.chat?.chatId))return;
  if(focus.active&&!focus.paused&&focus.deferAlerts){
    for(const r of filtered){
      if(!validChat(r.chatId))continue;
      const existing=focus.deferred.get(r.chatId);
      if(existing)existing.count+=r.count;
      else focus.deferred.set(r.chatId,{chatId:r.chatId,name:r.name,count:r.count});
    }
    push();
    return;
  }
  let hasBound=false;
  const enriched=filtered.map(r=>{
    const bound=r.chatId===model.chat?.chatId;
    if(bound){
      hasBound=true;
      if(!model.visible)boundBadge+=r.count;
    }
    return {...r,bound};
  });
  popup.show(enriched,false,alerts.prefs.click);
  petAct(hasBound?'arriveBound':'arriveOther');
}
function scheduleAlerts(delay=alerts.delay){
  clearTimeout(alertTimer);
  if(!canAlert()||!alerts.searches||smoke)return;
  const run=++alertRun;
  alertTimer=setTimeout(async()=>{
    const gen=alerts.generation;
    await alerts.poll();
    if(quitting||run!==alertRun)return;
    if(gen!==alerts.generation){popup.clear();alertDirectory.clear();boundBadge=0;}
    push();scheduleAlerts();
  },delay);
}
function restartAlerts(){
  alertRun++;
  alerts.reset();popup.clear();boundBadge=0;previousUnread=model.unread;
  if(isViewingBoundChat())alerts.markSeen(model.messages);
  scheduleAlerts(2000);
}
function current(){return {...model.snapshot(),alerts:alerts.state(paused),focus:focusSnapshot(),auth,demo,paused,needsPair,custom:!!pictures?.portrait};}
function push(){
  if(!initialized||quitting)return;
  const data=current();
  const viewing=isViewingBoundChat();
  const freshBound=model.takeArrived();
  if(viewing)alerts?.markSeen(model.messages);
  const delta=data.unread-previousUnread;
  previousUnread=data.unread;
  if(!data.unread)boundBadge=0;
  if(!viewing&&canAlert()&&alerts.includesBound(data.chat?.chatId)){
    if(freshBound.length)alerts.bound(data.chat,freshBound.length,freshBound).then(()=>push());
    else if(delta>0&&alerts.prefs.mode==='bound')alerts.bound(data.chat,delta).then(()=>push());
  }
  pictures?.sync();
  panel.webContents.send('state',data);
  const unread=canAlert()&&alerts.prefs.mode!=='off'?Math.min(boundBadge,data.unread):0;
  pet.webContents.send('state',{
    prefs:data.prefs,error:data.error,paused,ready:data.ready,unread,
    waiting:data.waiting,alertPopup:Boolean(popup?.rows.length),
    peekSide,panelSide,panelOpen:Boolean(panel?.isVisible()),focus:data.focus,
  });
  tray?.setToolTip('Violet Desk · '+(focus.active?'专注中':unread?unread+' 条未读':data.chat?.name||'选择机器人'));
}
function hide(){
  if(isViewingBoundChat())alerts?.markSeen(model.messages);
  panelPreview=null;
  applyPanelOpacity();
  pictures.close();
  panel.hide();model.show(false);schedule();
}
function show(action){
  if(!initialized)return;
  if(action==='settings'||action==='alerts')inPreferences=true;
  else if(action==='chat'||action==='alertChat')inPreferences=false;
  align();panel.show();panel.focus();model.show(true);
  if(isViewingBoundChat())syncBoundRead();
  if(action)panel.webContents.send('action',action);
  if(!paused && Date.now()-model.synced>4000)schedule(180);
}
function toggle(){if(panel.isVisible())hide();else show('chat');}
function pause(){paused=!paused;restartAlerts();push();schedule(paused?0:200);}
function petAct(action){
  if(!initialized||quitting)return;
  pet.webContents.send('action',typeof action==='string'?{kind:action}:action);
}
function toggleSoundFx(){
  model.prefs={...model.prefs,soundFx:!model.prefs.soundFx};
  try{save(model.prefs);}catch{}
  push();
}
function menu(){
  const ember=model?.prefs?.character==='ember';
  const options=[
    {label:'打开对话',click:()=>show('chat')},
    {type:'separator'},
    {label:ember?'递一罐冰啤酒':'递一颗糖果',click:()=>petAct('treat')},
    {label:ember?'E-Card 心理战…':'智慧之泉 · 决断与短谜…',click:()=>show('arcade')},
    {label:focus.active?'管理专注计时…':'开启专注计时…',click:()=>show('focus')},
    {label:ember?'拍拍肩打气':'摸摸头',click:()=>petAct('headpat')},
    {label:'打声招呼',click:()=>petAct('greet')},
    {type:'separator'},
    {label:'角色与会话',click:()=>show('settings')},
    {label:'消息提醒…',click:()=>show('alerts')},
    {label:model?.prefs?.soundFx?'关闭交互音效':'开启交互音效',click:toggleSoundFx},
    {label:paused?'继续接收消息':'暂停接收消息',click:pause},
    {type:'separator'},
    {label:'重置位置',click:()=>{placement=null;place();save(model.prefs);}},
    {label:'退出 Violet Desk',click:()=>app.quit()},
  ];
  Menu.buildFromTemplate(options).popup();
}
function create(kind,size){
  const w=new BrowserWindow({...size,transparent:true,show:false,hasShadow:false,frame:false,
    backgroundColor:'#00000000',resizable:false,maximizable:false,minimizable:false,fullscreenable:false,
    title:kind==='pet'?'Violet Desk':'Violet Desk · 飞书私聊',
    icon:asset('icon.png'),skipTaskbar:kind==='pet',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,sandbox:true,
      contextIsolation:true,spellcheck:false,webSecurity:true,backgroundThrottling:true,devTools:!app.isPackaged}});
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  w.webContents.on('will-navigate',e=>e.preventDefault());
  w.webContents.on('will-attach-webview',e=>e.preventDefault());
  w.on('close',e=>{if(!quitting){e.preventDefault();if(kind==='panel')hide();else app.quit();}});
  return w;
}

ipcMain.on('move',(e,op)=>{
  if(!initialized || (e.sender!==pet.webContents && e.sender!==panel.webContents))return;
  const cursor=screen.getCursorScreenPoint();
  if(op==='start')moving={cursor,pet:pet.getBounds(),owner:e.sender};
  if(!moving || moving.owner!==e.sender)return;
  if(op==='step'){
    const {x,y,width,height}=moving.pet;
    const area=screen.getDisplayNearestPoint(cursor).workArea;
    pet.setBounds(fitBounds({x:x+cursor.x-moving.cursor.x,y:y+cursor.y-moving.cursor.y,width,height},area));
    if(panel.isVisible())align();else popup.position();
  }
  if(op==='stop'){
    moving=null;
    const b=pet.getBounds();
    placement=capturePlacement(b,screen.getDisplayMatching(b).workArea);
    peekSide=computePeekSide();
    try{save(model.prefs);}catch{}
    push();
  }
});
ipcMain.handle('desk',async(e,op,...args)=>{
  const main=e.sender===panel.webContents;
  if(op==='alertAction'&&e.sender===popup?.win.webContents){
    try{await popup.action(...args);return {ok:true};}
    catch{return {ok:false,message:'无法打开飞书。'};}
  }
  if(op==='viewerClose'&&pictures?.viewer?.webContents===e.sender){pictures.close();return {ok:true};}
  if(op==='portrait'&&(main||e.sender===pet.webContents))return {ok:true,data:pictures.portrait};
  if(!main && (e.sender!==pet.webContents || !['toggle','settings','menu','openArcade','openFocus'].includes(op)))return {ok:false,message:'不支持此操作'};
  try{
    let data;
    switch(op){
      case 'snapshot':data=current();break;
      case 'toggle':toggle();break;
      case 'hide':hide();break;
      case 'quit':app.quit();break;
      case 'menu':menu();break;
      case 'settings':show('settings');break;
      case 'openArcade':show('arcade');break;
      case 'openFocus':show('focus');break;
      case 'chatView':
        inPreferences=!args[0];
        if(isViewingBoundChat()){syncBoundRead();push();}
        break;
      case 'later':pause();break;
      case 'petSignal':{
        const sig=args[0];
        if(['arcadeWin','arcadeLose','arcadeDraw'].includes(sig)){
          petAct({kind:'arcadeReact',outcome:sig==='arcadeWin'?'win':sig==='arcadeLose'?'lose':'draw'});
        }else if(['typing','idle','sent','replied','repliedImage'].includes(sig)&&model.prefs.chatResonance){
          petAct({kind:'signal',signal:sig});
        }
        break;
      }
      case 'focusAction':{
        const cmd=args[0], opts=args[1]||{};
        if(cmd==='start')startFocus(opts.minutes,opts.deferAlerts);
        else if(cmd==='pause'&&focus.active){focus.paused=true;push();}
        else if(cmd==='resume'&&focus.active){focus.paused=false;push();}
        else if(cmd==='stop')stopFocus(false);
        data=focusSnapshot();
        break;
      }
      case 'tryAlert':
        if(!locked)popup.show([{count:1}],true,typeof args[0]==='string'?args[0]:alerts.prefs.click);
        break;
      case 'previewPanel':{
        if(args[0]===null){
          panelPreview=null;
        }else{
          const clean=preferences(args[0]||{});
          panelPreview={panelSize:clean.panelSize,panelOpacity:clean.panelOpacity};
        }
        align();
        break;
      }
      case 'notificationChats':{
        const token=args[0]||'';
        if(auth||typeof token!=='string'||token.length>8192)throw Error('暂时无法读取会话列表。');
        data=await model.api.notificationChats(token);
        for(const c of data.chats)alertDirectory.add(c.chatId);
        break;
      }
      case 'connect':
        if(!auth){await model.connect();schedule();}
        break;
      case 'refresh':await model.poll();schedule();break;
      case 'reveal':model.reveal();break;
      case 'image':data=await pictures.read(args[0],args[1]);break;
      case 'view':await pictures.show(args[0],args[1]);break;
      case 'original':await pictures.original(args[0]);break;
      case 'pickPortrait':
        if(demo)throw Error('请在正式模式导入本机立绘。');
        data=await pictures.choose();if(data)push();break;
      case 'pickImage':
        if(auth||model.sending||!model.ready)throw Error('当前无法选择图片。');
        data=await pictures.chooseAttachment();break;
      case 'openChat':
        if(!demo&&model.ready)await openFeishuChat(model.chat.chatId);
        break;
      case 'send':
        if(demo||!auth) {
          await model.send(args[0],args[1]);schedule(demo?550:1500);
        } else throw Error('授权尚未完成。');
        break;
      case 'sendImage':
        if(demo||!auth){
          const sent=await model.sendImage(args[0],args[1],args[2]||'');
          if(sent?.id)pictures.remember(args[0],sent.id,args[1]);
          schedule(demo?550:1500);
        }else throw Error('授权尚未完成。');
        break;
      case 'apply':{
        if(auth)throw Error('请先完成授权。');
        const next=args[1]===undefined?null:alertSettings(args[1],true);
        if(next?.selected.some(id=>!alertDirectory.has(id)&&!alerts.prefs.selected.includes(id)))
          throw Error('请从飞书会话列表中选择提醒对象。');
        const oldBinding=model.prefs.binding;
        if(args[0])await model.apply(args[0]);
        const previous=alerts.prefs;
        if(next){
          alerts.prefs=next;
          try{save(model.prefs);}catch(e){alerts.prefs=previous;throw e;}
        }
        const rebound=oldBinding!==model.prefs.binding;
        if(!sameAlertScope(previous,alerts.prefs)||(rebound&&alerts.prefs.mode==='bound'))restartAlerts();
        else if(rebound||previous.click!==alerts.prefs.click)popup.refreshSettings(alerts.prefs.click,model.chat?.chatId);
        panelPreview=null;
        setPin();place();schedule();push();break;
      }
      case 'pair':{
        if(!needsPair||demo||auth||model.sending||model.loading)throw Error('当前无需登记。');
        if(typeof args[0]!=='string'||!/^cli_[a-zA-Z0-9]{8,48}$/.test(args[0]))throw Error('仅填写已有应用的 App ID。');
        const confirm=await require('electron').dialog.showMessageBox(panel,{
          type:'question',buttons:['取消','去飞书确认'],defaultId:0,cancelId:0,
          message:'为此电脑登记应用签名公钥？',
          detail:'仅供应用维护者使用。确认后这台电脑可以认证应用 '+args[0]+'。请核对官方页面显示的名称。'
        });
        if(confirm.response!==1)return {ok:true,data:false};
        auth=true;push();
        try{await pair(args[0],url=>shell.openExternal(url));needsPair=false;data=true;}
        finally{auth=false;push();}
        break;
      }
      case 'authorizeAlerts':
      case 'login':{
        if(demo||auth||model.sending||model.loading)break;
        auth=true;restartAlerts();alertDirectory.clear();push();clearTimeout(timer);
        const scopeMode=op==='authorizeAlerts'?(args[0]==='p2p'?'p2p':true):(alerts.prefs.mode==='p2p'?'p2p':alerts.searches);
        try{
          await require('./login.cjs').login(url=>shell.openExternal(url),scopeMode);
          await model.connect();
        }finally{auth=false;restartAlerts();push();schedule();}
        break;
      }
      default:throw Error('不支持此操作');
    }
    return {ok:true,data};
  }catch(e){
    return {ok:false,message:/[\u4e00-\u9fff]/.test(e.message)&&!e.code?e.message:'操作未完成，请检查本地设置。'};
  }
});
app.on('before-quit',()=>{quitting=true;clearTimeout(timer);clearTimeout(alertTimer);clearInterval(focus.timer);alerts?.reset();popup?.quit();});
app.on('window-all-closed',()=>app.quit());
app.on('activate',()=>show('chat'));
app.on('second-instance',()=>show('chat'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function check(){
  const assert=require('node:assert/strict');
  // CI and a live desk can occlude the demo. Keep only these test windows rendering.
  for(const w of [panel,pet,popup.win])w.webContents.setBackgroundThrottling(false);
  const out=path.join(process.cwd(),'out','previews');
  fs.mkdirSync(out,{recursive:true});
  const script=s=>panel.webContents.executeJavaScript(s);
  const shot=async(w,name)=>{
    await delay(520);
    const img=await w.webContents.capturePage();
    if(img.isEmpty())throw Error('empty image '+name);
    fs.writeFileSync(path.join(out,name+'.png'),img.toPNG());
  };
  const actor=s=>pet.webContents.executeJavaScript(s);
  const checkPet=async(skin,width,height)=>{
    await actor("$('figure').decode()");
    assert.deepEqual(await actor("[$('figure').naturalWidth,$('figure').naturalHeight]"),[width,height]);
    assert.ok(await actor(`(() => {
      const a=$('figure').getBoundingClientRect(), b=$('face').getBoundingClientRect();
      return !$('face').hidden && $('face').width===$('figure').naturalWidth*2 &&
        ['top','left','width','height'].every(p=>Math.abs(a[p]-b[p])<1);
    })()`));
    await shot(pet,skin==='library'?'pet':'pet-armchair');
    await actor("grabPet(); if(!reduced.matches){cancelAnimationFrame(frame);drawFace(started+110);cancelAnimationFrame(frame)}");
    assert.ok(await actor("$('pet').classList.contains('moving') && !$('notice').hidden"));
    if(!await actor('reduced.matches')){
      assert.ok(await actor("pen.getImageData(0,0,canvas.width,canvas.height).data.some(n=>n>0)"));
      await shot(pet,skin+'-blink');
    }
    await actor("dropPet()");
    assert.ok(await actor("!$('pet').classList.contains('moving') && !$('notice').hidden"));
    await actor("performAction('treat'); if(!reduced.matches){cancelAnimationFrame(frame);drawFace(started+180);cancelAnimationFrame(frame)}");
    assert.ok(await actor("!$('notice').hidden"));
    if(skin==='library')await shot(pet,'pet-treat');
    await actor("$('notice').hidden=true");
  };
  const checkOriginal=async(width,height)=>{
    await script("$('original').click()");
    for(let i=0;i<40&&!pictures.viewer?.isVisible();i++)await delay(100);
    assert.ok(pictures.viewer?.isVisible());
    const viewer=pictures.viewer.webContents;
    await viewer.executeJavaScript("document.getElementById('photo').decode()");
    assert.deepEqual(await viewer.executeJavaScript("[photo.naturalWidth,photo.naturalHeight]"),[width,height]);
    pictures.close();
  };
  await shot(panel,'desk');
  await checkPet('library',500,750);
  await script("$('openArcade').click()");
  await delay(180);
  assert.ok(await script("!$('sheet').hidden && !$('arcadeViolet').hidden"));
  await script("$('optA').value='先修 Bug';$('optB').value='喝杯红茶';$('decideRun').click()");
  await delay(140);
  assert.ok(await script("!$('decideResult').hidden"));
  await shot(panel,'arcade-violet');
  await script("$('tabRiddle').click();$('riddleHintBtn').click();$('riddleAnswerBtn').click()");
  assert.ok(await script("!$('riddleAnswerText').hidden && document.querySelectorAll('.riddle-cat').length===5 && $('riddleNo').textContent.includes('1 / 80')"));
  await script("document.querySelector('.riddle-cat[data-cat=mystery]').click()");
  assert.ok(await script("$('riddleTag').textContent.includes('微推理') && $('riddleNo').textContent.includes('1 / 20') && $('riddleAnswerText').hidden"));
  await script("$('riddleNextBtn').click()");
  assert.ok(await script("$('riddleNo').textContent.includes('2 / 20') && !$('riddlePrevBtn').disabled"));
  await script("$('riddlePrevBtn').click()");
  assert.ok(await script("$('riddleNo').textContent.includes('1 / 20')"));
  await script("$('sheetClose').click()");
  await script("$('openFocus').click()");
  await delay(160);
  assert.ok(await script("!$('sheetFocus').hidden"));
  await script("$('focusStartBtn').click()");
  await delay(160);
  assert.ok(focus.active && await actor("!$('focusPill').hidden"));
  await shot(panel,'focus-running');
  await script("$('focusStop').click();$('sheetClose').click()");
  await delay(120);
  assert.ok(!focus.active && await actor("$('focusPill').hidden"));
  await script("document.getElementById('settings').click()");
  await shot(panel,'preferences');
  await script("document.querySelector('[data-panel-size=compact]').click();$('panelOpacity').value='82';$('panelOpacity').dispatchEvent(new Event('input'))");
  await delay(140);
  assert.equal(panel.getBounds().width,344);
  assert.ok(Math.abs(panel.getOpacity()-0.82)<0.02);
  await script("$('back').click()");
  await delay(120);
  assert.equal(panel.getBounds().width,380);
  assert.ok(Math.abs(panel.getOpacity()-1)<0.02);
  await script("document.getElementById('wardrobe').click()");
  await shot(panel,'settings');
  await checkOriginal(500,750);
  await script("document.getElementById('armchair').click()");
  await shot(panel,'armchair');
  await checkOriginal(370,540);
  const recipient=model.prefs.binding;
  await script("$('apply').click()");
  await shot(panel,'chair-chat');
  assert.equal(model.prefs.skins.violet,'armchair');
  assert.equal(model.prefs.binding,recipient);
  await checkPet('armchair',370,540);
  await script("$('wardrobe').click()");
  await script("document.getElementById('two').click()");
  await shot(panel,'rose');
  await script("document.getElementById('atelier').click()");
  await shot(panel,'atelier');
  assert.ok(await script("Array.from(document.images).every(i=>i.complete&&i.naturalWidth>0)"));
  await script("$('library').click()");
  for(const [index,look] of ['kaiji-plaid','kaiji-jacket'].entries()){
    if(index)await script("$('wardrobe').click()");
    await script("document.querySelector('[data-char=ember]').click()");
    await script(index?"$('two').click()":"$('one').click()");
    await shot(panel,look+'-wardrobe');
    const [w,h]=await script("(() => {const img=document.querySelector('[data-char=ember] img');return [img.naturalWidth,img.naturalHeight]})()");
    assert.ok(w>0&&h>w*2);
    await checkOriginal(w,h);
    await script("$('apply').click()");
    await shot(panel,look+'-chat');
    assert.equal(model.prefs.character,'ember');
    assert.equal(model.prefs.skins.ember,index);
    assert.equal(model.prefs.binding,recipient);
    assert.ok(await actor("$('face').hidden && getComputedStyle($('figure')).animationName==='none'"));
    assert.ok(await actor("$('figure').src.endsWith('/"+look+".png') && $('figure').naturalWidth>0"));
    assert.ok(await script("document.querySelector('#portrait img').src.endsWith('/"+look+"-avatar.png')"));
    await shot(pet,look);
    await actor("grabPet();dropPet()");
    assert.ok(await actor("!$('notice').hidden && $('notice').textContent.includes('翻盘')"));
    if(index===0){
      await actor("performAction('oracle')");
      await shot(pet,'kaiji-oracle');
    }
    await actor("$('notice').hidden=true");
  }
  await script("$('openArcade').click()");
  await delay(180);
  assert.ok(await script("!$('sheet').hidden && !$('arcadeEmber').hidden"));
  await script("document.querySelector('.ecard-btn')?.click()");
  await delay(160);
  await shot(panel,'arcade-kaiji');
  await script("$('sheetClose').click()");
  await script("document.getElementById('text').value='请帮我看一下 `status` 与 **关键线索**。';document.getElementById('text').dispatchEvent(new Event('input'));document.getElementById('send').click()");
  await delay(670);await model.poll();assert.equal(model.messages.length,2);
  assert.ok(await script("!!document.querySelector('#list code') && !!document.querySelector('#list strong')"));
  await shot(panel,'chat');
  await script("$('text').value='line\\n'.repeat(8);$('text').dispatchEvent(new Event('input'));$('bottom').hidden=false");
  assert.ok(await script("$('text').offsetHeight>=120 && $('bottom').getBoundingClientRect().bottom<=$('composer').getBoundingClientRect().top"));
  await script("$('text').value='';$('text').dispatchEvent(new Event('input'));$('bottom').hidden=true");
  // Exercise outbound image attachment preview + combined caption send in the composer.
  const demoPng=nativeImage.createFromPath(asset('icon.png')).toDataURL();
  await script(`setAttachment({dataUrl:${JSON.stringify(demoPng)},name:'demo.png',size:4096})`);
  assert.ok(await script("!$('attachBar').hidden && !$('send').disabled"));
  await script("$('text').value='帮我看看这张图';$('text').dispatchEvent(new Event('input'));$('send').click()");
  await delay(670);await model.poll();
  assert.ok(await script("$('attachBar').hidden && $('text').value===''"));
  assert.ok(model.messages.some(m=>m.role==='me'&&m.image&&m.text==='帮我看看这张图'));
  const time=Date.now();
  model.api.mail.push({id:'sample',chatId:model.chat.chatId,text:'图片',image:true,role:'bot',createdAt:time,updatedAt:time});
  await model.poll();
  // The preview loader observes visible rows. Reveal the new image after resizing the composer.
  await script("goBottom()");
  for(let n=0;n<40;n++){
    if(await script("!!document.querySelector('.media.loaded')"))break;
    await delay(120);
  }
  assert.ok(await script("!!document.querySelector('.media.loaded')"));
  await shot(panel,'photo');
  await script("document.querySelector('.media.loaded').click()");
  for(let i=0;i<40&&!pictures.viewer?.isVisible();i++)await delay(100);
  assert.ok(pictures.viewer?.isVisible());
  await shot(pictures.viewer,'viewer');
  assert.ok(await pictures.viewer.webContents.executeJavaScript("document.getElementById('photo').naturalWidth>0"));
  pictures.close();
  await pet.webContents.executeJavaScript("react();react();react();");
  assert.ok(await pet.webContents.executeJavaScript("!document.getElementById('notice').hidden"));
  await shot(pet,'reaction');
  hide();model.api.answer(model.chat.chatId);await model.poll();await model.poll();
  assert.equal(model.unread,1);await shot(pet,'notice');
  show('chat');assert.equal(model.unread,0);
  show('alerts');
  await delay(180);
  assert.ok(await script("!$('alerts').hidden && $('alertsEnabled').checked"));
  await script("$('alertsMode').value='selected';$('alertsMode').dispatchEvent(new Event('change'))");
  await delay(230);
  assert.ok(await script("$('apply').disabled"));
  await script("document.querySelector('.alert-chat').click();$('alertSearch').value='读书';$('alertSearch').dispatchEvent(new Event('input'))");
  await delay(330);
  assert.equal(await script("document.querySelector('.alert-chat')?.dataset.id"),'oc_books');
  await script("document.querySelector('.alert-chat').click()");
  await shot(panel,'selected-alerts');
  await script("$('apply').click()");
  await delay(230);
  assert.equal(alerts.prefs.mode,'selected');
  assert.equal(alerts.prefs.selected.length,2);
  for(let n=0;n<3;n++){
    model.api.answer('oc_books');
    model.api.mail.at(-1).inThread=true;
  }
  await alerts.poll();
  assert.equal(popup.rows.length,0);
  assert.equal(popup.win.isVisible(),false);
  // A thread reply that directly @mentions the user still surfaces cleanly.
  model.api.answer('oc_books');
  model.api.mail.at(-1).inThread=true;
  model.api.mail.at(-1).atMe=true;
  await alerts.poll();
  assert.equal(popup.rows.length,1);
  assert.equal(popup.rows[0].chatId,'oc_books');
  popup.clear();
  for(const id of ['oc_books','oc_books','oc_lin','oc_local'])model.api.answer(id);
  await alerts.poll();await alerts.poll();
  assert.equal(popup.rows.length,2);
  assert.equal(popup.rows.find(r=>r.chatId==='oc_books').count,2);
  await shot(popup.win,'alert-toast');
  assert.ok(await popup.win.webContents.executeJavaScript("document.querySelectorAll('#rows button.row').length===2"));
  const card=s=>popup.win.webContents.executeJavaScript(s);
  await card("document.getElementById('heading').click()");
  await delay(100);assert.equal(popup.rows.length,2);
  await popup.win.webContents.executeJavaScript("document.querySelector('#rows button.row').click()");
  await delay(160);assert.equal(popup.rows.length,1);
  assert.equal(model.prefs.binding,recipient);
  await popup.win.webContents.executeJavaScript("document.getElementById('settings').click()");
  await delay(180);
  await script("$('alertsMode').value='p2p';$('alertsMode').dispatchEvent(new Event('change'))");
  assert.ok(await script("$('summary').textContent.includes('全部未静音单聊') && $('alertPicker').hidden"));
  await script("$('apply').click()");
  await delay(200);
  assert.equal(alerts.prefs.mode,'p2p');
  model.api.answer('oc_books');model.api.answer('oc_silent');model.api.answer('oc_lin');
  await alerts.poll();push();
  assert.equal(popup.rows.length,1);assert.equal(popup.rows[0].chatId,'oc_lin');
  show('alerts');await delay(180);
  await script("$('alertsMode').value='all';$('alertsMode').dispatchEvent(new Event('change'));$('alertsClick').value='none';$('alertsClick').dispatchEvent(new Event('change'));$('apply').click()");
  await delay(200);
  assert.equal(alerts.prefs.mode,'all');
  assert.equal(alerts.prefs.click,'none');
  // Messages read while chatting in the open panel must not re-alert, even right after closing it.
  model.api.answer('oc_local');await model.poll();await alerts.poll();
  assert.equal(popup.rows.length,0);
  hide();await alerts.poll();
  assert.equal(popup.rows.length,0);
  // Once hidden, even a bound-bot reply missing from Feishu search alerts via
  // direct history polling and deduplicates cleanly if search indexes it later.
  const searchOrig=model.api.notificationSearch.bind(model.api);
  model.api.notificationSearch=async()=>({items:[],has_more:false});
  model.api.answer('oc_local');
  await model.poll();await delay(80);
  assert.equal(popup.rows.length,1);assert.equal(popup.rows[0].chatId,'oc_local');assert.equal(popup.rows[0].count,1);
  model.api.notificationSearch=searchOrig;
  await alerts.poll();
  assert.equal(popup.rows.length,1);assert.equal(popup.rows[0].count,1);
  popup.clear();
  // Alerts from search still respect mute and readonly click mode.
  model.api.answer('oc_silent');model.api.answer('oc_local');
  await alerts.poll();push();
  assert.equal(popup.rows.length,1);assert.equal(popup.rows[0].chatId,'oc_local');
  assert.ok(await popup.win.webContents.executeJavaScript("document.querySelectorAll('#rows button.row').length===0 && document.querySelectorAll('#rows .row.readonly').length===1"));
  await card("document.getElementById('note').click()");
  await delay(100);assert.equal(popup.rows.length,1);
  show('alerts');
  await shot(panel,'all-alerts');
  // Keep an existing popup and mail arriving before the next poll when only click behavior changes.
  const generation=alerts.generation;
  model.api.answer('oc_books');
  await delay(50);
  await script("$('alertsClick').value='direct';$('alertsClick').dispatchEvent(new Event('change'));$('apply').click()");
  await delay(200);
  assert.equal(alerts.generation,generation);
  assert.equal(popup.clickMode,'direct');
  // Applying returned to the bound chat, which auto-dismisses the bound bot row while keeping other chats.
  await alerts.poll();
  assert.deepEqual(popup.rows.map(row=>row.chatId),['oc_books']);
  hide();model.api.answer('oc_local');await alerts.poll();
  assert.deepEqual(popup.rows.map(row=>row.chatId),['oc_local','oc_books']);
  show('alerts');await delay(150);
  await script("$('alertsClick').value='feishu';$('alertsClick').dispatchEvent(new Event('change'));$('recipient').value='oc_stars'");
  await card("document.querySelector('#rows button.row .name').click()");
  await delay(150);
  assert.ok(await script("!$('chat').hidden"));
  show('alerts');await delay(150);
  assert.ok(await script("$('alertsClick').value==='feishu' && $('recipient').value==='oc_stars'"));
  await script("$('back').click()");
  assert.equal(model.prefs.binding,recipient);
  hide();model.api.answer('oc_local');await alerts.poll();
  const oldKey=popup.rows.find(row=>row.chatId===recipient).key;
  show('settings');await delay(150);
  await script("$('recipient').value='oc_stars';$('apply').click()");
  await delay(200);
  assert.equal(model.chat.chatId,'oc_stars');
  assert.equal(popup.rows.find(row=>row.key===oldKey).bound,false);
  hide();
  await popup.action('open',oldKey);
  assert.equal(panel.isVisible(),false);
  // Exercise the native event path on a single alert, including error recovery.
  popup.clear();
  popup.show([{chatId:model.chat.chatId,name:'演示对话',count:1,bound:true}]);
  await delay(300);
  const pb=pet.getBounds(),tb=popup.win.getBounds();
  assert.ok(tb.y+tb.height<=pb.y||tb.y>=pb.y+pb.height||tb.x+tb.width<=pb.x||tb.x>=pb.x+pb.width);
  const open=popup.onOpen;
  popup.onOpen=async()=>{throw Error('simulated unavailable client');};
  await card("document.getElementById('note').click()");
  await delay(160);
  assert.equal(popup.rows.length,1);
  assert.ok(await card("document.getElementById('note').textContent.includes('重试')"));
  popup.onOpen=open;
  await shot(popup.win,'alert-retry');
  popup.win.focus();await delay(120);
  for(const type of ['mouseDown','mouseUp']){
    popup.win.webContents.sendInputEvent({type,button:'left',clickCount:1,x:80,y:24});
  }
  await delay(200);
  assert.equal(popup.rows.length,0);
  assert.equal(panel.isVisible(),true);
  show('alerts');await delay(150);
  await script("$('alertsEnabled').click();$('apply').click()");
  await delay(300);
  assert.equal(alerts.prefs.mode,'off');assert.equal(popup.win.isVisible(),false);
  show('alerts');await delay(180);
  await script("$('alertTry').click()");
  await shot(popup.win,'alert-preview');assert.ok(popup.sample);
  await card("document.getElementById('heading').click()");
  await delay(100);assert.equal(popup.win.isVisible(),true);
  await popup.win.webContents.executeJavaScript("document.getElementById('close').click()");
  await delay(180);assert.equal(popup.win.isVisible(),false);
  powerMonitor.emit('lock-screen');powerMonitor.emit('suspend');powerMonitor.emit('resume');
  assert.ok(locked);assert.ok(!canAlert());assert.ok(!popup.win.isVisible());
  powerMonitor.emit('unlock-screen');assert.ok(!locked);
  console.log('Desktop smoke passed.');app.quit();
}
async function boot(){
  const prefs=read(); placement=prefs.placement;
  if(!prefs.artEdition&&prefs.skins&&prefs.skins.violet!=='custom'){
    prefs.skins.violet='library';
    if(prefs.character==='violet'&&prefs.size===180)prefs.size=224;
  }
  model=new Session(demo?new Demo(()=>model?.prefs?.character||'violet'):new Feishu(),prefs,push,save);
  alerts=new Alerts(model.api,prefs.alerts,notify,Date.now,{
    activeChat:()=>isViewingBoundChat()?model.chat.chatId:null,
    onActiveChat:()=>schedule(120),
  });
  session.defaultSession.setPermissionRequestHandler((wc,permission,callback)=>callback(false));
  Menu.setApplicationMenu(process.platform==='darwin'?Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'}]):null);
  pet=create('pet',petSize());panel=create('panel',panelBox());
  panel.on('focus',()=>{if(isViewingBoundChat()){syncBoundRead();push();}});
  pictures=new Pictures(model,panel,demo);
  popup=new Toast(pet,()=>({palette:model.prefs.character+model.prefs.skins[model.prefs.character],character:model.prefs.character}),
    (id,clickMode)=>{
      if(!canAlert())return;
      const target=alertTarget(id,clickMode,model);
      if(target==='panel')show('alertChat');
      else if(target==='feishu'&&!demo)return openFeishuChat(id);
    },
    ()=>show('alerts'),panel);
  if(!pictures.portrait && model.prefs.skins.violet==='custom')model.prefs.skins.violet=2;
  const icon=nativeImage.createFromPath(asset('tray.png'));
  if(!icon.isEmpty()){
    tray=new Tray(icon.resize({width:18,height:18}));tray.on('click',toggle);tray.on('right-click',menu);
  }
  setPin();place();
  for(const win of [pet,panel])win.webContents.on('console-message',details=>{
    if(smoke && details.level==='error')console.error(details.message);
  });
  await Promise.all([popup.load(),pet.loadFile(path.join(__dirname,'../ui/pet.html')),panel.loadFile(path.join(__dirname,'../ui/index.html'))]);
  initialized=true;pet.showInactive();show('chat');
  screen.on('display-removed',place);screen.on('display-metrics-changed',place);
  // Resume can occur before unlock. Wait for both conditions before revealing any names.
  const blockers=new Set();
  for(const [stop,start] of [['suspend','resume'],['lock-screen','unlock-screen']]){
    powerMonitor.on(stop,()=>{
      blockers.add(stop);locked=true;pictures.close();focus.deferred.clear();clearTimeout(timer);restartAlerts();
    });
    powerMonitor.on(start,()=>{
      blockers.delete(stop);locked=blockers.size>0;
      if(!locked){schedule(400);restartAlerts();}
    });
  }
  if(!demo) {
    try{needsPair=!await configured();}catch{needsPair=false;}
  }
  await model.connect();schedule();scheduleAlerts(2000);
  if(smoke)await check();
}
if(!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(boot).catch(err=>{
  if(smoke)console.error(err);
  else require('electron').dialog.showErrorBox('Violet Desk','窗口初始化失败，请重新启动。');
  app.exit(1);
});

'use strict';
const {app,BrowserWindow,screen,Tray,Menu,ipcMain,shell,powerMonitor,nativeImage,session}=require('electron');
const fs=require('node:fs'), path=require('node:path');
const {Session,preferences}=require('./session.cjs');
const {Feishu}=require('./feishu.cjs');
const {Demo}=require('./demo.cjs');
const {configured,pair}=require('./pair.cjs');
const {Pictures}=require('./pictures.cjs');
const {capturePlacement,restorePlacement,fitBounds}=require('./window-utils.cjs');
const demo=process.argv.includes('--demo'),smoke=demo&&process.argv.includes('--smoke');
const asset=file=>path.join(__dirname,'..','assets',file);
let pet,panel,tray,model,placement,timer,moving,quitting=false,paused=false,locked=false,initialized=false,auth=false;
let needsPair=false;
let pictures;
const config=()=>path.join(app.getPath('userData'),'preferences.json');
if(demo)app.setPath('userData',path.join(app.getPath('userData'),smoke?'check':'preview'));
function read(){
  if(demo)return {};
  try{return JSON.parse(fs.readFileSync(config(),'utf8'))||{};}catch{return {};}
}
function save(prefs){
  if(demo)return;
  const data=JSON.stringify({...preferences(prefs),placement,artEdition:1});
  fs.writeFileSync(config()+'.tmp',data,{mode:0o600});
  fs.renameSync(config()+'.tmp',config());
}
function petSize(){
  const width=model.prefs.size+32;
  return {width,height:Math.round(model.prefs.size*1.125)+90};
}
function place(){
  const bounds=restorePlacement(placement,petSize(),screen.getAllDisplays().map(d=>d.workArea),screen.getPrimaryDisplay().workArea);
  pet.setBounds(bounds);
  align();
}
function align(){
  const b=pet.getBounds(),area=screen.getDisplayMatching(b).workArea,
    width=Math.min(area.width,426),height=Math.min(area.height,638),
    left=b.x-area.x,right=area.x+area.width-b.x-b.width;
  const x=left>=width-10 || left>=right ? b.x-width+12 : b.x+b.width-12;
  const y=b.y+b.height-height+3;
  panel.setBounds(fitBounds({x,y,width,height},area));
}
function setPin(){
  for(const win of [panel,pet])win.setAlwaysOnTop(model.prefs.pinned,'floating');
}
function schedule(delay=model.delay()){
  clearTimeout(timer);
  if(!model.ready || paused || locked || quitting || smoke)return;
  timer=setTimeout(async()=>{await model.poll();schedule();},delay);
}
function current(){return {...model.snapshot(),auth,demo,paused,needsPair,custom:!!pictures?.portrait};}
function push(){
  if(!initialized||quitting)return;
  const data=current();
  pictures?.sync();
  panel.webContents.send('state',data);
  pet.webContents.send('state',{...data,bots:[],messages:[]});
  tray?.setToolTip('Violet Desk · '+(data.unread?data.unread+' 条未读':data.chat?.name||'选择机器人'));
}
function hide(){
  pictures.close();
  panel.hide();model.show(false);schedule();
}
function show(action){
  if(!initialized)return;
  align();panel.show();panel.focus();model.show(true);
  if(action)panel.webContents.send('action',action);
  if(!paused && Date.now()-model.synced>4000)schedule(180);
}
function toggle(){if(panel.isVisible())hide();else show('chat');}
function pause(){paused=!paused;push();schedule(paused?0:200);}
function menu(){
  const options=[
    {label:'打开对话',click:()=>show('chat')},
    {label:'角色与会话',click:()=>show('settings')},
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
    if(panel.isVisible())align();
  }
  if(op==='stop'){
    moving=null;
    const b=pet.getBounds();
    placement=capturePlacement(b,screen.getDisplayMatching(b).workArea);
    try{save(model.prefs);}catch{}
  }
});
ipcMain.handle('desk',async(e,op,...args)=>{
  const main=e.sender===panel.webContents;
  if(op==='viewerClose'&&pictures?.viewer?.webContents===e.sender){pictures.close();return {ok:true};}
  if(op==='portrait'&&(main||e.sender===pet.webContents))return {ok:true,data:pictures.portrait};
  if(!main && (e.sender!==pet.webContents || !['toggle','settings','menu'].includes(op)))return {ok:false,message:'不支持此操作'};
  try{
    let data;
    switch(op){
      case 'snapshot':data=current();break;
      case 'toggle':toggle();break;
      case 'hide':hide();break;
      case 'quit':app.quit();break;
      case 'menu':menu();break;
      case 'settings':show('settings');break;
      case 'later':pause();break;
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
      case 'openChat':
        if(!demo&&model.ready)await shell.openExternal('https://applink.feishu.cn/client/chat/open?openChatId='+encodeURIComponent(model.chat.chatId));
        break;
      case 'send':
        if(demo||!auth) {
          await model.send(args[0],args[1]);schedule(demo?550:1500);
        } else throw Error('授权尚未完成。');
        break;
      case 'apply':
        if(auth)throw Error('请先完成授权。');
        await model.apply(args[0]);setPin();place();schedule();break;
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
      case 'login':
        if(demo||auth||model.sending||model.loading)break;
        auth=true;push();clearTimeout(timer);
        try{
          await require('./login.cjs').login(url=>shell.openExternal(url));
          await model.connect();
        }finally{auth=false;push();schedule();}
        break;
      default:throw Error('不支持此操作');
    }
    return {ok:true,data};
  }catch(e){
    return {ok:false,message:/[\u4e00-\u9fff]/.test(e.message)&&!e.code?e.message:'操作未完成，请检查本地设置。'};
  }
});
app.on('before-quit',()=>{quitting=true;clearTimeout(timer);});
app.on('window-all-closed',()=>app.quit());
app.on('activate',()=>show('chat'));
app.on('second-instance',()=>show('chat'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function check(){
  const assert=require('node:assert/strict');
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
  await script("document.getElementById('settings').click()");
  await shot(panel,'preferences');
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
    await actor("$('notice').hidden=true");
  }
  await script("document.getElementById('text').value='这是一条试用消息。';document.getElementById('text').dispatchEvent(new Event('input'));document.getElementById('send').click()");
  await delay(670);await model.poll();assert.equal(model.messages.length,2);
  await shot(panel,'chat');
  const time=Date.now();
  model.api.mail.push({id:'sample',chatId:model.chat.chatId,text:'图片',image:true,role:'bot',createdAt:time,updatedAt:time});
  await model.poll();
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
  console.log('Desktop smoke passed.');app.quit();
}
async function boot(){
  const prefs=read(); placement=prefs.placement;
  if(!prefs.artEdition&&prefs.skins&&prefs.skins.violet!=='custom'){
    prefs.skins.violet='library';
    if(prefs.character==='violet'&&prefs.size===180)prefs.size=224;
  }
  model=new Session(demo?new Demo():new Feishu(),prefs,push,save);
  session.defaultSession.setPermissionRequestHandler((wc,permission,callback)=>callback(false));
  Menu.setApplicationMenu(process.platform==='darwin'?Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'}]):null);
  pet=create('pet',petSize());panel=create('panel',{width:426,height:638});
  pictures=new Pictures(model,panel,demo);
  if(!pictures.portrait && model.prefs.skins.violet==='custom')model.prefs.skins.violet=2;
  const icon=nativeImage.createFromPath(asset('tray.png'));
  if(!icon.isEmpty()){
    tray=new Tray(icon.resize({width:18,height:18}));tray.on('click',toggle);tray.on('right-click',menu);
  }
  setPin();place();
  for(const win of [pet,panel])win.webContents.on('console-message',details=>{
    if(smoke && details.level==='error')console.error(details.message);
  });
  await Promise.all([pet.loadFile(path.join(__dirname,'../ui/pet.html')),panel.loadFile(path.join(__dirname,'../ui/index.html'))]);
  initialized=true;pet.showInactive();show('chat');
  screen.on('display-removed',place);screen.on('display-metrics-changed',place);
  for(const ev of ['suspend','lock-screen']) powerMonitor.on(ev,()=>{locked=true;pictures.close();clearTimeout(timer);});
  for(const ev of ['resume','unlock-screen'])powerMonitor.on(ev,()=>{locked=false;schedule(400);});
  if(!demo) {
    try{needsPair=!await configured();}catch{needsPair=false;}
  }
  await model.connect();schedule();
  if(smoke)await check();
}
if(!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(boot).catch(err=>{
  if(smoke)console.error(err);
  else require('electron').dialog.showErrorBox('Violet Desk','窗口初始化失败，请重新启动。');
  app.exit(1);
});

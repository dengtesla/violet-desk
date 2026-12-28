'use strict';
const {BrowserWindow,screen}=require('electron');
const path=require('node:path');
const {toastBounds}=require('./window-utils.cjs');
const {validChat}=require('./alerts.cjs');

class Toast {
  constructor(pet,themeInfo,onOpen,onSettings,panel){
    this.panel=panel;
    this.pet=pet;this.themeInfo=themeInfo;this.onOpen=onOpen;this.onSettings=onSettings;
    this.rows=[];this.seq=0;this.clickMode='direct';this.pulse=0;
    // An opaque Windows hit surface avoids clicks passing through the layered overlay.
    this.opaque=process.platform==='win32';
    this.win=new BrowserWindow({show:false,frame:false,transparent:!this.opaque,hasShadow:this.opaque,
      backgroundColor:this.opaque?'#fffdf8':'#00000000',width:316,height:124,acceptFirstMouse:true,skipTaskbar:true,
      resizable:false,maximizable:false,minimizable:false,fullscreenable:false,alwaysOnTop:true,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,
        sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false}});
    this.win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    this.win.webContents.on('will-navigate',e=>e.preventDefault());
    this.win.on('close',e=>{if(!this.quitting){e.preventDefault();this.clear();}});
  }
  load(){return this.win.loadFile(path.join(__dirname,'../ui/toast.html'),{hash:this.opaque?'opaque':''});}
  #style(){
    const info=this.themeInfo();
    return typeof info==='string'?{palette:info,character:info.startsWith('ember')?'ember':'violet'}:info;
  }
  clear(){
    this.rows=[];this.sample=false;this.hold=false;clearTimeout(this.timer);
    if(!this.win.isDestroyed()){
      this.win.hide();
      this.win.webContents.send('action',{...this.#style(),sample:false,clickMode:this.clickMode,kind:'other',pulse:this.pulse,duration:0,rows:[]});
    }
  }
  show(items,sample=false,clickMode='direct'){
    if(this.sample||sample)this.clear();
    this.sample=sample;
    this.clickMode=['direct','feishu','none'].includes(clickMode)?clickMode:'direct';
    this.pulse++;
    for(const {chatId,name,count,bound} of items){
      if(!sample&&!validChat(chatId))continue;
      const existing=this.rows.find(r=>r.chatId===chatId);
      if(existing){
        existing.count+=count;
        existing.bound=Boolean(bound);
      }else{
        this.rows.push({chatId,name,count,bound:Boolean(bound),key:String(++this.seq)});
      }
    }
    this.sortAndRender();
  }
  refreshSettings(clickMode,boundId){
    if(this.sample||!this.rows.length)return;
    this.clickMode=clickMode;
    for(const row of this.rows)row.bound=row.chatId===boundId;
    this.sortAndRender();
  }
  dismissChat(chatId){
    if(this.sample||!validChat(chatId)||!this.rows.length)return;
    const next=this.rows.filter(r=>r.chatId!==chatId);
    if(next.length===this.rows.length)return;
    this.rows=next;
    this.render();
  }
  sortAndRender(){
    // Keep bound bot replies surfaced at the top when mixed with other alerts.
    this.rows.sort((a,b)=>Number(b.bound)-Number(a.bound));
    this.render();
  }
  position(){
    if(!this.rows.length)return;
    const b=this.pet.getBounds(),area=screen.getDisplayMatching(b).workArea;
    const panel=this.panel?.isVisible()?this.panel.getBounds():null;
    this.win.setBounds(toastBounds(b,area,this.rows.length,panel));
  }
  render(){
    if(!this.rows.length)return this.clear();
    this.position();
    const duration=this.sample?6000:9000;
    const visible=this.rows.slice(0,3);
    const hasBound=visible.some(r=>r.bound), hasOther=visible.some(r=>!r.bound);
    const kind=hasBound&&hasOther?'mixed':hasBound?'bound':'other';
    // The window receives only labels, bound flags and one-use keys, never links or chat IDs.
    const rows=visible.map(({name,count,key,bound})=>({name,count,key,bound}));
    this.win.webContents.send('action',{
      ...this.#style(),
      sample:this.sample,
      clickMode:this.clickMode,
      kind,
      pulse:this.pulse,
      duration,
      rows,
    });
    if(!this.win.isVisible()){
      this.win.setAlwaysOnTop(true,'pop-up-menu');
      this.win.showInactive();
    }
    this.timeout();
  }
  timeout(){
    clearTimeout(this.timer);
    if(!this.hold&&this.rows.length&&!this.rows.some(r=>r.opening))this.timer=setTimeout(()=>{
      this.rows.splice(0,3);this.render();
    },this.sample?6000:9000);
  }
  async action(kind,key){
    if(kind==='dismiss')this.clear();
    if(kind==='settings'){this.clear();this.onSettings();}
    if(kind==='hold'||kind==='release'){this.hold=kind==='hold';this.timeout();}
    if(kind==='open'&&!this.sample&&this.clickMode!=='none'){
      const item=this.rows.slice(0,3).find(r=>r.key===key);
      if(!item||item.opening||!validChat(item.chatId))return;
      const count=item.count;
      item.opening=true;
      clearTimeout(this.timer);
      try{
        await this.onOpen(item.chatId,this.clickMode);
      }finally{
        item.opening=false;
        if(this.rows.includes(item))this.timeout();
      }
      if(!this.rows.includes(item))return;
      item.count-=count;
      if(!item.count)this.rows=this.rows.filter(row=>row!==item);
      this.hold=false;this.render();
    }
  }
  quit(){this.quitting=true;clearTimeout(this.timer);}
}
module.exports={Toast};

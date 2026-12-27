'use strict';
const {BrowserWindow,screen}=require('electron');
const path=require('node:path');
const {fitBounds}=require('./window-utils.cjs');
const {validChat}=require('./alerts.cjs');

class Toast {
  constructor(pet,themeInfo,onOpen,onSettings){
    this.pet=pet;this.themeInfo=themeInfo;this.onOpen=onOpen;this.onSettings=onSettings;
    this.rows=[];this.seq=0;this.clickMode='direct';this.pulse=0;
    this.win=new BrowserWindow({show:false,frame:false,transparent:true,hasShadow:false,
      backgroundColor:'#00000000',width:316,height:124,focusable:false,skipTaskbar:true,
      resizable:false,maximizable:false,minimizable:false,fullscreenable:false,alwaysOnTop:true,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,
        sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false}});
    this.win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    this.win.webContents.on('will-navigate',e=>e.preventDefault());
    this.win.on('close',e=>{if(!this.quitting){e.preventDefault();this.clear();}});
  }
  load(){return this.win.loadFile(path.join(__dirname,'../ui/toast.html'));}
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
  sortAndRender(){
    // Keep bound bot replies surfaced at the top when mixed with other alerts.
    this.rows.sort((a,b)=>Number(b.bound)-Number(a.bound));
    this.render();
  }
  position(){
    if(!this.rows.length)return;
    const b=this.pet.getBounds(),area=screen.getDisplayMatching(b).workArea;
    const width=316,height=84+44*Math.min(3,this.rows.length);
    const x=b.x+(b.width-width)/2,y=b.y+58-height;
    const bounds=y>=area.y?{x,y,width,height}:
      {x:b.x+b.width+width<=area.x+area.width?b.x+b.width-10:b.x-width+10,y:b.y,width,height};
    this.win.setBounds(fitBounds(bounds,area));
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
    if(!this.win.isVisible())this.win.showInactive();
    this.timeout();
  }
  timeout(){
    clearTimeout(this.timer);
    if(!this.hold&&this.rows.length)this.timer=setTimeout(()=>{
      this.rows.splice(0,3);this.render();
    },this.sample?6000:9000);
  }
  async action(kind,key){
    if(kind==='dismiss')this.clear();
    if(kind==='settings'){this.clear();this.onSettings();}
    if(kind==='hold'||kind==='release'){this.hold=kind==='hold';this.timeout();}
    if(kind==='open'&&!this.sample&&this.clickMode!=='none'){
      const item=this.rows.slice(0,3).find(r=>r.key===key);
      if(!item||!validChat(item.chatId))return;
      this.rows=this.rows.filter(row=>row!==item);
      this.hold=false;this.render();
      await this.onOpen(item.chatId,this.clickMode);
    }
  }
  quit(){this.quitting=true;clearTimeout(this.timer);}
}
module.exports={Toast};

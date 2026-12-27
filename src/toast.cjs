'use strict';
const {BrowserWindow,screen}=require('electron');
const path=require('node:path');
const {fitBounds}=require('./window-utils.cjs');
const {validChat}=require('./alerts.cjs');

class Toast {
  constructor(pet,palette,onOpen,onSettings){
    this.pet=pet;this.palette=palette;this.onOpen=onOpen;this.onSettings=onSettings;
    this.rows=[];this.seq=0;
    this.win=new BrowserWindow({show:false,frame:false,transparent:true,hasShadow:false,
      backgroundColor:'#00000000',width:302,height:100,focusable:false,skipTaskbar:true,
      resizable:false,maximizable:false,minimizable:false,fullscreenable:false,alwaysOnTop:true,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,
        sandbox:true,nodeIntegration:false,devTools:false,spellcheck:false}});
    this.win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    this.win.webContents.on('will-navigate',e=>e.preventDefault());
    this.win.on('close',e=>{if(!this.quitting){e.preventDefault();this.clear();}});
  }
  load(){return this.win.loadFile(path.join(__dirname,'../ui/toast.html'));}
  clear(){
    this.rows=[];this.sample=false;this.hold=false;clearTimeout(this.timer);
    if(!this.win.isDestroyed()){
      this.win.hide();
      this.win.webContents.send('action',{palette:this.palette(),sample:false,rows:[]});
    }
  }
  show(items,sample=false){
    if(this.sample||sample)this.clear();
    this.sample=sample;
    for(const {chatId,name,count} of items){
      if(!sample&&!validChat(chatId))continue;
      const existing=this.rows.find(r=>r.chatId===chatId);
      if(existing)existing.count+=count;
      else this.rows.push({chatId,name,count,key:String(++this.seq)});
    }
    this.render();
  }
  position(){
    if(!this.rows.length)return;
    const b=this.pet.getBounds(),area=screen.getDisplayMatching(b).workArea;
    const width=302,height=56+44*Math.min(3,this.rows.length);
    const x=b.x+(b.width-width)/2,y=b.y+57-height;
    const bounds=y>=area.y?{x,y,width,height}:
      {x:b.x+b.width+width<=area.x+area.width?b.x+b.width-10:b.x-width+10,y:b.y,width,height};
    this.win.setBounds(fitBounds(bounds,area));
  }
  render(){
    if(!this.rows.length)return this.clear();
    this.position();
    // The window receives only labels and one-use keys, never links or chat IDs.
    const rows=this.rows.slice(0,3).map(({name,count,key})=>({name,count,key}));
    this.win.webContents.send('action',{palette:this.palette(),sample:this.sample,rows});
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
    if(kind==='open'&&!this.sample){
      const item=this.rows.slice(0,3).find(r=>r.key===key);
      if(!item||!validChat(item.chatId))return;
      this.rows=this.rows.filter(row=>row!==item);
      this.hold=false;this.render();
      await this.onOpen(item.chatId);
    }
  }
  quit(){this.quitting=true;clearTimeout(this.timer);}
}
module.exports={Toast};

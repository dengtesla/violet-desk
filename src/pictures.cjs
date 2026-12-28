'use strict';
const {BrowserWindow,app,dialog,nativeImage,screen}=require('electron');
const path=require('node:path'),fs=require('node:fs');
const {fitBounds}=require('./window-utils.cjs');
const {imageType}=require('./feishu.cjs');

class Pictures {
  constructor(model,panel,demo){
    this.model=model;this.panel=panel;this.demo=demo;
    this.file=path.join(app.getPath('userData'),'local-portrait.png');
    this.portrait=null;this.cache=new Map();this.pending=new Map();this.sent=new Map();
    this.viewer=null;this.openKey=null;
    if(!demo && fs.existsSync(this.file)){
      const image=nativeImage.createFromPath(this.file);
      if(!image.isEmpty())this.portrait=image.toDataURL();
    }
  }
  async choose(){
    const result=await dialog.showOpenDialog(this.panel,{
      title:'选择仅在本机使用的静态立绘',properties:['openFile'],
      filters:[{name:'静态图片',extensions:['png','jpg','jpeg','webp']}]
    });
    if(result.canceled)return null;
    const source=result.filePaths[0];
    if(!source||!/\.(png|jpg|jpeg|webp)$/i.test(source)||fs.statSync(source).size>16*1024*1024)
      throw Error('请使用 16 MB 以内的 PNG、JPEG 或 WebP。');
    const original=nativeImage.createFromBuffer(await fs.promises.readFile(source));
    if(original.isEmpty())throw Error('图片无法解码，请使用静态 PNG 或 JPEG。');
    const {width,height}=original.getSize();
    const ratio=Math.min(1,1200/Math.max(width,height));
    const picture=ratio<1?original.resize({width:Math.max(1,Math.round(width*ratio))}):original;
    const bytes=picture.toPNG();
    await fs.promises.writeFile(this.file,bytes,{mode:0o600});
    this.portrait=nativeImage.createFromBuffer(bytes).toDataURL();
    return this.portrait;
  }
  async chooseAttachment(){
    const result=await dialog.showOpenDialog(this.panel,{
      title:'选择要发送的图片',properties:['openFile'],
      filters:[{name:'图片',extensions:['png','jpg','jpeg','webp','gif']}]
    });
    if(result.canceled)return null;
    const source=result.filePaths[0];
    if(!source)return null;
    const stat=await fs.promises.stat(source);
    if(!stat.isFile()||stat.size<1||stat.size>8*1024*1024)throw Error('请选择 8 MB 以内的 PNG、JPEG、WebP 或 GIF 图片。');
    const bytes=await fs.promises.readFile(source);
    const type=imageType(bytes);
    if(!type)throw Error('图片格式不支持或尺寸过大，请使用 PNG、JPEG、WebP 或 GIF。');
    return {
      dataUrl:'data:image/'+type+';base64,'+bytes.toString('base64'),
      name:path.basename(source).slice(0,80),
      size:bytes.length,
    };
  }
  remember(chat,id,dataUrl){
    if(!chat||!id||typeof dataUrl!=='string')return;
    const tag=chat+'\0'+id;
    this.sent.delete(tag);
    this.sent.set(tag,dataUrl);
    while(this.sent.size>6)this.sent.delete(this.sent.keys().next().value);
  }
  key(chat,id){
    const s=this.model;
    if(!s.ready||s.chat?.chatId!==chat)return null;
    const row=s.known.get(id);
    if(!row?.image||row.deleted||(!s.showOld&&s.baseline.has(id)))return null;
    return JSON.stringify([s.generation,chat,id,row.updatedAt]);
  }
  sync(){
    for(const k of this.cache.keys()){
      const [,chat,id]=JSON.parse(k);
      if(this.key(chat,id)!==k)this.cache.delete(k);
    }
    for(const tag of this.sent.keys()){
      const [chat,id]=tag.split('\0');
      if(!this.key(chat,id))this.sent.delete(tag);
    }
    if(this.openKey){
      const [,chat,id]=JSON.parse(this.openKey);
      if(this.key(chat,id)!==this.openKey)this.close();
    }
  }
  async read(chat,id){
    const k=this.key(chat,id);
    if(!k)throw Error('这张图片已不可用。');
    if(this.cache.has(k))return this.cache.get(k);
    const local=this.sent.get(chat+'\0'+id);
    if(local){
      this.cache.set(k,local);
      return local;
    }
    if(!this.pending.has(k)){
      const job=(async()=>{
        const demoPic=this.demo?await this.model.api.image?.(chat,id):null;
        const data=this.demo?(demoPic||nativeImage.createFromPath(path.join(__dirname,'../assets/icon.png')).toDataURL()):
          await this.model.api.image(chat,id);
        if(this.key(chat,id)!==k)throw Error('已切换会话或图片已撤回。');
        this.cache.set(k,data);
        while(this.cache.size>6 || [...this.cache.values()].reduce((n,v)=>n+v.length,0)>26*1024*1024)
          this.cache.delete(this.cache.keys().next().value);
        return data;
      })().finally(()=>this.pending.delete(k));
      this.pending.set(k,job);
    }
    return this.pending.get(k);
  }
  close(){
    this.openKey=null;
    if(this.viewer&&!this.viewer.isDestroyed())this.viewer.destroy();
    this.viewer=null;
  }
  async show(chat,id){
    const k=this.key(chat,id),data=await this.read(chat,id);
    if(!k||this.key(chat,id)!==k)return;
    return this.display(data,k,()=>this.key(chat,id)===k);
  }
  async original(skin){
    let source;
    if(['library','armchair'].includes(skin))source=path.join(__dirname,'../assets/originals',skin+'-full.png');
    else if(['kaiji-plaid','kaiji-jacket'].includes(skin))source=path.join(__dirname,'../assets/characters',skin+'.png');
    else throw Error('当前皮肤没有可查看的立绘。');
    const bitmap=nativeImage.createFromPath(source);
    if(bitmap.isEmpty())throw Error('找不到立绘原图。');
    return this.display(bitmap.toDataURL(),null,()=>true);
  }
  async display(data,k,valid){
    this.close();this.openKey=k;
    const area=screen.getDisplayMatching(this.panel.getBounds()).workArea;
    const width=Math.min(960,Math.floor(area.width*.84)),height=Math.min(800,Math.floor(area.height*.86));
    const bounds=fitBounds({x:area.x+(area.width-width)/2,y:area.y+(area.height-height)/2,width,height},area);
    const w=this.viewer=new BrowserWindow({...bounds,show:false,title:'图片预览 · Violet Desk',
      parent:this.panel,backgroundColor:'#17181d',autoHideMenuBar:true,alwaysOnTop:this.model.prefs.pinned,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
        devTools:!app.isPackaged,partition:'violet-preview'}});
    w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    w.webContents.on('will-navigate',e=>e.preventDefault());
    w.on('closed',()=>{if(this.viewer===w){this.viewer=null;this.openKey=null;}});
    await w.loadFile(path.join(__dirname,'../ui/viewer.html'));
    if(!w.isDestroyed()&&valid()){w.webContents.send('action',data);w.show();}
  }
}
module.exports={Pictures};

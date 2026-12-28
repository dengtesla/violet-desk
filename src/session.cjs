'use strict';
const {randomUUID,createHash} = require('node:crypto');
const DEFAULT_BOT = '\u4f0a\u85e4\u5f00\u53f8';
const defaults = {
  character:'violet',
  skins:{violet:'library',ember:0},
  size:224,
  panelSize:'standard',
  panelOpacity:100,
  interval:45,
  pinned:true,
  peekEdge:true,
  petTray:true,
  chatResonance:true,
  soundFx:true,
  binding:'',
};
function preferences(input={}) {
  return {
    character:input.character === 'ember' ? 'ember' : 'violet',
    skins:{violet:[0,1,2,'custom','library','armchair'].includes(input.skins?.violet)?input.skins.violet:defaults.skins.violet, ember:input.skins?.ember===1 ? 1:0},
    size:[144,180,224,280].includes(input.size) ? input.size:defaults.size,
    panelSize:['compact','standard','large'].includes(input.panelSize) ? input.panelSize:defaults.panelSize,
    panelOpacity:Number.isInteger(input.panelOpacity) && input.panelOpacity>=55 && input.panelOpacity<=100 ? input.panelOpacity:defaults.panelOpacity,
    interval:[15,30,45,60,120].includes(input.interval) ? input.interval:defaults.interval,
    pinned:input.pinned!==false,
    peekEdge:input.peekEdge!==false,
    petTray:input.petTray!==false,
    chatResonance:input.chatResonance!==false,
    soundFx:input.soundFx!==false,
    binding:typeof input.binding==='string' && /^oc_[\w-]+$/.test(input.binding) ? input.binding:'',
  };
}

// All messages live in memory. A single owner serializes writes and polling.
// Version changes invalidate in-flight requests when switching accounts/chats.
class Session {
  constructor(api,prefs,update,save) {
    this.api=api; this.prefs=preferences(prefs); this.update=update; this.save=save;
    this.bots=[]; this.generation=0; this.unread=0; this.visible=false; this.uncertain=new Map();
    this.reset();
  }
  reset(){
    this.generation++;
    this.messages=[]; this.chat=null; this.ready=false; this.busy=false;
    this.sending=false; this.error=''; this.unread=0; this.synced=0;
    this.loading=false; this.start=0; this.showOld=false; this.failures=0;
    this.fast=0; this.waiting=false; this.known=new Map(); this.arrivedMessages=[];
  }
  snapshot(){
    const out=this.showOld ? this.messages : this.messages.filter(m=>!this.baseline?.has(m.id));
    return {prefs:this.prefs, bots:this.bots, chat:this.chat, error:this.error,
      ready:this.ready, loading:this.loading, sending:this.sending,
      waiting:this.waiting, unread:this.unread, synced:this.synced,
      canShowHistory:!this.showOld && this.messages.length>out.length,
      messages:out.map(({id,role,text,deleted,createdAt,image,updatedAt})=>({id,role,text,deleted,createdAt,image:!!image&&!deleted,updatedAt}))};
  }
  notify(){this.update(this.snapshot());}
  show(visible){this.visible=visible; if(visible){this.unread=0;this.arrivedMessages=[];} this.notify();}
  takeArrived(){const list=this.arrivedMessages; this.arrivedMessages=[]; return list;}
  reveal(){this.showOld=true; this.notify();}
  async connect(){
    if (this.sending || this.loading) return;
    this.reset(); this.loading=true; this.bots=[]; this.notify();
    const v=this.generation;
    try{
      const bots=await this.api.bots();
      if(v!==this.generation)return;
      this.bots=bots;
      const choices=bots.filter(x=>this.prefs.binding ? x.chatId===this.prefs.binding : x.name===DEFAULT_BOT);
      if(choices.length!==1) {
        this.loading=false;
        this.error=this.prefs.binding?'原来的机器人单聊不可用，请重新选择。':'请选择一个已聊过的飞书机器人。';
        this.notify();return;
      }
      await this.bind(choices[0]);
    } catch(e){ if(v===this.generation){this.error=e.message;this.loading=false;this.notify();} }
  }
  async bind(bot){
    this.reset(); this.loading=true; this.chat=bot; this.notify();
    const v=this.generation;
    try{
      const {messages}=await this.api.history(bot.chatId,{size:50});
      if(v!==this.generation)return;
      this.baseline=new Set(messages.map(m=>m.id));
      this.merge(messages,false);
      this.prefs.binding=bot.chatId;
      this.save(this.prefs);
      this.synced=Date.now(); this.ready=true;
    } catch(e){ if(v===this.generation)this.error=e.message; }
    finally { if(v===this.generation){this.loading=false;this.notify();} }
  }
  async apply(value){
    if(this.loading || this.sending)throw Error('请等待当前操作完成。');
    const next=preferences(value);
    const target=this.bots.find(b=>b.chatId===next.binding);
    if(next.binding!==this.prefs.binding && !target)throw Error('请选择已验证的机器人单聊。');
    const changed=target && (target.chatId!==this.chat?.chatId || !this.ready);
    if(changed) {
      await this.bind(target);
      if(!this.ready)throw Error(this.error || '连接失败，请重试。');
    }
    this.prefs=next;this.save(this.prefs);this.notify();
  }
  merge(batch,live){
    let arrived=0;
    const fresh=[];
    const latest=this.messages.findLast(m=>!m.pending)?.createdAt||0;
    for(const m of [...batch].reverse()){
      if(m.chatId!==this.chat.chatId)throw Error('会话不一致，已停止同步。');
      const prior=this.known.get(m.id);
      if(prior && m.updatedAt<prior.updatedAt && !prior.pending) continue;
      if(!prior && live && m.role==='bot' && !m.deleted && m.createdAt>=latest-3000){
        arrived++;
        fresh.push(m);
      }
      this.known.set(m.id,m);
    }
    this.messages=Array.from(this.known.values()).sort((a,b)=>a.createdAt-b.createdAt).slice(-200);
    this.known=new Map(this.messages.map(m=>[m.id,m]));
    if(arrived){
      if(!this.visible)this.unread+=arrived;
      this.arrivedMessages.push(...fresh);
      this.waiting=false; this.fast=Date.now()+15000;
    }
  }
  async poll(){
    if(!this.ready||this.busy||this.sending)return;
    this.busy=true; const v=this.generation;
    const batch=[];let token;
    try{
      for(let p=0;p<12;p++){
        const page=await this.api.history(this.chat.chatId,{size:25,token});
        if(v!==this.generation)return;
        batch.push(...page.messages);
        if(!page.hasMore || page.messages.some(m=>this.known.has(m.id)&&!this.known.get(m.id).pending))break;
        if(p===11 || !page.token)throw Error('积压的消息过多，请在飞书核对并重新连接。');
        token=page.token;
      }
      this.merge(batch,true);this.synced=Date.now();this.failures=0;this.error='';
      if(this.waiting && Date.now()>this.fast)this.waiting=false;
    }catch(e){
      if(v!==this.generation)return;
      this.failures++;this.error=e.message;
    }finally{if(v===this.generation){this.busy=false;this.notify();}}
  }
  delay(){
    if(this.failures)return Math.min(120000,10000*2**Math.min(this.failures-1,4));
    if(this.fast>Date.now())return 3500;
    return 1000*(this.visible?Math.min(this.prefs.interval,15):this.prefs.interval);
  }
  async send(chatId,text){
    if(!this.ready||chatId!==this.chat?.chatId)throw Error('会话已变更，请确认收件人。');
    if(this.sending)throw Error('请等待上一条发送完成。');
    if(typeof text!=='string'||!text.trim()||text.length>4000)throw Error('请输入 1 至 4000 个字符。');
    const key=JSON.stringify([chatId,text]);
    for(const [entry,time] of this.uncertain)if(Date.now()-time>=30000)this.uncertain.delete(entry);
    if(this.uncertain.has(key))
      throw Error('上一条发送状态未知，请在飞书核对，30 秒内不重复发送。');
    this.sending=true;this.notify();
    const createdAt=Date.now();
    try{
      const sent=await this.api.send(chatId,text,randomUUID());
      if(!this.known.has(sent.id))this.merge([{...sent,text,createdAt,updatedAt:0,pending:true,role:'me',deleted:false}],false);
      this.waiting=true;this.fast=Date.now()+90000;
    }catch(e){this.uncertain.set(key,Date.now());throw e;}
    finally{this.sending=false;this.notify();}
  }
  async sendImage(chatId,dataUrl,text=''){
    if(!this.ready||chatId!==this.chat?.chatId)throw Error('会话已变更，请确认收件人。');
    if(this.sending)throw Error('请等待上一条发送完成。');
    if(typeof dataUrl!=='string'||!dataUrl.startsWith('data:image/'))throw Error('请选择有效的图片。');
    if(typeof text!=='string'||text.length>4000)throw Error('附带文字不能超过 4000 个字符。');
    const caption=text.trim();
    const digest=createHash('sha256').update(chatId).update('\0').update(caption).update('\0').update(dataUrl).digest('hex');
    const key='img:'+digest;
    for(const [entry,time] of this.uncertain)if(Date.now()-time>=30000)this.uncertain.delete(entry);
    if(this.uncertain.has(key))
      throw Error('上一张图片发送状态未知，请在飞书核对，30 秒内不重复发送。');
    this.sending=true;this.notify();
    const createdAt=Date.now();
    try{
      const sent=await this.api.sendImage(chatId,dataUrl,caption,randomUUID());
      if(!this.known.has(sent.id)){
        this.merge([{...sent,text:caption||'图片',image:true,createdAt,updatedAt:0,pending:true,role:'me',deleted:false}],false);
      }
      this.waiting=true;this.fast=Date.now()+90000;
      return sent;
    }catch(e){this.uncertain.set(key,Date.now());throw e;}
    finally{this.sending=false;this.notify();}
  }
}
module.exports={Session,preferences,defaults,DEFAULT_BOT};

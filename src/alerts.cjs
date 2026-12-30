'use strict';

const validChat=id=>typeof id==='string'&&/^oc_[\w-]{1,256}$/.test(id);
const formatTime=ms=>new Date(ms).toISOString().slice(0,19)+'Z';
const overlap=120000, retryWindow=600000;
const scopeNames={bound:'当前机器人',all:'全部未静音会话',p2p:'全部未静音单聊',selected:'指定会话',off:'提醒已关闭'};
const clickModes={direct:true,feishu:true,none:true};

function alertSettings(input,strict=false){
  const mode=input?.mode;
  if(!Object.hasOwn(scopeNames,mode)||typeof mode!=='string'){
    if(strict)throw Error('请选择提醒范围。');
    return {mode:input===undefined?'bound':'off',selected:[],click:'direct'};
  }
  const click=input.click===undefined?'direct':
    (typeof input.click==='string'&&Object.hasOwn(clickModes,input.click))?input.click:null;
  if(!click){
    if(strict)throw Error('请选择点击提醒时的动作。');
  }
  const safeClick=click||'direct';
  const selected=Array.isArray(input.selected)?[...new Set(input.selected.filter(validChat))]:[];
  if(mode==='selected'&&!selected.length){
    if(strict)throw Error('请至少选择一个提醒会话。');
    return {mode:'off',selected:[],click:safeClick};
  }
  return {mode,selected,click:safeClick};
}
// Changing how an alert opens must not discard messages between search polls.
function sameAlertScope(before,after){
  if(before.mode!==after.mode)return false;
  if(before.mode!=='selected')return true;
  const ids=new Set(before.selected);
  return ids.size===after.selected.length&&after.selected.every(id=>ids.has(id));
}
function alertTarget(id,click,session){
  if(!validChat(id)||click==='none')return null;
  if(click==='direct'&&session.ready&&id===session.chat?.chatId)return 'panel';
  return 'feishu';
}
function batches(array,n){
  const groups=[];
  for(let i=0;i<array.length;i+=n)groups.push(array.slice(i,i+n));
  return groups;
}
function label(name){
  return typeof name==='string'?name.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,96):'';
}

// Only message metadata crosses this boundary. Never retain display_info, text or sender names.
function summary(row,self,floor,end,selected,directOnly=false){
  const m=row?.meta_data;
  if(!m||m.deleted||m.is_deleted||row.deleted||['SYSTEM','RECALLED','DELETED'].includes(m.type))return;
  const id=m.message_id, chatId=m.chat_id, time=Date.parse(m.create_time);
  if(!m.from_id||m.from_id===self||!validChat(chatId)||typeof id!=='string'||!/^om_[\w-]+$/.test(id))return;
  if(selected&&!selected.has(chatId))return;
  if(directOnly&&m.is_p2p_chat!==true)return;
  if(!Number.isFinite(time)||time<=floor||time>end)return;
  return {id,chatId,time,direct:m.is_p2p_chat===true};
}

// Check only new, unmuted group hits. Keep failures retryable within the
// existing search overlap without blocking private messages or other groups.
// Topic/thread replies stay silent in both ordinary and topic groups unless
// they directly @mention the user (Feishu has no API for followed topics).
async function groupVisibility(api,records,current,range){
  const visible=new Set(),retry=new Set(),replies=[];
  for(const batch of batches(records,50)){
    if(!current())break;
    let meta;
    try{
      meta=await api.notificationGroupMeta(batch.map(r=>r.id));
    }catch{
      for(const item of batch)retry.add(item.id);
      continue;
    }
    for(const item of batch){
      if(!current())break;
      const matches=meta.filter(m=>m.id===item.id);
      // The search index can see a new message before a batch read returns it.
      if(!matches.length){retry.add(item.id);continue;}
      if(matches.length!==1||matches[0].chatId!==item.chatId||matches[0].skip)continue;
      if(!matches[0].reply){visible.add(item.id);continue;}
      replies.push(item);
    }
  }
  if(replies.length&&current()){
    const replyById=new Map(replies.map(r=>[r.id,r.chatId]));
    const replyChats=[...new Set(replies.map(r=>r.chatId))];
    for(const chatIds of batches(replyChats,10)){
      if(!current())break;
      const batchReplies=replies.filter(r=>chatIds.includes(r.chatId));
      let token;
      const pages=new Set();
      try{
        do{
          const page=await api.notificationSearch({start:range.start,end:range.end,chatIds,isAtMe:true,token});
          if(!current())break;
          if(!Array.isArray(page.items))throw Error('invalid page');
          for(const row of page.items){
            const id=row?.meta_data?.message_id;
            const cid=row?.meta_data?.chat_id;
            if(replyById.get(id)===cid)visible.add(id);
          }
          if(!page.has_more)break;
          token=page.page_token;
          if(!token||typeof token!=='string'||pages.has(token)||pages.size>=39)throw Error('pagination');
          pages.add(token);
        }while(token);
      }catch{
        for(const item of batchReplies)if(!visible.has(item.id))retry.add(item.id);
      }
    }
  }
  return {visible,retry};
}

class Alerts {
  constructor(api,config,emit,clock=Date.now,hooks={}){
    this.api=api;this.emit=emit;this.clock=clock;this.generation=0;
    this.activeChat=typeof hooks?.activeChat==='function'?hooks.activeChat:null;
    this.onActiveChat=typeof hooks?.onActiveChat==='function'?hooks.onActiveChat:null;
    this.configure(config);
  }
  configure(value){
    this.prefs=alertSettings(value);
    this.reset();
  }
  reset(){
    this.generation++;
    this.floor=this.cursor=this.clock();
    this.seen=new Map();this.synced=0;this.failures=0;this.error='';this.busy=false;
    this.identity=null;
  }
  // Remember messages already displayed in the open chat window so a later
  // search poll never pops up a redundant alert after closing the panel.
  markSeen(entries){
    const now=this.clock();
    for(const entry of entries||[]){
      const id=typeof entry==='string'?entry:entry?.id;
      const time=typeof entry==='string'?now:Number(entry?.createdAt||entry?.time||now);
      if(typeof id==='string'&&/^om_[\w-]+$/.test(id)){
        const prev=this.seen.get(id)||0;
        this.seen.set(id,Math.max(prev,Number.isFinite(time)?time:now,now));
      }
    }
  }
  get searches(){return ['all','p2p','selected'].includes(this.prefs.mode);}
  get delay(){return this.failures?Math.min(180000,15000*2**this.failures):15000;}
  state(paused){
    const {mode,selected,click}=this.prefs;
    const status=mode==='off'?scopeNames.off:paused?'已暂停提醒':this.error?'检查失败，将自动重试':
      this.searches?(this.synced?'每 15 秒检查一次':'正在准备提醒'):'跟随当前对话同步';
    return {mode,selected,click,status,synced:this.synced,error:this.error};
  }
  includesBound(chatId){
    if(!validChat(chatId))return false;
    const {mode,selected}=this.prefs;
    return mode==='bound'||mode==='all'||mode==='p2p'||(mode==='selected'&&selected.includes(chatId));
  }
  // Direct history-driven alerts for the bound bot work across every scope that
  // includes it, bypassing Feishu message-search indexing lag or misses while
  // deduplicating cleanly against Alerts.poll() via seen message IDs.
  async bound(chat,count,messages=[]){
    if(!this.includesBound(chat?.chatId)||count<1)return false;
    if(this.activeChat?.()===chat.chatId)return false;
    const list=Array.isArray(messages)?messages:[];
    const tracked=list.filter(m=>typeof m?.id==='string'&&/^om_[\w-]+$/.test(m.id));
    const unseen=tracked.filter(m=>!this.seen.has(m.id));
    if(tracked.length&&!unseen.length)return false;
    const gen=this.generation;
    const boundOnly=this.prefs.mode==='bound';
    try{
      const allowed=await this.api.unmuted([chat.chatId],true);
      if(gen!==this.generation)return false;
      if(boundOnly){this.error='';this.synced=this.clock();}
      if(!allowed.has(chat.chatId))return false;
      if(this.activeChat?.()===chat.chatId)return false;
      let emitCount=tracked.length?unseen.length:count;
      if(unseen.length){
        let alreadyRead=new Set();
        if(typeof this.api.notificationRead==='function'){
          try{
            const ids=await this.api.notificationRead(unseen.map(m=>m.id));
            if(ids instanceof Set)alreadyRead=ids;
          }catch{}
          if(gen!==this.generation||this.activeChat?.()===chat.chatId)return false;
        }
        const pending=unseen.filter(m=>!this.seen.has(m.id)&&!alreadyRead.has(m.id));
        this.markSeen(unseen);
        if(!pending.length)return false;
        emitCount=pending.length;
      }
      this.emit([{chatId:chat.chatId,name:label(chat.name)||'飞书机器人',count:emitCount}]);
      return true;
    }catch{
      if(gen===this.generation&&boundOnly)this.error='无法确认会话免打扰状态，本次未提醒。';
      return false;
    }
  }
  async poll(){
    if(this.busy||!this.searches)return;
    const gen=this.generation, current=()=>this.generation===gen;
    this.busy=true;
    const end=this.clock();
    try{
      const self=await this.api.notificationUser();
      if(!current())return;
      if(!self)throw Error('unknown user');
      if(this.identity&&this.identity!==self){this.reset();return;}
      this.identity=self;
      const from=Math.max(this.floor,this.cursor-overlap,end-retryWindow);
      const directOnly=this.prefs.mode==='p2p';
      const selected=this.prefs.mode==='selected'?new Set(this.prefs.selected):null;
      const scopes=selected?batches([...selected],10):[undefined];
      const fresh=new Map();
      for(const chatIds of scopes){
        let token;
        const pages=new Set();
        do{
          const query={start:formatTime(from),end:formatTime(end),chatIds,token,...(directOnly?{chatType:'p2p'}:{})};
          const page=await this.api.notificationSearch(query);
          if(!current())return;
          if(!Array.isArray(page.items))throw Error('invalid page');
          for(const item of page.items){
            const record=summary(item,self,Math.max(this.floor,from-1000),end,selected,directOnly);
            if(record&&!this.seen.has(record.id))fresh.set(record.id,record);
          }
          if(!page.has_more)break;
          token=page.page_token;
          if(!token||typeof token!=='string'||pages.has(token)||pages.size>=39)throw Error('pagination');
          pages.add(token);
        }while(token);
      }
      const active=this.activeChat?.()||null;
      const freshItems=[...fresh.values()];
      const deferredActive=new Set();
      for(const item of freshItems)if(active&&item.chatId===active)deferredActive.add(item.id);
      const pendingItems=deferredActive.size?freshItems.filter(item=>!deferredActive.has(item.id)):freshItems;
      const chatIds=[...new Set(pendingItems.map(item=>item.chatId))];
      const allowed=chatIds.length?await this.api.unmuted(chatIds,true):new Set();
      if(!current())return;
      const candidates=pendingItems.filter(item=>allowed.has(item.chatId));
      const {visible,retry}=await groupVisibility(
        this.api,
        candidates.filter(item=>!item.direct),
        current,
        {start:formatTime(from),end:formatTime(end)},
      );
      if(!current())return;
      const visibleItems=candidates.filter(item=>item.direct||visible.has(item.id));
      let alreadyRead=new Set();
      if(visibleItems.length&&typeof this.api.notificationRead==='function'){
        try{
          const ids=await this.api.notificationRead(visibleItems.map(item=>item.id));
          if(ids instanceof Set)alreadyRead=ids;
        }catch{}
        if(!current())return;
      }
      const liveActive=this.activeChat?.()||null;
      const grouped=new Map();
      for(const item of visibleItems){
        if(alreadyRead.has(item.id)||this.seen.has(item.id))continue;
        if(liveActive&&item.chatId===liveActive){deferredActive.add(item.id);continue;}
        const {chatId,time,direct}=item;
        const row=grouped.get(chatId)||{chatId,ids:[],time:0,direct};
        row.ids.push(item.id);row.time=Math.max(time,row.time);
        grouped.set(chatId,row);
      }
      const rows=[...grouped.values()].sort((a,b)=>b.time-a.time);
      const names=new Map();
      if(rows.length){
        // Recent P2P display names are available in the directory, while
        // batch_query sometimes leaves the name of a direct conversation blank.
        try{
          const {chats}=await this.api.notificationChats();
          for(const c of chats)if(allowed.has(c.chatId))names.set(c.chatId,label(c.name));
        }catch{}
        if(!current())return;
        const unknown=rows.filter(r=>!names.get(r.chatId)).map(r=>r.chatId);
        for(const ids of batches(unknown,10)){
          try{
            const data=await this.api.notificationNames(ids);
            for(const item of data.items)if(ids.includes(item.chat_id))names.set(item.chat_id,label(item.name));
          }catch{}
          if(!current())return;
        }
      }
      this.cursor=this.synced=end;
      this.failures=0;this.error=retry.size?'部分群消息暂时无法核对，将在下轮重试。':'';
      for(const [id,time] of this.seen)if(time<end-retryWindow-2000)this.seen.delete(id);
      const emitRows=[];
      for(const r of rows){
        const count=r.ids.filter(id=>!this.seen.has(id)).length;
        if(count>0)emitRows.push({chatId:r.chatId,count,name:names.get(r.chatId)||(r.direct?'飞书单聊':'飞书群聊')});
      }
      // Do not mark active-chat hits as seen until the open chat window actually
      // displays them via markSeen(); if the user collapses the panel before they
      // render, the next poll will still alert so no reply is ever swallowed.
      for(const item of freshItems)if(!retry.has(item.id)&&!deferredActive.has(item.id))this.seen.set(item.id,item.time);
      const activeTarget=liveActive||active;
      if(deferredActive.size&&activeTarget)this.onActiveChat?.(activeTarget);
      if(emitRows.length)this.emit(emitRows);
    }catch(e){
      if(!current())return;
      this.failures=Math.min(4,this.failures+1);
      this.error=/权限|授权|账号/.test(e.message)
        ?(this.prefs.mode==='p2p'?'单聊提醒需要飞书搜索和单聊读取权限，请核对授权。':'消息提醒需要飞书搜索、单聊和群聊读取权限，请核对授权。')
        :'暂时无法检查新消息，稍后会自动重试。';
    }finally{if(current())this.busy=false;}
  }
}
module.exports={Alerts,alertSettings,validChat,sameAlertScope,alertTarget};

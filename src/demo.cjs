'use strict';
const {DEFAULT_BOT}=require('./session.cjs');

const replies={
  violet:[
    '「嗯，这份混沌的碎片我收下了。」（离线体验 · 未发往飞书）',
    '「真是直白的问题……不过还算有趣，容我用智慧之泉拼凑片刻。」（离线体验 · 未发往飞书）',
    '「书签已经夹好了。真相比你想象的更近。」（离线体验 · 未发往飞书）',
  ],
  ember:[
    '「收到！先稳住盘面，再看清下一步怎么出牌！」（离线体验 · 未发往飞书）',
    '「ざわ……这条线索很关键啊，感觉已经看见翻盘的缝隙了！」（离线体验 · 未发往飞书）',
    '「别慌，只要局还在继续，我们就还有胜机！」（离线体验 · 未发往飞书）',
  ],
};

class Demo {
  constructor(character=()=>'violet'){
    this.mail=[]; this.n=1; this.character=character; this.replyIndex=0;
  }
  async bots(){return [{chatId:'oc_local',name:DEFAULT_BOT},{chatId:'oc_stars',name:'维多利加'}];}
  async notificationChats(token=''){
    const bots=(await this.bots()).map(c=>({...c,kind:'bot'}));
    return token?{chats:[{name:'周末读书会',chatId:'oc_books',kind:'group'}],token:''}:
      {chats:[{name:'小林',chatId:'oc_lin',kind:'user'},...bots],token:'next'};
  }
  async notificationUser(){return 'ou_me';}
  async unmuted(ids){return new Set(ids.filter(id=>id!=='oc_silent'));}
  async notificationNames(){return {items:[{chat_id:'oc_books',name:'周末读书会'}]};}
  async notificationGroupMeta(ids){
    return this.mail.filter(row=>ids.includes(row.id.startsWith('om_')?row.id:'om_'+row.id)).map(row=>({
      id:row.id.startsWith('om_')?row.id:'om_'+row.id,chatId:row.chatId,reply:!!row.inThread
    }));
  }
  async notificationTopicChat(id){return id==='oc_topics';}
  async notificationSearch({isAtMe}={}){
    const items=this.mail
      .filter(row=>!isAtMe||row.atMe)
      .map(row=>({meta_data:{chat_id:row.chatId,
        message_id:row.id.startsWith('om_')?row.id:'om_'+row.id,
        is_p2p_chat:['oc_local','oc_stars','oc_lin'].includes(row.chatId),
        from_id:row.role==='me'?'ou_me':'ou_bot',create_time:new Date(row.createdAt).toISOString()}}));
    return {items,has_more:false};
  }
  async history(chatId){
    return {messages:this.mail.filter(m=>m.chatId===chatId).slice(-25).reverse(),token:'',hasMore:false};
  }
  async send(chatId,text){
    const t=Date.now(), id='om_m'+this.n++;
    this.mail.push({id,chatId,role:'me',text,createdAt:t,updatedAt:t});
    setTimeout(()=>this.answer(chatId),350);
    return {chatId,id};
  }
  async sendImage(chatId,dataUrl,text=''){
    const t=Date.now(), id='om_m'+this.n++;
    const caption=typeof text==='string'?text.trim():'';
    this.mail.push({id,chatId,role:'me',text:caption||'图片',image:true,dataUrl,createdAt:t,updatedAt:t});
    setTimeout(()=>this.answer(chatId),350);
    return {chatId,id};
  }
  async image(chatId,messageId){
    const hit=this.mail.find(m=>m.chatId===chatId&&m.id===messageId&&m.dataUrl);
    return hit?hit.dataUrl:null;
  }
  answer(chatId){
    const t=Date.now();
    const who=typeof this.character==='function'?this.character():'violet';
    const pool=replies[who]||replies.violet;
    const text=pool[this.replyIndex++%pool.length];
    this.mail.push({id:'om_m'+this.n++,chatId,role:'bot',text,createdAt:t,updatedAt:t});
  }
}
module.exports={Demo};

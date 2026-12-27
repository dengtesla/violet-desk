const {DEFAULT_BOT}=require('./session.cjs');
class Demo {
  constructor(){this.mail=[]; this.n=1;}
  async bots(){return [{chatId:'oc_local',name:DEFAULT_BOT},{chatId:'oc_stars',name:'维多利加'}];}
  async notificationChats(token=''){
    const bots=(await this.bots()).map(c=>({...c,kind:'bot'}));
    return token?{chats:[{name:'周末读书会',chatId:'oc_books',kind:'group'}],token:''}:
      {chats:[{name:'小林',chatId:'oc_lin',kind:'user'},...bots],token:'next'};
  }
  async notificationUser(){return 'ou_me';}
  async unmuted(ids){return new Set(ids.filter(id=>id!=='oc_silent'));}
  async notificationNames(){return {items:[{chat_id:'oc_books',name:'周末读书会'}]};}
  async notificationSearch(){
    const items=this.mail.map(row=>({meta_data:{chat_id:row.chatId,message_id:'om_'+row.id,
      from_id:row.role==='me'?'ou_me':'ou_bot',create_time:new Date(row.createdAt).toISOString()}}));
    return {items,has_more:false};
  }
  async history(chatId){
    return {messages:this.mail.filter(m=>m.chatId===chatId).slice(-25).reverse(),token:'',hasMore:false};
  }
  async send(chatId,text){
    const t=Date.now(), id='local-'+this.n++;
    this.mail.push({id,chatId,role:'me',text,createdAt:t,updatedAt:t});
    setTimeout(()=>this.answer(chatId),350);
    return {chatId,id};
  }
  answer(chatId){
    const t=Date.now();
    this.mail.push({id:'local-'+this.n++,chatId,role:'bot',text:'收到啦。这里是离线体验，这条消息没有发往飞书。',createdAt:t,updatedAt:t});
  }
}
module.exports={Demo};

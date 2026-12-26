const {DEFAULT_BOT}=require('./session.cjs');
class Demo {
  constructor(){this.mail=[]; this.n=1;}
  async bots(){return [{chatId:'oc_local',name:DEFAULT_BOT},{chatId:'oc_stars',name:'维多利加'}];}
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

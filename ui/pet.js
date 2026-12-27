'use strict';
let count=0,tick,character='violet',taps=[],phrase=0;
const comments={
  violet:['把书签留在这页。','谜底就藏在细节里。','来一块小蛋糕吗？','别打扰我看书呀。'],
  ember:['等等……再想一步。','还有机会翻盘！','别急着亮底牌。','别戳了，快想出解法了！']
};
function say(text,duration=2600,mail=false){
  if(!mail&&count&&!$('notice').hidden)return;
  $('notice').textContent=text;
  $('notice').hidden=false;
  clearTimeout(tick);tick=setTimeout(()=>$('notice').hidden=true,duration);
}
function react(){
  const now=Date.now();
  taps=taps.filter(n=>now-n<5000).concat(now);
  const repeat=taps.length>=3;
  expression(repeat?'pout':'wink');
  say(comments[character][repeat?3:(phrase++%3)]);
  if(repeat)taps=[];
}
desk.listen(data=>{
  character=data.prefs.character;
  theme(data.prefs);
  chooseFace(data.prefs);
  $('name').textContent=chars[data.prefs.character].name;
  $('tag').classList.toggle('idle',!!data.error||data.paused||!data.ready);
  $('badge').hidden=!data.unread;
  $('badge').textContent=data.unread>99?'99+':data.unread;
  if(data.unread>count){
    expression('wink');
    say((data.chat?.name||'机器人')+' 发来新消息',8000,true);
  }
  if(count&&!data.unread)$('notice').hidden=true;
  count=data.unread;
});
function grabPet(){
  expression('pull');
  $('pet').classList.add('moving');
  say(character==='violet'?'带我去哪里？':'喂！这次又去哪儿？',10000);
}
function dropPet(){
  expression('land');
  $('pet').classList.remove('moving');
  say(character==='violet'?'这里适合读书。':'好，就从这里翻盘。');
}
draggable($('pet'),e=>{
  if(e?.shiftKey)react();else {expression('idle');desk.toggle();}
},grabPet,dropPet);
$('pet').title='单击打开对话 · 拖动换位置 · Shift + 单击互动 · 右键菜单';
$('notice').onclick=()=>desk.toggle();
document.addEventListener('contextmenu',e=>{e.preventDefault();desk.menu();});
document.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')desk.toggle();});

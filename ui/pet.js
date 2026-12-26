'use strict';
let count=0,tick;
desk.listen(data=>{
  theme(data.prefs);
  $('name').textContent=chars[data.prefs.character].name;
  $('tag').classList.toggle('idle',!!data.error||data.paused||!data.ready);
  $('badge').hidden=!data.unread;
  $('badge').textContent=data.unread>99?'99+':data.unread;
  if(data.unread>count){
    $('notice').textContent=(data.chat?.name||'机器人')+' 发来新消息';
    $('notice').hidden=false;
    clearTimeout(tick);tick=setTimeout(()=>$('notice').hidden=true,8000);
  }
  if(!data.unread)$('notice').hidden=true;
  count=data.unread;
});
draggable($('pet'),()=>desk.toggle());
$('notice').onclick=()=>desk.toggle();
document.addEventListener('contextmenu',e=>{e.preventDefault();desk.menu();});
document.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')desk.toggle();});

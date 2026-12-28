const {contextBridge,ipcRenderer}=require('electron');
const methods=['snapshot','toggle','hide','menu','quit','connect','login','refresh','reveal','send','apply','openChat','settings','later','pair'];
methods.push('image','view','portrait','pickPortrait','pickImage','sendImage','viewerClose','original');
methods.push('notificationChats','tryAlert','authorizeAlerts','alertAction','previewPanel');
methods.push('openArcade','openFocus','focusAction','petSignal','chatView');
const api={};
for(const method of methods)api[method]=(...args)=>ipcRenderer.invoke('desk',method,...args).then(res=>{
  if(!res.ok)throw Error(res.message);
  return res.data;
});
api.drag=step=>ipcRenderer.send('move',step);
api.listen=handler=>ipcRenderer.on('state',(_,data)=>handler(data));
api.onAction=handler=>ipcRenderer.on('action',(_,value)=>handler(value));
contextBridge.exposeInMainWorld('desk',api);

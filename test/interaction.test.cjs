'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const fs=require('node:fs');

function pet(character='violet') {
  const nodes=new Map(),steps=[],actions=[];
  const get=id=>{
    if(!nodes.has(id))nodes.set(id,Object.assign(new EventTarget(),{
      classList:{add(){},remove(){},toggle(){}},
      hidden:true,closest:()=>null,setPointerCapture(){}
    }));
    return nodes.get(id);
  };
  let listen;
  const context=vm.createContext({
    document:{getElementById:get,addEventListener(){},documentElement:{dataset:{}},querySelectorAll:()=>[]},
    desk:{listen(fn){listen=fn;},toggle:()=>actions.push('chat'),drag:step=>steps.push(step)},
    chooseFace(){},
    expression:mode=>actions.push(mode),
    setTimeout(){},clearTimeout(){}
  });
  for(const file of ['common.js','pet.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui',file),'utf8'),context,{filename:file});
  }
  listen({prefs:{character,skins:{ember:0,violet:'library'}},unread:0,ready:true});
  const fire=(name,x,extra={})=>{
    get('pet').dispatchEvent(Object.assign(new Event(name),{button:0,screenX:x,screenY:95,pointerId:1,...extra}));
  };
  const tap=(shiftKey=false)=>{fire('pointerdown',10);fire('pointerup',11,{shiftKey});};
  return {get,steps,actions,fire,tap};
}

test('dragging once and releasing on another screen never opens chat',()=>{
  const {fire,steps,actions,get}=pet();
  fire('pointerdown',90);
  fire('pointermove',92);
  fire('pointermove',-6);
  fire('pointermove',-60);
  assert.equal(get('notice').hidden,false);
  fire('pointerup',-60);
  fire('lostpointercapture',-60);
  assert.deepEqual(steps,['start','step','step','stop']);
  assert.deepEqual(actions,['pull','land']);
});

test('existing ember preferences show Kaiji with separate drag and tap text',()=>{
  const {fire,tap,get,actions}=pet('ember');
  assert.equal(get('name').textContent,'\u4f0a\u85e4开司');
  fire('pointerdown',5);fire('pointermove',30);
  assert.match(get('notice').textContent,/去哪儿/);
  fire('pointerup',30);
  assert.match(get('notice').textContent,/翻盘/);
  tap(true);tap(true);tap(true);
  assert.match(get('notice').textContent,/别戳/);
  assert.ok(!actions.includes('chat'));
});

test('a cancelled drag resets the face, ordinary click toggles chat and Shift only reacts',()=>{
  const {fire,tap,actions}=pet();
  fire('pointerdown',80);
  fire('pointermove',50);
  fire('pointercancel',50);
  tap();
  tap(true);tap(true);tap(true);
  assert.deepEqual(actions,['pull','land','idle','chat','wink','wink','pout']);
});

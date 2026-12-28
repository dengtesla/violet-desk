'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const path=require('node:path');
const fs=require('node:fs');

function pet(character='violet', extraContext={}) {
  const nodes=new Map(),steps=[],actions=[];
  const get=id=>{
    if(!nodes.has(id))nodes.set(id,Object.assign(new EventTarget(),{
      classList:{
        _set:new Set(),
        add(...c){for(const x of c)this._set.add(x);},
        remove(...c){for(const x of c)this._set.delete(x);},
        toggle(c,force){if(force===undefined){if(this._set.has(c))this._set.delete(c);else this._set.add(c);}else if(force)this._set.add(c);else this._set.delete(c);},
        contains(c){return this._set.has(c);},
      },
      style:{setProperty(){}},
      hidden:true,closest:()=>null,setPointerCapture(){}
    }));
    return nodes.get(id);
  };
  let listen, onAction;
  const context=vm.createContext({
    document:{getElementById:get,addEventListener(){},documentElement:{dataset:{}},querySelectorAll:()=>[]},
    desk:{
      listen(fn){listen=fn;},
      onAction(fn){onAction=fn;},
      toggle:()=>actions.push('chat'),
      drag:step=>steps.push(step),
      openArcade:()=>actions.push('arcade'),
      openFocus:()=>actions.push('focus'),
    },
    chooseFace(){},
    expression:mode=>actions.push(mode),
    setTimeout(){},clearTimeout(){},
    ...extraContext,
  });
  for(const file of ['common.js','persona.js','pet.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui',file),'utf8'),context,{filename:file});
  }
  listen({prefs:{character,skins:{ember:0,violet:'library'},peekEdge:true,petTray:true,chatResonance:true,soundFx:false},unread:0,ready:true});
  const fire=(name,x,extra={})=>{
    get('pet').dispatchEvent(Object.assign(new Event(name),{button:0,screenX:x,screenY:95,pointerId:1,...extra}));
  };
  const tap=(shiftKey=false,extra={})=>{fire('pointerdown',10);fire('pointerup',11,{shiftKey,...extra});};
  return {get,steps,actions,fire,tap,listen,act:kind=>onAction(kind),context};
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

test('character treats, oracles and headpats stay strictly in-character without opening chat',()=>{
  const violet=pet('violet');
  violet.act('treat');
  assert.equal(violet.actions.at(-1),'happy');
  assert.match(violet.get('notice').textContent,/眼力见|草莓|点心/);
  violet.act('oracle');
  assert.equal(violet.actions.at(-1),'wink');
  assert.match(violet.get('notice').textContent,/智慧之泉|混沌|表象|热茶|妖精/);
  violet.act('headpat');
  assert.equal(violet.actions.at(-1),'happy');
  assert.match(violet.get('notice').textContent,/头发|发带/);
  assert.ok(!violet.actions.includes('chat'));

  const kaiji=pet('ember');
  kaiji.act('treat');
  assert.equal(kaiji.actions.at(-1),'happy');
  assert.match(kaiji.get('notice').textContent,/冰爽|啤酒|冰得发痛/);
  kaiji.act('oracle');
  assert.match(kaiji.get('notice').textContent,/奴隶|皇帝|市民/);
  kaiji.act('greet');
  assert.equal(kaiji.get('notice').hidden,false);
  assert.ok(!kaiji.actions.includes('chat'));
});

test('screen-edge landings trigger atmospheric top and side reactions',()=>{
  const kaiji=pet('ember',{screen:{availWidth:1440,availHeight:900,availLeft:0,availTop:0}});
  kaiji.fire('pointerdown',500,{screenY:400});
  kaiji.fire('pointermove',500,{screenY:60});
  kaiji.fire('pointerup',500,{screenY:60});
  assert.match(kaiji.get('notice').textContent,/铁骨/);

  const violet=pet('violet',{screen:{availWidth:1440,availHeight:900,availLeft:0,availTop:0}});
  violet.fire('pointerdown',500,{screenY:400});
  violet.fire('pointermove',500,{screenY:60});
  violet.fire('pointerup',500,{screenY:60});
  assert.match(violet.get('notice').textContent,/书塔/);
});

test('bound bot replies and other-chat alerts trigger distinct physical reactions without duplicate bubbles',()=>{
  const violet=pet('violet');
  violet.act('arriveBound');
  assert.equal(violet.actions.at(-1),'happy');
  assert.equal(violet.get('notice').hidden,true);
  violet.act('arriveOther');
  assert.equal(violet.actions.at(-1),'wink');
  assert.equal(violet.get('notice').hidden,true);
});

test('peek mode, prop dock and chat resonance strictly respect their preference toggles',()=>{
  const v=pet('violet');
  const base={character:'violet',skins:{ember:0,violet:'library'},peekEdge:true,petTray:true,chatResonance:true,soundFx:false};
  v.listen({prefs:base,unread:0,ready:true,peekSide:'right',panelSide:'left',panelOpen:false});
  assert.equal(v.get('pet').classList.contains('peek-right'),true);
  assert.equal(v.get('propDock').hidden,false);

  // Turning toggles off disables peek, hides prop dock, and suppresses chat signals.
  v.listen({prefs:{...base,peekEdge:false,petTray:false,chatResonance:false},unread:0,ready:true,peekSide:'right',panelSide:'left',panelOpen:false});
  assert.equal(v.get('pet').classList.contains('peek-right'),false);
  assert.equal(v.get('propDock').hidden,true);
  v.act({kind:'signal',signal:'typing'});
  assert.equal(v.get('pet').classList.contains('glance-left'),false);

  // Turning resonance back on reacts to typing and reply signals.
  v.listen({prefs:base,unread:0,ready:true,peekSide:'',panelSide:'left',panelOpen:true});
  v.act({kind:'signal',signal:'typing'});
  assert.equal(v.get('pet').classList.contains('glance-left'),true);
  v.act({kind:'signal',signal:'replied'});
  assert.equal(v.actions.at(-1),'happy');
});

test('rapid horizontal drag shaking triggers dizzy reaction and focus mode scolds pokes until completion',()=>{
  const k=pet('ember');
  const base={character:'ember',skins:{ember:0,violet:'library'},peekEdge:true,petTray:true,chatResonance:true,soundFx:false};
  // Shake back and forth rapidly while dragging
  k.fire('pointerdown',200);
  for(const x of [240,180,240,180,240,180,240])k.fire('pointermove',x);
  assert.match(k.get('notice').textContent,/天旋地转|晕倒/);
  k.fire('pointerup',240);

  // Active focus shows countdown pill, scolds pokes, and reports deferred alerts on finish
  k.listen({prefs:base,unread:0,ready:true,focus:{active:true,paused:false,remainingSec:125,deferred:2}});
  assert.equal(k.get('focusPill').hidden,false);
  assert.match(k.get('focusPill').textContent,/02:05.*\+2/);
  k.tap(true);
  assert.match(k.get('notice').textContent,/冲刺|撑过/);
  k.act({kind:'focusDone',deferred:2});
  assert.match(k.get('notice').textContent,/2 处飞书动静/);
});

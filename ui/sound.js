'use strict';

// Subtle, zero-asset Web Audio API tactile micro-foley.
// Strictly opt-in via soundEnabled; silently no-ops in headless/muted environments.
let audioCtx=null;

function ensureAudio(){
  const Ctor=typeof AudioContext==='function'?AudioContext:(typeof webkitAudioContext==='function'?webkitAudioContext:null);
  if(!Ctor)return null;
  if(!audioCtx)audioCtx=new Ctor();
  if(audioCtx.state==='suspended')audioCtx.resume().catch(()=>{});
  return audioCtx;
}

function tone(ctx,freq,start,dur,gainPeak=0.07,type='sine',endFreq=null){
  const osc=ctx.createOscillator(), g=ctx.createGain();
  osc.type=type;
  osc.frequency.setValueAtTime(freq,start);
  if(endFreq)osc.frequency.exponentialRampToValueAtTime(endFreq,start+dur);
  g.gain.setValueAtTime(0.0001,start);
  g.gain.exponentialRampToValueAtTime(gainPeak,start+0.012);
  g.gain.exponentialRampToValueAtTime(0.0001,start+dur);
  osc.connect(g);g.connect(ctx.destination);
  osc.start(start);osc.stop(start+dur+0.02);
}

function noiseBurst(ctx,start,dur,freq,q,gainPeak){
  const len=Math.max(1,Math.floor(ctx.sampleRate*dur));
  const buf=ctx.createBuffer(1,len,ctx.sampleRate);
  const ch=buf.getChannelData(0);
  for(let i=0;i<len;i++)ch[i]=(Math.random()*2-1)*(1-i/len);
  const src=ctx.createBufferSource();
  src.buffer=buf;
  const filter=ctx.createBiquadFilter();
  filter.type='bandpass';filter.frequency.value=freq;filter.Q.value=q;
  const g=ctx.createGain();
  g.gain.setValueAtTime(0.0001,start);
  g.gain.exponentialRampToValueAtTime(gainPeak,start+0.01);
  g.gain.exponentialRampToValueAtTime(0.0001,start+dur);
  src.connect(filter);filter.connect(g);g.connect(ctx.destination);
  src.start(start);src.stop(start+dur+0.02);
}

function playSound(kind,enabled=true){
  if(!enabled)return;
  try{
    const ctx=ensureAudio();
    if(!ctx)return;
    const t=ctx.currentTime;
    switch(kind){
      case 'candy':
        tone(ctx,1046.5,t,0.14,0.06,'sine');
        tone(ctx,1568,t+0.07,0.22,0.055,'triangle');
        break;
      case 'beer':
        // Crisp tab pop + gentle fizz
        tone(ctx,420,t,0.045,0.07,'triangle',140);
        noiseBurst(ctx,t+0.03,0.32,3400,1.2,0.055);
        break;
      case 'card':
        noiseBurst(ctx,t,0.075,1800,1.8,0.075);
        tone(ctx,260,t,0.05,0.03,'triangle',180);
        break;
      case 'page':
        noiseBurst(ctx,t,0.13,2200,0.9,0.045);
        break;
      case 'pat':
        tone(ctx,587.3,t,0.11,0.05,'sine',784);
        break;
      case 'dizzy':
        tone(ctx,520,t,0.18,0.05,'sine',310);
        tone(ctx,460,t+0.12,0.2,0.045,'sine',640);
        break;
      case 'chime':
        tone(ctx,784,t,0.36,0.06,'sine');
        tone(ctx,1174.7,t+0.09,0.44,0.045,'sine');
        break;
      case 'bell':
        // Warm brass study bell for Focus completion
        tone(ctx,659.25,t,0.65,0.075,'sine');
        tone(ctx,987.77,t+0.12,0.75,0.055,'sine');
        tone(ctx,1318.5,t+0.24,0.9,0.04,'triangle');
        break;
      case 'win':
        tone(ctx,523.25,t,0.12,0.06,'triangle');
        tone(ctx,659.25,t+0.09,0.14,0.06,'triangle');
        tone(ctx,1046.5,t+0.18,0.26,0.065,'sine');
        break;
      case 'lose':
        tone(ctx,330,t,0.16,0.055,'sawtooth',220);
        tone(ctx,207.6,t+0.14,0.28,0.05,'triangle',146.8);
        break;
      case 'draw':
        tone(ctx,440,t,0.14,0.045,'sine');
        tone(ctx,440,t+0.12,0.16,0.04,'sine');
        break;
      default:
        break;
    }
  }catch{ /* Ignore audio errors in restricted contexts. */ }
}

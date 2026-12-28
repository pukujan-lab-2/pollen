import {sampleRate,glassBreak} from './acoustics.mjs';
import {spatialLevel,roomSounds,pipSource,bench} from './spatial.mjs';

// The browser builds a small mono sound bank once, on the first user gesture.
// Per-impact contact sounds come from the same generator as the virtual mic.
const rate=sampleRate, tau=2*Math.PI;
export function soundBank(ctx){
  const bank={};
  let out,seed=73;
  function clip(name,seconds){
    const buffer=ctx.createBuffer(1,Math.round(seconds*rate),rate);
    bank[name]=buffer;
    out=buffer.getChannelData(0);
  }
  // A short attack and a tail down to zero keep cuts from clicking.
  function sweep(at,len,start,end,gain,decay=1){
    const k=Math.round(at*rate),n=Math.min(out.length-k,Math.round(len*rate));
    let phase=0;
    for(let i=0;i<n;i++){
      const f=i/n;
      phase+=tau*(start+(end-start)*f)/rate;
      const env=Math.min(1,i/75,(n-i-1)/165)*Math.exp(-decay*f);
      out[k+i]+=gain*env*Math.sin(phase);
    }
  }
  function friction(at,len,gain,band=.35){
    const k=Math.round(at*rate),n=Math.min(out.length-k,Math.round(len*rate));
    let low=0,high=0;
    for(let i=0;i<n;i++){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const noise=seed/2147483648-1;
      high+=band*(noise-high);low+=band*.23*(high-low);
      out[k+i]+=gain*(high-low)*Math.min(1,i/45,(n-i-1)/140)*(1-i/n);
    }
  }
  // Low body impact followed by inharmonic metal resonances.
  function clink(at,hz,g){
    friction(at,.052,g*.62,.76);
    sweep(at,.087,217,76,g*.44,4);
    sweep(at,.232,hz,hz*.993,g*.38,4);
    sweep(at,.175,hz*1.67,hz*1.66,g*.29,4);
    sweep(at,.145,hz*2.83,hz*2.81,g*.25,4);
    sweep(at+.004,.094,hz*4.29,hz*4.26,g*.16,5);
  }
  function pip(at,a,b,len=.095,g=.25){
    sweep(at,len,a,b,g,.62);sweep(at,len,a*2,b*2,g*.13,1.9);
  }
  clip('hello',.31);pip(0,710,975);pip(.13,1150,840,.15);
  clip('think',.29);pip(0,494,431,.08,.2);pip(.11,693,1010,.136,.18);
  clip('boop',.21);pip(0,845,633,.071,.17);pip(.093,545,458,.092,.2);
  clip('scan',.39);sweep(0,.26,340,1490,.16);pip(.27,1042,1160,.09,.18);
  clip('wake',.39);pip(0,390,560,.11);pip(.15,610,1090,.19);
  clip('dock',.57);clink(0,523,.48);pip(.12,760,574);pip(.26,525,275,.28,.19);
  clip('mail',.43);friction(0,.12,.2);pip(.08,832,1160);clink(.19,1532,.36);
  clip('short',.33);pip(0,539,333,.11);pip(.15,430,253,.14);
  clip('keys',.29);for(const t of [0,.061,.15,.194])clink(t,1244-1733*t,.23);
  clip('zip',.39);friction(0,.235,.36);sweep(0,.2,305,790,.11);
  for(let i=0;i<13;i++)friction(.016*i,.011,.3,.61);
  clink(.214,983,.55);
  clip('rack',.37);sweep(0,.15,498,201,.12);clink(.085,691,.53);clink(.17,442,.48);
  clip('pack',.28);friction(0,.09,.33);clink(.043,1294,.57);clink(.094,810,.26);
  clip('place',.32);clink(0,592,.71);clink(.087,1240,.3);
  clip('latch',.32);clink(0,787,.5);clink(.106,1085,.57);
  clip('box',.38);friction(0,.27,.54,.19);sweep(.045,.16,187,62,.51,4);clink(.17,497,.36);
  clip('printer',.48);clink(0,633,.46);clink(.124,916,.43);sweep(.11,.33,263,654,.138);
  clip('printed',.41);clink(0,1365,.4);pip(.08,805,1234,.155);pip(.26,1408,1305,.11,.17);
  clip('miss',.8);clink(0,352,.58);clink(.081,597,.32);pip(.132,526,340,.18);pip(.34,308,139,.41,.33);
  clip('fixed',.82);friction(0,.36,.24);pip(.04,653,962,.12);pip(.188,874,1342,.23);
  clink(.38,1410,.27);clink(.489,1823,.19);
  clip('drop',1.06);clink(0,644,.31);sweep(0,.22,340,588,.09);
  clink(.69,401,.65);clink(.76,927,.41);clink(.916,463,.48);
  clip('start',.54);clink(0,440,.43);sweep(.067,.43,85,249,.24);
  clip('lift',.91);friction(0,.76,.23,.15);sweep(0,.81,307,518,.17);clink(.72,461,.6);
  clip('reverse',.98);pip(0,957,943,.133,.14);pip(.54,957,943,.133,.14);
  clip('lower',.99);sweep(0,.67,502,213,.145);friction(.17,.48,.21,.26);clink(.68,391,.71);
  clip('rollers',.26);clink(0,610,.43);clink(.091,407,.42);
  clip('park',.29);clink(0,542,.38);
  clip('unlock',.48);clink(0,466,.48);clink(.08,803,.42);pip(.21,790,1049,.154,.19);
  // Whole cycles per second so motor loops join smoothly. Wheel seams are soft.
  function motor(name,hz,pulses,level){
    clip(name,1);
    for(let i=0;i<rate;i++){
      const a=tau*i/rate,phase=a*hz+1.35*Math.sin(a*2);
      out[i]=level*(Math.sin(phase)+.41*Math.sin(phase*2)+.23*Math.sin(phase*3))*(.8+.2*Math.cos(a*pulses));
    }
    for(let i=0;i<pulses;i++){
      const t=i/pulses;
      friction(t,.083,.1,.19);
      sweep(t,.057,316,126,.042,4);
    }
  }
  motor('wheels',147,7,.077);
  motor('truck',97,5,.113);
  motor('belt',123,10,.072);
  clip('print',1);
  for(const t of [0,.5]){
    sweep(t,.23,286,544,.123,.45);sweep(t+.23,.21,488,263,.131,.6);
    friction(t,.41,.145,.15);clink(t+.392,1062,.18);
  }
  clip('kick',.19);friction(0,.095,.48,.53);sweep(.004,.18,212,52,.48,4);
  clip('step',.125);friction(.01,.1,.077,.4);sweep(0,.12,126,68,.092,5);
  clip('bounce',.13);sweep(0,.115,298,115,.29,4);friction(0,.062,.17);
  clip('crash',1.15);sweep(0,.66,167,37,.38,4);friction(0,.51,.27,.41);
  clink(.03,249,.33);clink(.17,347,.18);
  const shards=glassBreak(73),offset=Math.round(.042*rate);
  for(let i=0;i<shards.length;i++)out[offset+i]+=.86*shards[i];
  return bank;
}

// One main accent per visible transition. Do not replay the past on join.
export function cue(a,s,includeLift=true){
  if(!a||s.frame!==a.frame+1||s.received-a.received>1800||s.now<a.now)return;
  if(a.stage!==s.stage){
    if(s.stage==='discard')return 'miss';
    if(s.stage==='healing')return 'fixed';
    if(s.stage==='printing')return 'printer';
    if(s.stage==='collecting')return 'printed';
    if(s.stage==='diagnosing')return 'scan';
    if(s.stage==='waiting'&&a.stage!=='discard')return 'wake';
  }
  if(a.gear!==s.gear)return s.gear?'zip':'rack';
  if(includeLift&&s.lift?.phase!==a.lift?.phase&&s.lift){
    return {impact:'short',short:'short',drive:'start',lift:'lift',carry:'reverse',lower:'lower',belt:'rollers',park:'park',ready:'unlock'}[s.lift.phase];
  }
  if(s.hand?.dropAt!=null&&a.hand?.dropAt==null)return 'drop';
  if(a.bench.length!==s.bench.length)return s.hand?.back?'pack':'place';
  if(s.hand?.box&&!a.hand?.box||s.hand?.tool&&!a.hand?.tool)return 'latch';
  if(a.hand?.box&&!s.hand)return 'box';
  if(a.hand?.back&&!s.hand)return 'place';
  if(s.hand?.part&&(!a.hand||a.hand.parts?.length!==s.hand.parts?.length))return 'pack';
  if(s.run?.shortages?.length>a.run?.shortages?.length||s.job?.fault&&!a.job?.fault)return 'short';
  if(s.lastLetter&&s.lastLetter!==a.lastLetter)return 'mail';
  if(a.lineId!==s.lineId){
    if(s.speaker==='Dock')return 'dock';
    if(s.job?.type==='dispatch'||s.job?.type==='program')return 'keys';
    if(s.speaker==='Sensor')return 'scan';
    if(s.speaker==='Mistral'||s.speaker==='DeepSeek')return s.chat?.at(-1)?.face==='thinking'?'think':'boop';
    if(a.sleeping&&s.move)return 'wake';
  }
}

export function motorFor(pose,truck){
  if(pose.path)return 'wheels';
  if(truck?.walk?.rate===0)return;
  if(truck?.phase==='belt')return 'belt';
  if(truck&&(truck.phase==='drive'||truck.phase==='carry'||truck.phase==='park'))return 'truck';
  if(pose.state.stage==='printing')return 'print';
}

export function effects(button,icon,notify){
  let ctx,bank,output,on=true,prev,starting=false,lastFrame;
  try{on=localStorage.getItem('pollen.sound')!=='off'}catch{}
  const active=new Set(),history=new Map(),motors=new Map();
  const level=(camera,room,p)=>p?spatialLevel(camera,p,room.viewport):{gain:1,pan:0};
  function play(camera,room,name,point,loop=false,speed=1,samples){
    const mix=level(camera,room,point);
    if(mix.gain<.003)return;
    const source=ctx.createBufferSource(),gain=ctx.createGain(),t=ctx.currentTime;
    const stereo=ctx.createStereoPanner?.();
    if(samples){
      source.buffer=ctx.createBuffer(1,samples.length,sampleRate);
      source.buffer.getChannelData(0).set(samples);
    }else source.buffer=bank[name];
    source.loop=loop;source.playbackRate.value=speed;
    gain.gain.value=loop?0:mix.gain;
    if(loop)gain.gain.setTargetAtTime(mix.gain,t,.027);
    source.connect(gain);
    if(stereo){stereo.pan.value=mix.pan;gain.connect(stereo);stereo.connect(output)}
    else gain.connect(output);
    const track={source,gain,stereo,point,room:room.id,name,loop,mix,stopAt:t+1.5};
    source.onended=()=>{
      source.disconnect();gain.disconnect();stereo?.disconnect();active.delete(track);
      if(motors.get(track.key)===track)motors.delete(track.key);
    };
    active.add(track);source.start();
    if(loop)source.stop(track.stopAt);
    return track;
  }
  function fade(track){
    if(!active.delete(track))return;
    motors.delete(track.key);
    const t=ctx.currentTime;
    track.gain.gain.setTargetAtTime(0,t,.007);
    track.source.stop(t+.042);
  }
  function mute(){
    prev=lastFrame=null;history.clear();
    for(const track of active)fade(track);
  }
  function update(){
    button.setAttribute('aria-pressed',String(on));
    button.title=on?'Mute sound effects':'Turn on sound effects';
    button.replaceChildren(icon(on?'volume':'muted'));
  }
  update();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)mute();
  });
  async function start(){
    if(!on||starting||document.hidden||ctx?.state==='running'&&bank)return;
    starting=true;
    try{
      if(!ctx){
        ctx=new AudioContext();
        output=ctx.createGain();output.gain.value=.48;output.connect(ctx.destination);
      }
      await ctx.resume();
      bank??=soundBank(ctx);
    }catch{
      on=false;update();notify('Sound isn’t available on this device.');
    }finally{starting=false}
  }
  function unlock(event){
    if(!button.contains(event.target)&&!event.repeat)void start();
  }
  for(const name of ['pointerdown','pointerup','keydown','click'])document.addEventListener(name,unlock,true);
  button.onclick=()=>{
    on=!on;
    try{localStorage.setItem('pollen.sound',on?'on':'off')}catch{}
    update();
    if(on){void start();return}
    mute();
    setTimeout(()=>{if(!on&&ctx?.state==='running')void ctx.suspend()},100);
  };

  // Update existing tails as well as motors while the viewer pans or zooms.
  // Sounds that happened out of frame never replay when the camera returns.
  return (t,camera,rooms,pose,crop=1)=>{
    if(!on||document.hidden||!bank||ctx?.state!=='running')return;
    const s=pose?.state;
    if(s&&(t-s.received>1800||s.paused)){
      if(lastFrame!=null)mute();
      return;
    }
    if(t-lastFrame>450)mute();
    lastFrame=t;
    const visible=new Map(),running=new Set();
    function motor(room,name,point,speed=1){
      const key=room.id+'/'+name;
      running.add(key);
      const current=motors.get(key);
      if(current){current.point=point;return}
      const track=play(camera,room,name,point,true,speed);
      if(track){track.key=key;motors.set(key,track)}
    }
    if(s){
      const lab={id:'lab',viewport:{crop}};
      visible.set(lab.id,lab);
      if(s!==prev){
        const name=cue(prev,s,false);
        if(name){
          const pitch=name==='pack'?1-.037*(s.hand?.parts?.length??1):name==='place'?1+.044*s.bench.length:1;
          play(camera,lab,name,pipSource(name,pose),false,pitch);
        }
        prev=s;
      }
      if(pose.path)motor(lab,'wheels',pose,s.hand?.box ? .91 : 1);
      if(s.stage==='printing')motor(lab,'print',bench);
      if(s.lift?.phase==='belt')motor(lab,'belt',{x:2,z:-10.82,y:.62});
    }
    for(const room of rooms){
      if(!room.pose)continue;
      if(crop<1)room.viewport={crop};
      visible.set(room.id,room);
      const snap=roomSounds(room,history.get(room.id),
        (name,point,clip)=>play(camera,room,name,point,false,1,clip),
        (name,point)=>motor(room,name,point));
      history.set(room.id,snap);
    }
    for(const id of history.keys())if(!visible.has(id))history.delete(id);
    for(const track of active){
      const room=visible.get(track.room);
      if(!room||track.loop&&!running.has(track.key)){fade(track);continue}
      const mix=level(camera,room,track.point),now=ctx.currentTime;
      if(mix.gain<.003){fade(track);continue}
      if(Math.abs(mix.gain-track.mix.gain)>.003){
        track.gain.gain.setTargetAtTime(mix.gain,now,.025);track.mix.gain=mix.gain;
      }
      if(track.stereo&&Math.abs(mix.pan-track.mix.pan)>.008){
        track.stereo.pan.setTargetAtTime(mix.pan,now,.023);track.mix.pan=mix.pan;
      }
      // A frozen page cannot hum forever.
      if(track.loop&&track.stopAt<now+.85){track.stopAt=now+1.5;track.source.stop(track.stopAt)}
    }
  };
}

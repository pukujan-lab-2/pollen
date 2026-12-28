// The browser builds a small mono sound bank once, on the first user gesture.
// No speech, network requests, extra stream fields or repeated audio rendering.
const rate=24000, tau=2*Math.PI;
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
  return bank;
}

// One main accent per visible transition. Do not replay the past on join.
export function cue(a,s){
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
  if(s.lift?.phase!==a.lift?.phase&&s.lift){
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
  let ctx,bank,output,on=true,prev,motor,starting=false;
  try{on=localStorage.getItem('pollen.sound')!=='off'}catch{}
  const active=new Set();
  function play(name,loop=false,speed=1){
    const source=ctx.createBufferSource(),gain=ctx.createGain(),t=ctx.currentTime;
    source.buffer=bank[name];source.loop=loop;source.playbackRate.value=speed;
    if(loop){
      gain.gain.setValueAtTime(0,t);
      gain.gain.linearRampToValueAtTime(1,t+.085);
    }
    source.connect(gain);gain.connect(output);
    const track={source,gain,name,stopAt:t+1.5};
    source.onended=()=>{
      source.disconnect();gain.disconnect();active.delete(track);
      if(track===motor)motor=null;
    };
    active.add(track);source.start();
    // Renew only while frames are coming in. A frozen page cannot hum forever.
    if(loop)source.stop(track.stopAt);
    return track;
  }
  function fade(track){
    const t=ctx.currentTime;
    const level=track.gain.gain;
    if(level.cancelAndHoldAtTime)level.cancelAndHoldAtTime(t);
    else level.cancelScheduledValues(t);
    level.setTargetAtTime(0,t,.012);
    track.source.stop(t+.065);
  }
  function mute(){
    prev=motor=null;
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
      if(on&&!document.hidden&&ctx.state==='running')play('hello');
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

  // Sample the exact pose being drawn. Stationary actions use one-shot cues,
  // and motors stop at the end of the path even between server heartbeats.
  return (pose,truck,t)=>{
    if(!on||document.hidden||!bank||ctx?.state!=='running')return;
    const s=pose.state;
    if(t-s.received>1800||s.paused){
      if(prev||motor)mute();
      return;
    }
    if(s!==prev){
      const name=s.ballCue||cue(prev,s);
      if(name){
        const pitch=name==='pack'?1-.037*(s.hand?.parts?.length??1):name==='place'?1+.044*s.bench.length:1;
        play(name,false,pitch);
      }
      prev=s;
    }
    const next=motorFor(pose,truck);
    if(next!==motor?.name){
      if(motor)fade(motor);
      motor=next?play(next,true,next==='wheels'&&s.hand?.box ? .91 : 1):null;
    }
    if(motor){
      const {source}=motor,now=ctx.currentTime;
      if(motor.stopAt<now+.85){motor.stopAt=now+1.5;source.stop(motor.stopAt)}
    }
  };
}

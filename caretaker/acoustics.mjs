// One short contact sound in the world. Listeners and the truck hear it
// through independent channels. Never sample the visitor's microphone.
export const sampleRate=24000;
const micSamples=2160; // The truck samples the first 180 ms at 12 kHz.
const clip=Symbol.for('pollen.lastContact');
export const lastClip=play=>play?.[clip];
const mix=n=>{
  n=Math.imul(n^(n>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))>>>0)/4294967296;
};
// Cache four patterns so a burst of collisions doesn't rebuild every shard.
const breaks=[];
export function glassBreak(seed){
  const variant=Math.floor(4*mix(seed));
  if(breaks[variant])return breaks[variant];
  const out=new Float32Array(sampleRate*.9);
  let cursor=3791*(variant+1);
  const random=()=>mix(cursor++);
  // Two inharmonic resonances per chip. A damped oscillator needs only
  // two prior samples, even while dozens of chips ring over one another.
  function ring(at,hz,decay,amp){
    const r=Math.exp(-1/(sampleRate*decay)),w=2*Math.PI*hz/sampleRate;
    const a=2*r*Math.cos(w),b=r*r;
    const end=Math.min(out.length,at+Math.ceil(sampleRate*decay*6));
    let prev=0,y=amp*Math.sin(w);
    for(let i=at;i<end;i++){
      out[i]+=y;
      const next=a*y-b*prev;
      prev=y;y=next;
    }
  }
  // A brittle snap followed by overlapping splinters of noise.
  const snap=Math.round(.002*sampleRate);
  ring(snap,870,.006,.31);
  ring(snap,2650,.009,.25);
  for(let j=0;j<21;j++){
    const at=Math.floor(sampleRate*(.002+.075*random()**3));
    const length=50+Math.floor(random()*250),level=.08+.21*random();
    let prev=0;
    for(let i=0;i<length;i++){
      const noise=random()-.5;
      out[at+i]+=level*(noise-.65*prev)*(1-i/length)**2;
      prev=noise;
    }
  }
  // A few larger fragments land after the bright spray of small chips.
  // Each keeps its pitch over successively shorter, quieter bounces.
  for(let j=0;j<58;j++){
    const large=j>=54,t=j/54;
    const hz=large?1100+1450*random():1250+3400*random()+1200*t;
    const overtone=hz*(1.42+.32*random()),decay=.008+.029*random();
    let at=large ? .29+(j-54)*.098+.087*random() : .006+.4*t**3+.032*random();
    let gap=.034+.12*random(),amp=large ? .11-.017*(j-54) : (.07+.13*random())*(1-.55*t);
    for(let k=0;k<3;k++){
      const start=Math.floor(at*sampleRate);
      if(large)ring(start,hz*2.59,.004,amp*.91);
      ring(start,hz,decay,amp);
      ring(start,overtone,decay*.52,amp*.71);
      at+=gap;gap*=.59;amp*=.49;
    }
  }
  for(let i=0;i<out.length;i++)out[i]=.84*Math.tanh(1.4*out[i])*Math.min(1,(out.length-1-i)/240);
  return breaks[variant]=out;
}
export function impactSound(material,velocity,seed){
  // Packing and shock tolerance belong to the simulator. The listening
  // function below receives only a waveform, never these parameters.
  const ring=mix(material)<.56,scatter=ring&&velocity>2.6+3.6*mix(material+117);
  const shards=scatter?glassBreak(seed):null;
  const wave=new Float32Array(shards?.length??micSamples*2),power=Math.min(1,velocity/5.5);
  const hz=1640+920*mix(material+5),body=118+55*mix(material+2);
  for(let i=0;i<micSamples*2;i++){
    const t=i/sampleRate,w=2*Math.PI*t;
    let y=.57*Math.sin(w*body)*Math.exp(-41*t)+.18*(mix(seed+i)-.5)*Math.exp(-155*t);
    if(ring)y+=.21*Math.sin(w*hz)*Math.exp(-35*t);
    wave[i]=power*y*Math.min(1,i/24,(micSamples*2-i-1)/160);
  }
  if(shards)for(let i=0;i<wave.length;i++)wave[i]=.48*wave[i]+.95*power*shards[i];
  return wave;
}
export function microphone(wave,range,seed){
  const samples=new Float32Array(micSamples),gain=1/(1+.47*range);
  // Low-pass before halving the rate. The rest of the tinkling plays out
  // in the room after the sensor has made its decision.
  for(let i=0;i<samples.length;i++){
    const j=2*i;
    const x=((wave[j-1]??0)+2*wave[j]+wave[j+1])*.25;
    samples[i]=x*gain+.018*(mix(seed+i)-.5);
  }
  return samples;
}
// Use the high-frequency energy of the initial ring and delayed rattles.
// A weak reading never clears a previous warning.
export function listen(samples){
  let body=0,ring=0,tail=0;
  for(let i=1;i<samples.length;i++){
    const x=samples[i],high=(x-samples[i-1])**2;
    if(i<360){body+=x*x;ring+=high}
    else if(i>=720&&i<1800)tail+=high;
  }
  const level=Math.sqrt(body/360);
  ring=Math.sqrt(ring/360);tail=Math.sqrt(tail/1080);
  const verdict=level<.037?'faint':tail>.012&&tail>level*.16?'damage':
    ring>.015&&ring>level*.24?'fragile':'thud';
  return {level,ring,tail,verdict};
}
export const keyOf=(o,index)=>o.track!=null?'t'+o.track:o.id!=null?'p'+o.id:'b'+index;
const angle=(a,b)=>Math.atan2(b.x-a.x,b.z-a.z);
// A virtual directional mic gives a coarse bearing. Only associate a
// floor hit with a unique current visual track along that bearing.
export function locate(ego,azimuth,tracks,ball){
  let chosen=null;
  for(const [i,o] of tracks.entries()){
    if(o.age||ball&&Math.hypot(o.x-ball.x,o.z-ball.z)>1.65)continue;
    const d=angle(ego,o)-azimuth;
    if(Math.abs(Math.atan2(Math.sin(d),Math.cos(d)))>.09)continue;
    if(chosen)return null;
    chosen={key:keyOf(o,i),range:Math.hypot(o.x-ego.x,o.z-ego.z)};
  }
  return chosen;
}
export function hearHit(s,truck,source,speed,kind,boxes,signal){
  const floor=kind==='floor',index=floor?boxes.indexOf(source):-1;
  const id=source.parcel?.id??source.id??(index+24);
  const n=(s.lastImpact?.n||0)+1,seed=(s.acousticSeed||0)+n*5147;
  const raw=impactSound((s.acousticSeed||0)+id*397,speed,seed);
  const distance=Math.hypot(source.x-truck.x,source.z-truck.z);
  const heard=microphone(raw,distance,seed+2371);
  const evidence=listen(heard);
  const bearing=Math.round(angle(truck,source)*20)/20;
  const match=floor?locate(signal?.view.ego??truck,bearing,signal?.map.boxes??boxes,signal?.view.points.ball):
    {key:keyOf(source),range:distance};
  const key=match?.key;
  const verdict=key?evidence.verdict:'unknown';
  const kicker=kind==='drop'?s.fall?.kicker:s.kickAge<4?s.kicker:null;
  if(verdict==='fragile'||verdict==='damage'){
    const warnings=s.warnings??={};
    if(warnings[key]?.verdict!=='damage')warnings[key]={verdict,kicker};
    const keys=Object.keys(warnings);
    if(keys.length>36)delete warnings[keys[0]];
  }
  s.lastImpact={...evidence,n,kind,verdict,key,range:match?.range,kicker,x:source.x,z:source.z};
  // Symbol fields stay out of JSON, checkpoints and structured clones.
  s[clip]={raw,heard};
}

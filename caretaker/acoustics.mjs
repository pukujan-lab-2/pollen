// One short contact sound in the world. Listeners and the truck hear it
// through independent channels. Never sample the visitor's microphone.
export const sampleRate=12000;
const clip=Symbol.for('pollen.lastContact');
export const lastClip=play=>play?.[clip];
const mix=n=>{
  n=Math.imul(n^(n>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))>>>0)/4294967296;
};
export function impactSound(material,velocity,seed){
  // Packing and shock tolerance belong to the simulator. The listening
  // function below receives only a waveform, never these parameters.
  const ring=mix(material)<.56,scatter=ring&&velocity>2.6+3.6*mix(material+117);
  const wave=new Float32Array(2160),power=Math.min(1,velocity/5.5);
  const hz=1640+920*mix(material+5),body=118+55*mix(material+2);
  for(let i=0;i<wave.length;i++){
    const t=i/sampleRate,w=2*Math.PI*t;
    let y=.57*Math.sin(w*body)*Math.exp(-41*t)+.18*(mix(seed+i)-.5)*Math.exp(-155*t);
    if(ring)y+=.21*Math.sin(w*hz)*Math.exp(-35*t);
    if(scatter)for(const start of [.034,.066,.097,.123]){
      if(t>start)y+=.24*Math.sin(w*(hz+start*14000))*Math.exp(-69*(t-start));
    }
    wave[i]=power*y*Math.min(1,i/12,(wave.length-i-1)/80);
  }
  return wave;
}
export function microphone(wave,range,seed){
  const samples=new Float32Array(wave.length),gain=1/(1+.47*range);
  for(let i=0;i<wave.length;i++)samples[i]=wave[i]*gain+.018*(mix(seed+i)-.5);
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

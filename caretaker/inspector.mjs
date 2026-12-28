// A moving inspection patrol across the crosswalk. Only the scene and the
// sensor can sample this path. The planner has no seed or destination input.
import {random} from './dynamics.mjs';
export const crossing=-20.35,maxWalk=1.55;
const cache=new Map();
const rand=(roll,a,b)=>a+roll()*(b-a);
const edge=6.95;
function leg(state){
  const r=state.roll,previous=state.legs.at(-1);
  const x=previous?.to??rand(r,-5.8,5.8),z=previous?.endZ??rand(r,-.23,.23);
  const dir=previous?Math.abs(x)>6?-Math.sign(x):previous.dir:r()<.5?1:-1;
  // Random inspection stops, with occasional reversals after a short pause.
  // Every other destination is an end of the walkway, avoiding endless pacing in place.
  const side=previous&&Math.abs(x)<6&&r()<.32?-dir:dir;
  const to=previous?.interior||Math.abs(side*edge-x)<4||r()<.3?side*edge:
    x+side*rand(r,2.2,Math.abs(side*edge-x)-1.2);
  const endZ=rand(r,-.23,.23),speed=rand(r,.89,maxWalk);
  const length=Math.hypot(to-x,endZ-z),ramp=.43,duration=length/speed+ramp;
  const start=previous?.until??0;
  const until=start+duration+rand(r,1,3);
  state.legs.push({x,z,to,endZ,length,dir:side,interior:Math.abs(to)<6,speed,start,duration,ramp,until,travel:(previous?.travel??0)+(previous?.length??0)});
}
export function inspector(seed,time){
  let state=cache.get(seed);
  if(!state){
    if(cache.size>=32)cache.delete(cache.keys().next().value);
    state={roll:random(Math.imul(seed,351749)+32143),legs:[]};cache.set(seed,state);
  }
  const t=Math.max(0,time+1);
  while(!state.legs.length||state.legs.at(-1).until<t)leg(state);
  const q=state.legs.find(l=>l.until>=t);
  const u=Math.min(t-q.start,q.duration),left=q.duration-u;
  const speed=q.speed*Math.min(1,u/q.ramp,left/q.ramp);
  const d=u<q.ramp?q.speed*u*u/(2*q.ramp):left<q.ramp?q.length-q.speed*left*left/(2*q.ramp):q.speed*(u-q.ramp*.5);
  const p=d/q.length;
  return {x:q.x+(q.to-q.x)*p,z:crossing+q.z+(q.endZ-q.z)*p,speed,travel:q.travel+d,
    yaw:Math.atan2(q.to-q.x,q.endZ-q.z),paused:t-q.start>=q.duration};
}
// A fixed overhead sensor quantizes the helmet marker to a 2.5 cm pixel.
// Neither side of the model boundary has access to a person's intended next step.
export function helmet(person){
  return {x:Math.round(person.x*40)/40,z:Math.round(person.z*40)/40};
}
export function features(earlier,now){
  return [now.x/7,(now.z-crossing)/.3,(now.x-earlier.x)/.35];
}
export const leadInput=seconds=>[seconds,seconds*seconds,1];

// The inspector has a private itinerary. Only simulated observations go to
// the predictor. X runs across the floor, Z runs from the belt to the racks.
import {random} from './dynamics.mjs';
export const crossing=-19.2,maxWalk=1.55;
const cache=new Map(),empty=[],parking={x:0,z:-14.31};
const rand=(roll,a,b)=>a+roll()*(b-a);
const distance=(a,b)=>Math.hypot(b.x-a.x,b.z-a.z);
const destination=r=>({x:rand(r,-7,7),z:rand(r,-25,-12.13)});
function free(a,b,obstacles){
  const dx=b.x-a.x,dz=b.z-a.z,den=dx*dx+dz*dz;
  // The parking pad is occupied even before a driver starts a run.
  const u=den?Math.max(0,Math.min(1,((parking.x-a.x)*dx+(parking.z-a.z)*dz)/den)):0;
  if(Math.hypot(a.x+dx*u-parking.x,a.z+dz*u-parking.z)<1.97)return false;
  // The belt housing extends into the unloading end of the floor.
  return [...obstacles,{x:2,z:-12.15},{x:2,z:-12.95}].every(o=>{
    const t=den?Math.max(0,Math.min(1,((o.x-a.x)*dx+(o.z-a.z)*dz)/den)):0;
    return Math.hypot(o.x-a.x-dx*t,o.z-a.z-dz*t)>1.01;
  });
}
function leg(state){
  const {roll:r,boxes,anchor}=state,previous=state.legs.at(-1);
  let from=previous?.to??anchor;
  if(!from){
    do{from=destination(r)}while(!free(from,from,boxes)||Math.hypot(from.x,from.z+14.7)<2.5);
  }
  let to,length=0;
  // Prefer long diagonal walks between inspection points. On a crowded
  // floor choose a shorter clear segment instead of walking through cargo.
  for(let i=0;i<110;i++){
    const b=destination(r),d=distance(from,b);
    if(d<(i<25?4:1)||!free(from,b,boxes))continue;
    if(!previous&&anchor?.away&&i<90&&
       (b.x-from.x)*(from.x-anchor.away.x)+(b.z-from.z)*(from.z-anchor.away.z)<0)continue;
    if(d>length){to=b;length=d}
    if(i>15||Math.abs(b.z-from.z)>2.6&&Math.abs(b.x-from.x)>2.2)break;
  }
  const speed=rand(r,.89,maxWalk),ramp=.43;
  const duration=length?length/speed+ramp:.3,start=previous?.until??0;
  const until=start+duration+rand(r,1,3);
  state.legs.push({from,to:to??from,length,speed,start,duration,ramp,until,
    travel:previous?previous.travel+previous.length:anchor?.travel??0});
}
export function inspector(seed,time,boxes=empty,anchor=null){
  const key=seed+'|'+JSON.stringify([boxes,anchor]);
  let state=cache.get(key);
  if(!state){
    if(cache.size>=40)cache.delete(cache.keys().next().value);
    state={roll:random(Math.imul(seed,351749)+32143+Math.round((anchor?.at??0)*1009)),legs:[],boxes,anchor};
    cache.set(key,state);
  }
  const t=Math.max(0,time-(anchor?.at??-1));
  while(!state.legs.length||state.legs.at(-1).until<t)leg(state);
  const q=state.legs.find(l=>l.until>=t);
  const u=Math.min(t-q.start,q.duration),left=q.duration-u;
  const speed=q.length?q.speed*Math.min(1,u/q.ramp,left/q.ramp):0;
  const d=!q.length?0:u<q.ramp?q.speed*u*u/(2*q.ramp):left<q.ramp?q.length-q.speed*left*left/(2*q.ramp):q.speed*(u-q.ramp*.5);
  const p=q.length?d/q.length:0,dx=q.to.x-q.from.x,dz=q.to.z-q.from.z;
  return {x:q.from.x+dx*p,z:q.from.z+dz*p,speed,travel:q.travel+d,
    yaw:Math.atan2(dx,dz),paused:t-q.start>=q.duration||!q.length};
}
export function helmet(person){
  return {x:Math.round(person.x*40)/40,z:Math.round(person.z*40)/40};
}
export function features(earlier,now){
  return [now.x/7,(now.z-crossing)/7.2,(now.x-earlier.x)/.35,(now.z-earlier.z)/.35];
}
export const leadInput=seconds=>[seconds,seconds*seconds,1];

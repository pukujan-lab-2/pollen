import {Vector3} from 'three';
import {lastClip} from './acoustics.mjs';

const local=new Vector3(),quiet={gain:0,pan:0};
function fade(x,near,far){
  const t=Math.max(0,Math.min(1,(far-x)/(far-near)));
  return t*t*(3-2*t);
}

// The lab has a narrow perspective lens, the fork has a wide lens and
// overhead uses orthographic zoom. Judge distance by the visible span in
// metres at the emitter, so zoom and rotation work in all three views.
export function spatialLevel(camera,point,viewport){
  local.set(point.x,point.y??.88,point.z).applyMatrix4(camera.matrixWorldInverse);
  if(-local.z<camera.near||-local.z>camera.far)return quiet;
  const depth=-local.z,distance=local.length(),m=camera.projectionMatrix.elements;
  const span=2*(camera.isOrthographicCamera?1:depth)/Math.max(m[0],m[5]);
  local.applyMatrix4(camera.projectionMatrix);
  const x=viewport?.crop?(local.x+1)/viewport.crop-1:local.x;
  const edge=Math.max(Math.abs(x),Math.abs(local.y));
  if(!(edge<1))return quiet;
  const level=camera.fov>60?fade(distance,2,16):fade(span,8,camera.isOrthographicCamera?35:46);
  // On wide views favour objects near the center of the camera.
  const gain=level*fade(edge,.73,1)*(viewport?.volume??1);
  const pan=viewport?.width?viewport.center+x*viewport.width:x;
  return {gain,pan:Math.max(-1,Math.min(1,pan))};
}

const transition={impact:'crash',short:'short',drive:'start',lift:'lift',carry:'reverse',lower:'lower',belt:'rollers',park:'park',ready:'unlock',return:'reverse'};
const ballSound={scoop:'place',floor:'bounce',wall:'bounce',rack:'rack',truck:'box',drop:'latch',save:'latch'};
export const bench={x:5.93,z:4.35,y:1.47};
export function pipSource(name,pose){
  if(['printer','printed','print'].includes(name))return bench;
  if(name==='drop')return {x:4.04,z:4.35};
  return pose;
}

// Each room has independent event counters, even with several simultaneous
// trucks. Keep scalar snapshots since the simulation mutates play in place.
export function roomSounds(room,previous,emit,loop){
  const {pose:p,x=0,z=0,seat=false}=room;
  if(!p)return;
  const s=p.play;
  const point=(o,y)=>({x:o.x+x,z:o.z+z,y});
  const motor=seat?null:point(p,1.1);
  const now={phase:p.phase,kicks:s?.kicks,event:s?.serial,impact:s?.lastImpact?.n??0,
    locked:s?.brace>=1,seed:s?.acousticSeed,load:!!p.load,steps:[]};
  if(room.cart)loop('wheels',point(room.cart,.35));
  for(const {worker} of p.walk?.people??[]){
    const step=Math.floor(worker.travel*1.65);
    now.steps[worker.id]=step;
    if(worker.speed>0&&step>previous?.steps[worker.id])emit('step',point(worker,.18));
  }
  if(p.phase==='belt')loop('belt',point({x:2,z:-12.5},.65));
  if(p.walk?.rate!==0&&!s?.recovery&&
    (p.speed!=null?Math.abs(p.speed)>.055:['drive','carry','park','return'].includes(p.phase)))loop('truck',motor);
  if(!previous||previous.seed!==now.seed)return now;
  if(previous.phase!==p.phase&&transition[p.phase])emit(transition[p.phase],motor);
  if(previous.load!==now.load)emit(now.load?'lift':'lower',motor);
  if(!s)return now;
  if(!previous.locked&&now.locked)emit('latch',motor);
  if(s.kicks>previous.kicks&&s.kickAge<.25)emit('kick',point(s.kickPoint??s.ball,.38));
  if(s.serial>previous.event&&s.age<.25&&ballSound[s.event]){
    emit(ballSound[s.event],point(s.ball,s.ball.y));
  }
  const sound=lastClip(s);
  if(sound&&now.impact>previous.impact){
    const hit=s.lastImpact;
    emit('contact',point(hit,hit.kind==='load'?p.h+.32:.35),sound.raw);
  }
  return now;
}

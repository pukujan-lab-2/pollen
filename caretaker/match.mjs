// Home warehouses share one deterministic clock. The server runs the live
// delivery once. Clients reproduce the same steps from a seed and an anchor,
// so spectators never need a stream of ball or joint coordinates.
import {boundaries,distance} from './arena.mjs';
import {workers,playState,advancePlay,feedback} from './play.mjs';
import {pilot,decideCrossing,distanceToTruck} from './crossing.mjs';
import {helmet} from './inspector.mjs';
import {liftPose,aisle,bays} from './fulfillment.mjs';
import {predictWalk} from './walker-model.mjs';
import {forecast} from './flight.mjs';
import {threatToLoad} from './protection.mjs';

const idle={x:0,z:aisle,yaw:0,h:.31,speed:0,phase:'ready'};
const loadAt=p=>['carry','lift'].includes(p.phase)?
  {id:p.parcelId,x:p.cargo[0],z:p.cargo[2],y:p.cargo[1],yaw:p.yaw,height:p.parcelHeight}:null;
const roomOf=new WeakMap();
function room(layout){
  if(!roomOf.has(layout))roomOf.set(layout,boundaries(layout));
  return roomOf.get(layout);
}
function fresh(layout,seed){
  const boxes=layout.debris.map(o=>({...o}));
  const play=playState(room(layout),boxes,idle,seed,layout.crew??4);
  return {boxes,play,helmets:[],samples:[],i:0};
}
const clone=a=>structuredClone(a);
// Parked time is replayed from the last handoff, never from the beginning
// of the lab. A five-minute layout change discards the previous anchor.
const idleCache=new WeakMap();
export function parked(layout,now,anchor){
  const tick=Math.max(0,Math.floor((now-(anchor?.at??layout.since??now))*30+.00001));
  let state=idleCache.get(layout);
  if(!state||state.anchor!==anchor||state.field.i>tick){
    const field=anchor?clone(anchor.field):fresh(layout,layout.epoch);
    idleCache.set(layout,state={anchor,field});
  }
  const f=state.field,r=room(layout);
  while(f.i<tick){
    advancePlay(f.play,r,f.boxes,idle,null,layout.grip,1/30,true);
    f.i++;
  }
  return f;
}
export function deliveryPilot(layout,at,anchor){
  const p=pilot(layout.epoch);
  p.match=true;p.field=clone(parked(layout,at,anchor));
  p.initial={kicks:p.field.play.kicks,spills:p.field.play.spills,saves:p.field.play.saves||0};
  p.field.i=0;
  return p;
}
export function handoff(p,at){
  const {play,boxes}=p.field;
  return {at,field:{play,boxes,i:0,samples:[],helmets:[]}};
}
// Hosts and viewers start the next trial at the dock with the same crew and ball.
export function startDemo(row){
  const {layout,trial,bay,anchor}=row;
  const p=pilot(layout.epoch,0,2.6);
  p.field=anchor?clone(anchor):fresh(layout,layout.epoch+371);
  const lift={trial,started:0,bay,part:bays.find(b=>b.bay===bay).part,demo:true};
  return {p,lift};
}
export function demoTime(row,wall){
  return Math.max(0,(wall-row.start)*.00118);
}
function at(lift,t){
  const p=liftPose(lift,lift.started+t);
  p.parcelHeight=lift.trial.parcel?.height;p.parcelId=lift.trial.parcel?.id;
  return p;
}
function observe(p,r){
  const f=p.field,b=f.play.ball;
  f.humans=workers(f.play).map((w,i)=>{
    const h=f.helmets[i]??=[];
    h.push(helmet(w));if(h.length>5)h.shift();
    return predictWalk(h[0],h[Math.max(0,h.length-3)],h.at(-1));
  });
  // Shared runs use the room's overhead position markers. No kick intent,
  // target, velocity or future position is part of the observation.
  const samples=f.samples;
  if(samples.length&&distance(samples.at(-1),b)>1.5)samples.length=0;
  samples.push({x:b.x,y:b.y,z:b.z});if(samples.length>3)samples.shift();
  f.path=samples.length===3&&distance(samples[0],b)>.03?
    forecast(samples,{...r,boxes:f.boxes.map(({x,z,yaw})=>({x,z,yaw}))}):[];
}
function control(lift,p,r){
  const f=p.field,s=f.play;
  observe(p,r);
  const current=at(lift,p.time);
  f.threat=threatToLoad(f.samples.at(-1),f.path,
    f.humans.map((path,i)=>({point:f.helmets[i].at(-1),path})),
    loadAt(current),dt=>loadAt(at(lift,p.time+p.rate*dt)));
  let decision={rate:1,reason:'clear'};
  for(const [i,path] of f.humans.entries()){
    const q=decideCrossing(lift,p.time,p.rate,f.helmets[i].at(-1),path);
    if(q.rate<decision.rate)decision=q;
    if(!decision.rate)break;
  }
  if(s.recovery>0)return {rate:0,reason:'recover'};
  if(!decision.rate)return decision;
  if(!['carry','drive','park'].includes(current.phase))return decision;
  for(const b of f.path){
    if(b.lead>1.4)break;
    const future=at(lift,p.time+b.lead*decision.rate),load=loadAt(future);
    const danger=load&&b.y+.31>load.y&&b.y<load.y+1.1&&distance(b,load)<1.02;
    const wheel=b.y<2.1&&distance(b,future)<1.22;
    if((danger||wheel)&&distance(current,b)>1.34){
      return {rate:b.lead>.95?.36:0,reason:'ball'};
    }
  }
  return decision;
}
export function advanceMatch(lift,p,seconds,layout){
  const r=room(layout),n=Math.max(0,Math.floor(seconds*30+.00001));
  const f=p.field,s=f.play;
  while(f.i<n){
    if(f.i%3===0){
      const a=control(lift,p,r);
      if(!a.rate&&p.rate)p.stops++;
      if(!a.rate)p.wait++;
      else if(a.rate<1)p.slow++;
      if(a.reason==='guard')p.guard++;
      if(a.reason==='ball')p.ballChecks=(p.ballChecks||0)+1;
      p.checks++;p.reason=a.reason;p.rate=a.rate;p.gap=a.gap??null;
    }
    const before=at(lift,p.time);
    let nextTime=p.time+(s.recovery?0:p.rate/30),pose=at(lift,nextTime);
    if(workers(s).some(w=>distanceToTruck(pose,w)<.19&&distanceToTruck(pose,w)<distanceToTruck(before,w)-.00001)){
      nextTime=p.time;pose=before;p.rate=0;p.reason='guard';
    }
    const dx=pose.x-before.x,dz=pose.z-before.z;
    pose.speed=30*(dx*Math.sin(pose.yaw)+dz*Math.cos(pose.yaw));
    const load=loadAt(pose);
    if(load){
      load.vx=(load.x-before.cargo[0])*30;load.vz=(load.z-before.cargo[2])*30;
      if(!loadAt(before)){p.spillsAtPickup=s.spills;feedback(s,'Protect the load')}
    }
    if(pose.phase==='belt'&&before.phase!=='belt')feedback(s,p.spillsAtPickup===s.spills?'Delivered safely':'Delivered after recovery');
    advancePlay(s,r,f.boxes,pose,load,layout.grip,1/30,true,f.threat);
    p.time=nextTime;f.i++;p.k=Math.floor(f.i/3);
  }
}
function compose(lift,p){
  const pose=at(lift,p.time),f=p.field;
  const people=workers(f.play).map((worker,i)=>({worker,lead:f.humans?.[i]?.[3],forecast:f.humans?.[i]}));
  pose.walk={...people[0],people,rate:p.rate,reason:p.reason};
  pose.play=f.play;pose.floorBoxes=f.boxes;pose.ballPath=f.path;
  return pose;
}
export function homePlayers(){
  let live,blue;
  return (s,now,wall)=>{
    const {layout,lift,simulation:row}=s;
    let yellow,twin;
    if(lift?.pilot?.match){
      const elapsed=Math.max(0,now-lift.started);
      if(!live||live.start!==lift.started||live.last>elapsed){
        live={start:lift.started,p:deliveryPilot(layout,lift.started,s.playAnchor)};
      }
      live.last=elapsed;advanceMatch(lift,live.p,elapsed,layout);
      yellow=compose(lift,live.p);
    }else if(!lift){
      const {play,boxes}=parked(layout,now,s.playAnchor);
      yellow={...idle,play,floorBoxes:boxes,walk:{worker:play.worker,people:workers(play).map(worker=>({worker}))}};
    }
    if(row?.layout){
      if(!blue||blue.start!==row.start)blue={start:row.start,...startDemo(row)};
      advanceMatch(blue.lift,blue.p,demoTime(row,wall),row.layout);
      twin={pose:compose(blue.lift,blue.p),lift:blue.lift,time:blue.p.time,layout:row.layout};
    }
    return {yellow,twin};
  };
}

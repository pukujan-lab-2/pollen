import {predictWalk} from './walker-model.mjs';
import {helmet,inspector,maxWalk} from './inspector.mjs';
import {liftPose,bays} from './fulfillment.mjs';

// Only the inspector generator knows future destinations. This adapter returns
// three past/present observations, never an observation later than t.
export function observations(seed,t,boxes,anchor){
  return [-.4,-.2,0].map(dt=>helmet(inspector(seed,t+dt,boxes,anchor)));
}
export function pilot(seed,offset=0,skip=0,boxes=[],anchor=null){
  return {seed,offset,boxes,anchor,k:0,time:skip,rate:1,wait:0,slow:0,stops:0,checks:0,guard:0};
}
const interval=.1;
const point=(lift,time)=>liftPose(lift,lift.started+time);
export function distanceToTruck(p,w){
  const dx=w.x-p.x,dz=w.z-p.z,c=Math.cos(p.yaw),s=Math.sin(p.yaw);
  const side=Math.abs(dx*c-dz*s)-.68,forward=dx*s+dz*c;
  return Math.hypot(Math.max(0,side),Math.max(0,forward-1.76,-.97-forward))-.37;
}
// Compare cruise and crawl along the remaining curve. An independent
// one-step check also guards the parts of the truck that swing out on turns.
export function decideCrossing(lift,time,rate,observed,future){
  const at=point(lift,time);
  if(['blocked','forecast','ready','impact','short','retry','contact','belt'].includes(at.phase))return {rate:1,reason:'clear'};
  function clearance(speed){
    let gap=Infinity;
    for(const w of future)gap=Math.min(gap,distanceToTruck(point(lift,time+w.lead*speed),w));
    return gap;
  }
  const gap=clearance(1);
  const cautious=gap<.43;
  let speed=cautious?(clearance(.36)<.3?0:.36):Math.min(1,rate+.35);
  const reason=!speed?'yield':speed<1?'slow':'clear';
  if(speed){
    for(const dt of [.05,.1]){
      const next=point(lift,time+dt*speed);
      if(distanceToTruck(next,observed)<.18+maxWalk*dt)return {rate:0,reason:'guard',gap};
    }
  }
  return {rate:speed,reason,gap};
}
const person=(p,t)=>inspector(p.seed,t,p.boxes,p.anchor);
export function relocate(p,t,worker,boxes,away){
  p.boxes=boxes;
  p.anchor={at:t,x:worker.x,z:worker.z,travel:worker.travel,away};
}
function step(lift,p){
  const t=p.offset+p.k*interval;
  const visible=observations(p.seed,t,p.boxes,p.anchor);
  const decision=p.hold?{rate:0,reason:'blocked'}:
    decideCrossing(lift,p.time,p.rate,visible[2],predictWalk(...visible));
  if(!p.hold){
    if(decision.rate===0&&p.rate>0)p.stops++;
    if(decision.rate===0)p.wait++;
    else if(decision.rate<1)p.slow++;
    if(decision.reason==='guard')p.guard++;
    if(decision.gap!=null)p.checks++;
  }
  p.reason=decision.reason;p.rate=decision.rate;p.gap=decision.gap==null?null:+decision.gap.toFixed(2);
  p.time=+(p.time+interval*p.rate).toFixed(4);
  // The simulated pedestrian also avoids walking into a stationary vehicle.
  // This happens after control selection. The driver's inputs stop at t.
  const actualTruck=point(lift,p.time),now=person(p,t),next=person(p,t+interval);
  const endGap=distanceToTruck(actualTruck,next);
  if(endGap<.35&&endGap<distanceToTruck(actualTruck,now)-.000001){
    relocate(p,t,now,p.boxes,{x:actualTruck.x+.39*Math.sin(actualTruck.yaw),z:actualTruck.z+.39*Math.cos(actualTruck.yaw)});
  }
  p.k++;
}
// State fits into the existing checkpoint and the clients can extrapolate
// between snapshots using the same controller and clock. Never skip a decision.
export function advancePilot(lift,p,elapsed){
  const k=Math.max(0,Math.floor((elapsed+1e-6)/interval));
  while(p.k<k)step(lift,p);
}
export function workerFrame(lift,p,elapsed){
  const t=p.offset+elapsed;
  const worker=person(p,t);
  const dt=Math.max(0,Math.min(interval,elapsed-p.k*interval));
  const time=p.time+dt*p.rate;
  const pose=point(lift,time);
  const forecast=predictWalk(...observations(p.seed,t,p.boxes,p.anchor));
  const lead=forecast[3],prior=predictWalk(...observations(p.seed,t-1,p.boxes,p.anchor))[3];
  pose.walk={worker,lead,forecast,reason:p.reason??'clear',stops:p.stops,wait:p.wait/10,
    rate:p.rate,gap:p.gap,checks:p.checks,error:elapsed<1||t-(p.anchor?.at??-10)<1.4?null:Math.hypot(worker.x-prior.x,worker.z-prior.z),
    distance:Math.hypot(pose.x-worker.x,pose.z-worker.z)};
  return {time,lift,pose,p,elapsed};
}
const followers=new WeakMap();
export function deliveryPose(lift,now){
  if(!lift.pilot)return liftPose(lift,now);
  const elapsed=now-lift.started;
  let p=followers.get(lift);
  if(!p||p.k<lift.pilot.k||p.k*.1>elapsed+.0001){
    p={...lift.pilot};followers.set(lift,p);
  }
  advancePilot(lift,p,elapsed);
  return workerFrame(lift,p,elapsed).pose;
}
const tracks=new WeakMap();
export function rehearsal(row,seconds,seed,boxes){
  let state=tracks.get(row);
  if(!state||state.p.seed!==seed||seconds<state.elapsed){
    const lift={trial:row.trial,bay:row.bay,started:0,part:bays.find(b=>b.bay===row.bay).part};
    state={p:pilot(seed,0,2.6,boxes),lift};tracks.set(row,state);
  }
  state.elapsed=seconds;
  advancePilot(state.lift,state.p,seconds);
  return workerFrame(state.lift,state.p,seconds);
}

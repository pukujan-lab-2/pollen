import {predictWalk} from './walker-model.mjs';
import {crossing,helmet,inspector,maxWalk} from './inspector.mjs';
import {liftPose,bays} from './fulfillment.mjs';

// Only the inspector generator knows future destinations. This adapter returns
// three past/present observations, never an observation later than t.
export function observations(seed,t){
  return [-.4,-.2,0].map(dt=>helmet(inspector(seed,t+dt)));
}
export function pilot(seed,offset=0,skip=0){
  return {seed,offset,k:0,time:skip,rate:1,wait:0,slow:0,stops:0,checks:0,guard:0};
}
const interval=.1;
const point=(lift,time)=>liftPose(lift,lift.started+time);
export function distanceToTruck(p,w){
  const dx=w.x-p.x,dz=w.z-p.z,c=Math.cos(p.yaw),s=Math.sin(p.yaw);
  const side=Math.abs(dx*c-dz*s)-.68,forward=dx*s+dz*c;
  return Math.hypot(Math.max(0,side),Math.max(0,forward-1.76,-.97-forward))-.37;
}
// Replan speed on the authorized path. Try cruise and creep against the
// same six forecasts. The unobserved future walk never enters this function.
export function decideCrossing(lift,time,rate,observed,future){
  const at=point(lift,time),lane=lift.trial.lane,dir=Math.cos(at.yaw);
  const ahead=(crossing-at.z)*dir;
  if(!['drive','carry'].includes(at.phase)||Math.abs(dir)<.99999||Math.abs(at.x-lane)>.005||
     ahead<2.5||ahead>5.8||lift.trial.blockedZ!=null)return {rate:1,reason:'clear'};
  function clearance(speed){
    let gap=Infinity;
    for(const w of future){
      const p=point(lift,time+w.lead*speed);
      gap=Math.min(gap,distanceToTruck(p,w));
    }
    return gap;
  }
  const gap=clearance(1);
  // Once committed, proceed through the crossing. Before entry a separate
  // conservative check covers an abrupt turn at the simulated walking speed cap.
  const next=point(lift,time+interval);
  const entry=(crossing-next.z)*dir<=2.5;
  if(entry){
    let exit=.1;
    while(exit<2.7&&(crossing-point(lift,time+exit).z)*dir> -1.75)exit+=.1;
    const limit=1.19+maxWalk*exit;
    if(Math.abs(observed.x-lane)<limit)return {rate:0,reason:'guard',gap};
  }
  if(gap<.52){
    if(ahead<3.1||clearance(.4)<.28)return {rate:0,reason:'yield',gap};
    return {rate:.4,reason:'slow',gap};
  }
  return {rate:entry?1:Math.min(1,rate+.3),reason:'clear',gap};
}
function step(lift,p){
  const t=p.offset+p.k*interval;
  if(p.hold){p.k++;p.rate=0;p.reason='blocked';return}
  const seen=observations(p.seed,t),future=predictWalk(...seen);
  const decision=decideCrossing(lift,p.time,p.rate,seen[2],future);
  if(decision.rate===0&&p.rate>0)p.stops++;
  if(decision.rate===0)p.wait++;
  else if(decision.rate<1)p.slow++;
  if(decision.reason==='guard')p.guard++;
  if(decision.gap!=null)p.checks++;
  p.reason=decision.reason;p.rate=decision.rate;p.gap=decision.gap==null?null:+decision.gap.toFixed(2);
  p.time=+(p.time+interval*p.rate).toFixed(4);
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
  const worker=inspector(p.seed,t);
  const dt=Math.max(0,Math.min(interval,elapsed-p.k*interval));
  const time=p.time+dt*p.rate;
  const pose=point(lift,time);
  const forecast=predictWalk(...observations(p.seed,t));
  const lead=forecast[3],prior=predictWalk(...observations(p.seed,t-1))[3];
  pose.walk={worker,lead,forecast,reason:p.reason??'clear',stops:p.stops,wait:p.wait/10,
    rate:p.rate,gap:p.gap,checks:p.checks,error:elapsed<1?null:Math.hypot(worker.x-prior.x,worker.z-prior.z),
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
export function rehearsal(row,seconds,seed){
  let state=tracks.get(row);
  if(!state||state.p.seed!==seed||seconds<state.elapsed){
    const lift={trial:row.trial,bay:row.bay,started:0,part:bays.find(b=>b.bay===row.bay).part};
    state={p:pilot(seed,0,2.6),lift};tracks.set(row,state);
  }
  state.elapsed=seconds;
  advancePilot(state.lift,state.p,seconds);
  return workerFrame(state.lift,state.p,seconds);
}

import {distanceToTruck,pilot,relocate,advancePilot,rehearsal,workerFrame} from './crossing.mjs';
import {aisle,turnZ,pathPoint} from './fulfillment.mjs';

export const barrier=(z=-18.1)=>Array.from({length:7},(_,i)=>({x:(i-3)*1.95,z,yaw:0}));
// The controller can change lanes on either apron. Don't execute a turn
// inside the crossing, alongside a carton or with forks inside a shelf.
export function apron(pose){
  const {phase,z}=pose;
  if(['forecast','blocked','ready'].includes(phase)||phase==='drive'&&z>=-15.76)return 'out';
  if(phase==='carry'&&z<=-22.86)return 'back';
  return null;
}
export function canPlace(frame,boxes){
  if(!frame)return true;
  const {pose,lift}=frame,w=pose.walk.worker;
  for(const o of boxes){
    if(frame.p.boxes?.some(b=>b.x===o.x&&b.z===o.z&&b.yaw===o.yaw))continue;
    if(distanceToTruck(pose,o)<.42||Math.hypot(w.x-o.x,w.z-o.z)<1.02)return false;
    if(apron(pose)||pose.z<turnZ||pose.z>aisle)continue;
    // A lane change needs a clear turning area. Guard only the remaining
    // section of this curve, allowing edits behind the moving vehicle.
    const outbound=pose.phase==='drive';
    if(outbound?o.z>pose.z+1.9:o.z<pose.z-1.9)continue;
    const end=outbound?turnZ:aisle;
    const count=Math.ceil(Math.abs(end-pose.z)*4);
    for(let i=1;i<=count;i++){
      const z=pose.z+(end-pose.z)*i/count;
      if(Math.abs(o.z-z)>2.7)continue;
      const path=pathPoint(lift.trial,z);
      if(distanceToTruck({x:path.x,z,yaw:path.angle+(outbound?Math.PI:0)},o)<.42)return false;
    }
  }
  return true;
}
export function privateDrive(frame){
  const state={lift:frame.lift,p:{...frame.p},elapsed:frame.elapsed,changes:0};
  let current=frame,pending;
  function update(){
    current=workerFrame(state.lift,state.p,state.elapsed);
    current.pending=!!pending;current.changes=state.changes;
    return current;
  }
  function change(row,boxes){
    const r=current.pose;
    if(boxes)relocate(state.p,state.p.offset+state.elapsed,r.walk.worker,boxes);
    if(!apron(r)){pending={row};current.pending=true;return}
    pending=null;
    if(!row){
      state.p.hold=true;state.p.reason='blocked';state.p.rate=0;state.p.time=current.time;
      state.p.offset+=state.elapsed;state.p.k=0;state.elapsed=0;
      return update();
    }
    const trial=row.trial;
    const old=state.p;
    const keep=!old.hold&&r.phase!=='ready'&&state.lift.trial.number===trial.number&&state.lift.trial.bend===trial.bend&&
      state.lift.trial.outcome==='aligned'&&Math.abs(state.lift.trial.lane-trial.lane)<.00001;
    if(!keep){
      state.changes++;
      state.p={...pilot(old.seed,old.offset+state.elapsed,0,old.boxes,old.anchor),stops:old.stops,wait:old.wait,checks:old.checks};
      state.elapsed=0;
      state.lift={...state.lift,trial,resume:r};
    }
    return update();
  }
  return {
    change,get frame(){return current},
    step(dt){
      state.elapsed+=dt;
      advancePilot(state.lift,state.p,state.elapsed);
      update();
      if(pending&&apron(current.pose))change(pending.row);
      return current;
    }
  };
}
export function launchTrial(page,row,seconds){
  // A completely blocked copy has no authorized path, even in the overview.
  const f=rehearsal(row,page.book.best?seconds:0,page.layout.epoch,page.layout.debris);
  if(!page.book.best){
    const p={...f.p,hold:true,rate:0,reason:'blocked',offset:seconds};
    return workerFrame(f.lift,p,0);
  }
  return f;
}

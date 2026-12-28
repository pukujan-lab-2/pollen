import {pilot,advancePilot,rehearsal,workerFrame} from './crossing.mjs';
import {aisle} from './fulfillment.mjs';

export const barrier=()=>Array.from({length:7},(_,i)=>({x:(i-3)*1.95,z:-18.1,yaw:0}));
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
  const {pose,lift}=frame;
  if(apron(pose)||pose.z<-24||pose.z>aisle)return true;
  // Keep the space claimed by a moving vehicle until it clears the crossing.
  if(pose.phase==='drive'&&pose.z< -20.4||pose.phase==='carry'&&pose.z> -15.95)return true;
  const lane=lift.trial.lane;
  return boxes.every(o=>Math.abs(o.x-lane)>=.67+.45*Math.abs(Math.cos(o.yaw))+.414*Math.abs(Math.sin(o.yaw))+.16);
}
export function privateDrive(frame){
  const state={lift:frame.lift,p:{...frame.p},elapsed:frame.elapsed,changes:0};
  let current=frame,pending;
  function update(){
    current=workerFrame(state.lift,state.p,state.elapsed);
    current.pending=!!pending;current.changes=state.changes;
    return current;
  }
  function change(row){
    const r=current.pose;
    if(!apron(r)){pending={row};current.pending=true;return}
    pending=null;
    if(!row){
      state.p.hold=true;state.p.reason='blocked';state.p.rate=0;state.p.time=current.time;
      state.p.offset+=state.elapsed;state.p.k=0;state.elapsed=0;
      return update();
    }
    const trial=row.trial;
    const old=state.p;
    const keep=!old.hold&&r.phase!=='ready'&&state.lift.trial.number===trial.number&&
      state.lift.trial.outcome==='aligned'&&Math.abs(state.lift.trial.lane-trial.lane)<.00001;
    if(!keep){
      state.changes++;
      state.p={...pilot(old.seed,old.offset+state.elapsed),stops:old.stops,wait:old.wait,checks:old.checks};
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
  const f=rehearsal(row,page.book.best?seconds:0,page.layout.epoch);
  if(!page.book.best){
    const p={...f.p,hold:true,rate:0,reason:'blocked',offset:seconds};
    return workerFrame(f.lift,p,0);
  }
  return f;
}

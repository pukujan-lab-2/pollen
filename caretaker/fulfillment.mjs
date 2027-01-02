// All routes are relative to their own warehouse. World coordinates are only
// used in the renderer. Each local unit is a metre. The forks face +Z at rest.
import {reach} from './slots.mjs';
export {reach};
import {parts} from './grid.mjs';
import {advance,duration} from './dynamics.mjs';
export const bays=parts.map((part,i)=>({part,bay:'ABCD'[i],x:[-6,-3,3,6][i]}));
export const pickup=[2,-10],aisle=-14.7,shelfZ=-17.55,beltZ=-12.35,hatchZ=-10.82;
export const deepZ=-26.95,turnZ=-23.65;
export const labels={
  queued:'Waiting for a free truck',assigned:'Collecting the pallet',carrying:'On the way',
  unloading:'Clearing the shelf',offline:'Warehouse disconnected',
  forecast:'Testing the approach',align:'Lining up the forks',contact:'Checking alignment',insert:'Sliding under the box',
  impact:'Forklift cooling down',short:'Backing up to retry',retry:'Scanning again',
  drive:'Driving to the shelf',lift:'Lifting the box',carry:'Taking it to the belt',
  lower:'Lowering the forks',belt:'Sending the box through',park:'Parking the forklift',ready:'Ready for pickup'
};
const routes=new WeakMap();
export function dockingPoint(bay,trial,offset=[0,0,0]){
  const slot=bays.find(b=>b.bay===bay);
  const a=(trial?.angle??0)*Math.PI/180;
  const px=trial?.faceX??trial?.rackX??slot.x*(trial?.width??100)/100;
  const pz=trial?.rackX==null?shelfZ:trial.faceZ??deepZ;
  const d=(trial?2.16:reach)+offset[1]/100;
  return {x:px+Math.cos(a)*offset[0]/100+Math.sin(a)*d,z:pz+Math.cos(a)*d-Math.sin(a)*offset[0]/100,
    yaw:Math.sign(px)*Math.PI+a,h:((trial?.height??31)+offset[2])/100};
}
export const strip=aisle-turnZ;
export const dockX=q=>(q.faceX??q.rackX)+(turnZ-(q.faceZ??deepZ))*Math.tan(q.angle*Math.PI/180);
export const curve=t=>t*t*(3-2*t);
export function pathPoint(q,z){
  const t=Math.max(0,Math.min(1,(aisle-z)/strip)),bend=q.bend??0;
  return {x:q.lane+bend*curve(t),angle:-Math.atan(6*t*(1-t)*bend/strip)};
}
export function waypoints(q){
  const points=[[0,aisle],[q.lane,aisle]];
  for(let i=1;i<=12;i++){
    const z=aisle-strip*i/12;
    points.push([pathPoint(q,z).x,z]);
  }
  return [...points,[dockX(q),turnZ],[q.faceX??q.rackX,q.faceZ??deepZ]];
}
function route(lift){
  const {bay,trial}=lift;
  const prior=routes.get(lift);
  if(prior&&prior.trial===trial&&prior.outcome===trial?.outcome)return prior;
  const {x,h}=dockingPoint(bay,trial);
  const face=Math.sign(x)*Math.PI/2,back=face*2,towardBelt=Math.sign(2-x)*Math.PI/2;
  let pose={x:0,z:aisle,yaw:0,h:.31,t:0,travel:0};
  // A private replan starts at the rendered transform. Use the empty
  // staging strip for lane changes and leave a carried carton on the forks.
  const r=lift.resume,loaded=r?.phase==='carry';
  if(r)for(const key of ['x','z','yaw','h','travel'])pose[key]=r[key];
  const frames=[];
  function add(phase,duration,patch={},reverse=false){
    const next={...pose,...patch};
    next.t=+(pose.t+duration).toFixed(3);
    next.travel+=Math.hypot(next.x-pose.x,next.z-pose.z)*(reverse?-1:1);
    frames.push({from:pose,to:next,phase});pose=next;
  }
  if(r)add(loaded?'carry':'drive',.32);
  else if(trial)add('forecast',2.6);
  const lane=trial?.lane,detour=lane!=null;
  const exit=lane+(trial?.bend??0),passTime=1+Math.abs(trial?.bend??0)*.024;
  const head=detour?dockingPoint(bay,trial,[0,(reach-2.16)*100,0]):{x,z:shelfZ+reach,h};
  // Turn on the apron, follow the selected steering curve and rotate
  // into the rack only after the rear wheels have passed the last carton.
  if(loaded){
    if(Math.abs(pose.z-turnZ)>.001){
      const targetX=pose.z<turnZ?dockX(trial):pose.x;
      add('carry',Math.max(.35,Math.abs(pose.z-turnZ)*.65),{x:targetX,z:turnZ},true);
    }
    add('carry',.54,{yaw:Math.sign(exit-pose.x)*Math.PI/2});
    add('carry',Math.max(.26,Math.abs(pose.x-exit)/3),{x:exit});
  }else if(detour){
    if(r&&pose.z<aisle)add('drive',Math.max(.36,aisle-pose.z),{z:aisle},true);
    const alignX=dockX(trial),a=Math.sign(lane-pose.x)*Math.PI/2;
    add('drive',.48,{yaw:a});
    add('drive',Math.max(.35,Math.abs(lane-pose.x)/trial.motor.speed),{x:lane});
    add('drive',.46,{yaw:Math.sign(lane)*Math.PI});
    add('drive',3.15*passTime,{z:turnZ,x:exit});
    add('drive',.48,{yaw:Math.sign(alignX-exit)*Math.PI/2});
    add('drive',Math.max(.28,Math.abs(alignX-exit)/3.1),{x:alignX});
    add('drive',.56,{yaw:head.yaw});
  }else{
  add('drive',.6,{yaw:face});
  add('drive',Math.abs(x)/3.2,{x});
  add('drive',.6,{yaw:back});
  }
  if(!loaded&&trial){
    add('drive',1.2,dockingPoint(bay,trial,trial.sim.start));
    add('align',duration,dockingPoint(bay,trial,trial.actual??trial.sim.start));
    add('contact',.15);
  }else if(!loaded)add('drive',1.2,{z:shelfZ+reach});
  const contact=pose.t-.15,failed=trial?.outcome==='impact'||trial?.outcome==='short';
  if(failed){
    add(trial.outcome,trial.outcome==='impact'?30:2);
  }else if(!trial||trial.outcome==='aligned'){
    if(!loaded){
      if(trial)add('insert',.88,head);
      add('lift',.9,{h:trial?h+(trial.fit?.lift??.19):.92});
      if(detour){
        const alignX=dockX(trial);
        add('carry',.94,{x:alignX,z:turnZ},true);
        add('carry',.54,{yaw:Math.sign(exit-alignX)*Math.PI/2,h:.81});
        add('carry',Math.max(.26,Math.abs(alignX-exit)/3),{x:exit});
      }
    }
    if(detour){
      add('carry',.54,{yaw:0});
      add('carry',3.35*passTime,{z:aisle,x:lane});
      add('carry',.5,{yaw:Math.sign(2-lane)*Math.PI/2});
      add('carry',Math.max(.26,Math.abs(2-lane)/3),{x:2});
    }else{
    add('carry',1.05,{z:aisle},true);
    add('carry',.65,{yaw:towardBelt});
    add('carry',Math.abs(2-x)/3.2,{x:2});
    }
    add('carry',.65,{yaw:0});
    add('carry',.85,{z:beltZ-reach});
    add('lower',.7,{h:.62});
    add('lower',.92,{z:aisle},true);
    add('belt',1.4,{h:.31});
    add('park',.55,{yaw:-Math.PI/2});
    add('park',1,{x:0});
    add('park',.55,{yaw:0});
  }
  const crossing=frames.find(f=>f.phase==='drive'&&f.from.z===aisle&&f.to.z===turnZ);
  const plan={frames,trial,contact,crossing,end:pose.t,outcome:trial?.outcome,final:failed?'retry':trial&&!trial.outcome?'contact':'ready'};
  routes.set(lift,plan);return plan;
}
export function timing(lift){
  const {contact,end}=route(lift);
  return {contact,end};
}
export function liftPose(lift,now){
  const {frames,final,contact,crossing}=route(lift),elapsed=Math.max(0,now-lift.started),q=lift.trial;
  // The blue stress-test truck backs out along the actual approach curve.
  // Only its drive runs in reverse. The crew and ball keep moving forward.
  if(lift.demo&&q?.outcome==='impact'&&elapsed>=contact+3.1){
    const back=contact-(elapsed-contact-3.1);
    const p=liftPose(lift,lift.started+Math.max(2.6,back));
    return {...p,phase:back>2.6?'return':'ready',progress:1,remaining:0};
  }
  const segment=frames.find(f=>elapsed+1e-6<f.to.t);
  const {from,to}=segment??frames.at(-1),phase=segment?.phase??final;
  const t=segment?(elapsed-from.t)/(to.t-from.t):1;
  // Meet the physical approach with forward velocity instead of a full stop.
  const k=t*t*(3-2*t),lerp=key=>from[key]+k*(to[key]-from[key]);
  let x=lerp('x'),z=lerp('z'),yaw=from.yaw+k*Math.atan2(Math.sin(to.yaw-from.yaw),Math.cos(to.yaw-from.yaw)),h=lerp('h');
  if(q?.bend&&((from.z===aisle&&to.z===turnZ)||(from.z===turnZ&&to.z===aisle))){
    const path=pathPoint(q,z);
    x=path.x;yaw+=path.angle;
  }
  if(q&&phase==='drive'&&to.z!==aisle&&q.lane==null)z+=q.sim.speed/100*(to.t-from.t)*t*t*(1-t);
  if(phase==='align')({x,z,h}=dockingPoint(lift.bay,q,advance(q.sim,q.action,t)));
  const onForks=phase==='lift'||phase==='carry'||phase==='lower'&&to.z===from.z;
  const belt=phase==='ready'||phase==='park'?1:phase==='belt'?k:0;
  const shelf=dockingPoint(lift.bay,q);
  // A failed trial stops at the obstacle instead of driving through it.
  const blockedZ=q?.blockedZ==null?null:Math.max(turnZ,q.blockedZ);
  if(!lift.resume&&blockedZ!=null&&phase!=='forecast'&&
    (blockedZ===aisle||phase==='drive'&&z<=blockedZ||crossing&&elapsed>=crossing.to.t)){
    const stop=blockedZ===aisle?{x:0,angle:-Math.PI}:pathPoint(q,blockedZ);
    return {x:stop.x,z:blockedZ,yaw:Math.PI+stop.angle,h:.31,travel:0,phase:'blocked',belt:0,
      cargo:[q.faceX??q.rackX,shelf.h,q.faceZ??deepZ],remaining:0,progress:1};
  }
  const cargo=['drive','forecast','align','contact','insert','impact','short','retry'].includes(phase)?[q?.faceX??q?.rackX??shelf.x,shelf.h,q?.rackX==null?shelfZ:q.faceZ??deepZ]:
    onForks?[x+reach*Math.sin(yaw),h,z+reach*Math.cos(yaw)]:[2,.62,beltZ+(hatchZ-beltZ)*belt];
  return {x,z,yaw,h,travel:lerp('travel'),cargo,phase,belt,remaining:to.t-elapsed,progress:t};
}

export const trialSeconds=22;
// Keep the best route visible while cycling the nine alternatives.
export function visibleRoutes(best,group,prior){
  const routes=Array.from({length:10},(_,i)=>i+1).filter(n=>n!==best);
  if(!best)return Array.from({length:4},(_,i)=>(group-1+i)%10+1);
  // Keep the former winner beside the new one in the first group.
  const previous=routes.indexOf(prior);
  if(previous>0)routes.unshift(...routes.splice(previous,1));
  const start=(group-1)*3/4;
  return [best,...routes.slice(start,start+3)];
}
const playbackLifts=new WeakMap();
export function playback(row,seconds){
  let lift=playbackLifts.get(row);
  if(!lift){lift={trial:row.trial,bay:row.bay,started:0,part:bays.find(b=>b.bay===row.bay).part};playbackLifts.set(row,lift)}
  const p=Math.min(1,Math.max(0,seconds/trialSeconds));
  const end=row.trial.blockedZ!=null?3.54+Math.max(.35,Math.abs(row.trial.lane)/row.trial.motor.speed)+3.15:row.reason==='impact'||row.reason==='short'?row.contact+.9:row.seconds;
  const time=2.6+Math.min(1,p*(row.trial.blockedZ!=null?1.55:1.15))*(end-2.6);
  return {lift,time,pose:liftPose(lift,time),path:waypoints(row.trial)};
}

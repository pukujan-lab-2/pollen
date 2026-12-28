// All routes are relative to their own warehouse. World coordinates are only
// used in the renderer. Each local unit is a metre. The forks face +Z at rest.
import {parts} from './grid.mjs';
import {advance,duration} from './dynamics.mjs';
export const bays=parts.map((part,i)=>({part,bay:'ABCD'[i],x:[-6,-3,3,6][i]}));
export const pickup=[2,-10],aisle=-14.7,shelfZ=-17.55,beltZ=-12.35,hatchZ=-10.82,reach=1.2;
export const labels={
  forecast:'Testing the approach',align:'Lining up the forks',contact:'Checking alignment',insert:'Sliding under the box',
  impact:'Forklift cooling down',short:'Backing up to retry',retry:'Scanning again',
  drive:'Driving to the shelf',lift:'Lifting the box',carry:'Taking it to the belt',
  lower:'Lowering the forks',belt:'Sending the box through',park:'Parking the forklift',ready:'Ready for pickup'
};
const routes=new WeakMap();
export function dockingPoint(bay,trial,offset=[0,0,0]){
  const slot=bays.find(b=>b.bay===bay);
  return {x:slot.x*(trial?.width??100)/100+offset[0]/100,z:shelfZ+(trial?2.16:reach)+offset[1]/100,
    yaw:Math.sign(slot.x)*Math.PI,h:((trial?.height??31)+offset[2])/100};
}
function route(lift){
  const {bay,trial}=lift;
  const prior=routes.get(lift);
  if(prior&&prior.trial===trial&&prior.outcome===trial?.outcome)return prior;
  const {x,h}=dockingPoint(bay,trial);
  const face=Math.sign(x)*Math.PI/2,back=face*2,towardBelt=Math.sign(2-x)*Math.PI/2;
  let pose={x:0,z:aisle,yaw:0,h:.31,t:0,travel:0};
  const frames=[];
  function add(phase,duration,patch={},reverse=false){
    const next={...pose,...patch};
    next.t=+(pose.t+duration).toFixed(3);
    next.travel+=Math.hypot(next.x-pose.x,next.z-pose.z)*(reverse?-1:1);
    frames.push({from:pose,to:next,phase});pose=next;
  }
  if(trial)add('forecast',2.6);
  add('drive',.6,{yaw:face});
  add('drive',Math.abs(x)/3.2,{x});
  add('drive',.6,{yaw:back});
  if(trial){
    add('drive',1.2,dockingPoint(bay,trial,trial.sim.start));
    add('align',duration,dockingPoint(bay,trial,trial.actual??trial.sim.start));
    add('contact',.15);
  }else add('drive',1.2,{z:shelfZ+reach});
  const contact=pose.t-.15,failed=trial?.outcome==='impact'||trial?.outcome==='short';
  if(failed){
    add(trial.outcome,trial.outcome==='impact'?30:2);
  }else if(!trial||trial.outcome==='aligned'){
    if(trial)add('insert',.88,{x,z:shelfZ+reach,h});
    add('lift',.9,{h:trial?h+.19:.92,x,z:shelfZ+reach});
    add('carry',1.05,{z:aisle},true);
    add('carry',.65,{yaw:towardBelt});
    add('carry',Math.abs(2-x)/3.2,{x:2});
    add('carry',.65,{yaw:0});
    add('carry',.85,{z:beltZ-reach});
    add('lower',.7,{h:.62});
    add('lower',.92,{z:aisle},true);
    add('belt',1.4,{h:.31});
    add('park',.55,{yaw:-Math.PI/2});
    add('park',1,{x:0});
    add('park',.55,{yaw:0});
  }
  const plan={frames,trial,contact,end:pose.t,outcome:trial?.outcome,final:failed?'retry':trial&&!trial.outcome?'contact':'ready'};
  routes.set(lift,plan);return plan;
}
export function timing(lift){
  const {contact,end}=route(lift);
  return {contact,end};
}
export function liftPose(lift,now){
  const {frames,final}=route(lift),elapsed=Math.max(0,now-lift.started),q=lift.trial;
  const segment=frames.find(f=>elapsed+1e-6<f.to.t);
  const {from,to}=segment??frames.at(-1),phase=segment?.phase??final;
  const t=segment?(elapsed-from.t)/(to.t-from.t):1;
  // Meet the physical approach with forward velocity instead of a full stop.
  const k=t*t*(3-2*t),lerp=key=>from[key]+k*(to[key]-from[key]);
  let x=lerp('x'),z=lerp('z'),yaw=from.yaw+k*Math.atan2(Math.sin(to.yaw-from.yaw),Math.cos(to.yaw-from.yaw)),h=lerp('h');
  if(q&&phase==='drive'&&to.z!==aisle)z+=q.sim.speed/100*(to.t-from.t)*t*t*(1-t);
  if(phase==='align')({x,z,h}=dockingPoint(lift.bay,q,advance(q.sim,q.action,t)));
  const onForks=phase==='lift'||phase==='carry'||phase==='lower'&&to.z===from.z;
  const belt=phase==='ready'||phase==='park'?1:phase==='belt'?k:0;
  const shelf=dockingPoint(lift.bay,q);
  const cargo=['drive','forecast','align','contact','insert','impact','short','retry'].includes(phase)?[shelf.x,shelf.h,shelfZ]:
    onForks?[x+reach*Math.sin(yaw),h,z+reach*Math.cos(yaw)]:[2,.62,beltZ+(hatchZ-beltZ)*belt];
  return {x,z,yaw,h,travel:lerp('travel'),cargo,phase,belt,remaining:to.t-elapsed,progress:t};
}

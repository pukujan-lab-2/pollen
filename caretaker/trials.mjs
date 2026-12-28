import weights from './aisle-weights.mjs';
import {predictor} from './forecaster.mjs';
import {scan,coast,motorInput,shiftFor,layoutPeriod} from './dynamics.mjs';
import {aisle,turnZ,strip,dockX,pathPoint,bays,timing,trialSeconds,liftPose,visibleRoutes} from './fulfillment.mjs';
import {across,dispatchSlot} from './slots.mjs';
import {lock,measure} from './dispatch.mjs';
const aislePredictor=predictor(weights);
export const routeModel='aisle-jepa-2',margin=.16;
export {shiftFor,layoutPeriod};
export const aisleForecast=(box,motor)=>{
  const obs=scan(box);
  return aislePredictor(obs,obs)(motorInput(motor));
};
// Half-width of the truck (including its wheels and cargo) plus the
// projected half-width of the rotated carton. A negative gap means overlap.
export const boxSpan=a=>.45*Math.abs(Math.cos(a))+.414*Math.abs(Math.sin(a));
// Compare the swept width of both directions of travel (with forks) to
// each oriented carton. The same curve is used for the path, mast and map.
// Samples are precomputed in the local frame of a braking point.
const turns=[0,1.32,-1.32,2.65,-2.65];
const shapes=new Map();
function profile(bend){
  if(shapes.has(bend))return shapes.get(bend);
  const samples=Array.from({length:39},(_,i)=>{
    const z=aisle-strip*i/38,p=pathPoint({lane:0,bend},z);
    return {z,x:p.x,c:Math.cos(p.angle),s:Math.sin(p.angle)};
  });
  shapes.set(bend,samples);return samples;
}
const round=x=>Math.round(x*1000)/1000;
function gapAt(dx,z,yaw,lane,bend=0,dock){
  const a=Math.cos(yaw),b=Math.sin(yaw);
  const sx=.45*Math.abs(a)+.414*Math.abs(b),sz=.45*Math.abs(b)+.414*Math.abs(a);
  let gap=Infinity;
  for(const u of profile(bend)){
    const x=dx-u.x,d=z-u.z;
    if(Math.abs(d)>3+gap)continue;
    const c=Math.abs(a*u.c+b*u.s),s=Math.abs(b*u.c-a*u.s);
    const side=Math.abs(x*u.c-d*u.s)-.67-.45*c-.414*s;
    const forward=Math.abs(x*u.s+d*u.c)-1.78-.45*s-.414*c;
    gap=Math.min(gap,Math.max(side,forward));
  }
  // Turns and sideways transfers on either apron sweep a wider footprint.
  if(z>aisle-2.9||z<turnZ+2.9){
    const x=dx+lane,far=z<turnZ+2.9;
    const depth=Math.abs(z-(far?turnZ:aisle));
    const corner=far?lane+bend:lane;
    const other=far?(dock??corner):0;
    const lo=Math.min(corner,other,far?other:2),hi=Math.max(corner,other,far?other:2);
    gap=Math.min(gap,Math.hypot(x-corner,depth)-2.49,Math.hypot(x-other,depth)-2.49,
      Math.max(depth-.68-sz,Math.max(lo-x,x-hi)-1.79-sx));
    if(!far)gap=Math.min(gap,Math.hypot(x-2,depth)-2.49);
  }
  return gap;
}
export function clearance(layout,lane,bend=0,q){
  const dock=q?dockX(q):undefined;
  const gaps=layout.debris.map(o=>gapAt(o.x-lane,o.z,o.yaw,lane,bend,dock));
  const gap=Math.min(...gaps),nearest=gaps.indexOf(gap);
  const wall=layout.width*.0813-Math.max(Math.abs(lane),Math.abs(lane+bend))-1.82-.14;
  return {gap,nearest,wall};
}
function plan(layout,bay,i,roundNo,alignments=[]){
  const scans=layout.debris.map(o=>{const obs=scan(o);return aislePredictor(obs,obs)});
  const speed=(roundNo?1:1.25+.21*(i%4)),brake=2.4+.55*((i+roundNo)%4);
  const sign=i<5?-1:1;
  const target=(i-4.5)*1.21*(roundNo?.95:1);
  const approach=roundNo||i%3===1?1:0;
  const q=alignments[approach]??=lock(layout,bay,approach),dock=dockX(q);
  let best;
  for(let j=-4;j<=4;j++){
    const lane=target+j*.085;
    const motor={speed,brake,brakeAt:lane-sign*speed**2/(2*brake)};
    if(Math.sign(motor.brakeAt)!==sign)continue;
    const offsets=scans.map(run=>run(motorInput(motor)));
    // The predictor estimates the post-braking ranges. The planner compares
    // steering curves against those predictions without seeing the floor grip.
    for(const bend of turns){
      if(Math.abs(lane+bend)>layout.width*.0813-2.23)continue;
      let predicted=Infinity;
      for(const [dx,dz,yaw] of offsets)predicted=Math.min(predicted,gapAt(dx,dz-19.2,yaw,lane,bend,dock));
      const score=Math.min(.72,predicted)-.008*Math.abs(j)-.06*Math.abs(bend);
      if(!best||score>best.score)best={motor,predicted,score,bend};
    }
  }
  return {...q,motor:best.motor,bend:best.bend,number:i+1,routeModel,round:roundNo,predictedGap:round(best.predicted)};
}
export function testRoute(layout,bay,spec){
  const lane=coast(spec.motor,layout.grip);
  const {gap,nearest,wall}=clearance(layout,lane,spec.bend,spec);
  const q={...spec,lane,gap:round(gap),nearest};
  for(const key of ['actual','outcome','error','blockedZ'])delete q[key];
  const blocked=gap<margin||wall<margin;
  if(blocked)q.blockedZ=Math.min(aisle,layout.debris[nearest].z+2.54);
  const lift={part:bays.find(b=>b.bay===bay).part,bay,trial:q,started:0};
  let reason;
  if(blocked)reason=wall<margin?'wall':gap<0?'blocked':'tight';
  else {
    Object.assign(q,measure(q));
    reason=q.outcome;
  }
  const {end,contact}=timing(lift);
  const finish=liftPose(lift,end+.01);
  const parked=finish.phase==='ready'&&finish.belt===1&&Math.abs(finish.x)<.001;
  const safe=!blocked&&parked&&q.outcome==='aligned'&&q.predictedGap>=margin;
  if(parked&&q.predictedGap<margin)reason='caution';
  return {trial:q,reason,safe,seconds:round(end),contact};
}
export function batch(layout,bay,roundNo=0){
  const alignments=[];
  const plans=Array.from({length:10},(_,i)=>plan(layout,bay,i,roundNo,alignments));
  const runs=plans.map(p=>testRoute(layout,bay,p));
  const passed=runs.filter(r=>r.safe).sort((a,b)=>a.seconds-b.seconds||b.trial.gap-a.trial.gap);
  if(!passed.length&&roundNo<2)return batch(layout,bay,roundNo+1);
  return {epoch:layout.epoch,bay,round:roundNo,runs,passed:passed.length,best:passed[0]?.trial.number??null};
}
const cache=new WeakMap();
export function book(layout,bay){
  let pages=cache.get(layout);
  if(!pages){pages=new Map();cache.set(layout,pages)}
  if(!pages.has(bay))pages.set(bay,batch(layout,bay));
  return pages.get(bay);
}
// Automatic layouts keep a route to each bay where possible. A viewer's
// private edit is never rerolled, including a completely blocked floor.
export function sharedShift(epoch){
  let best,score=-1;
  for(let i=0;i<96;i++){
    const layout=shiftFor(epoch,i);
    const depths=layout.debris.map(b=>b.z);
    if(i<80&&Math.max(...depths)-Math.min(...depths)<6.5)continue;
    // Reject an obstructed turning point before evaluating all forty
    // routes. Every route to that rack must use this exact turning point.
    if(best&&layout.rackX.some((rackX,k)=>{
      const angle=layout.angle[k],u=across(dispatchSlot(layout.epoch,k));
      const x=dockX({rackX,angle})+u/Math.cos(angle*Math.PI/180);
      return layout.debris.some(b=>Math.hypot(x-b.x,turnZ-b.z)<2.49+margin);
    }))continue;
    const open=bays.filter(({bay})=>book(layout,bay).best).length;
    if(open>score){best=layout;score=open}
    if(open===4)break;
  }
  return best??shiftFor(epoch);
}
export function optionsFor(layout,bay){
  return book(layout,bay).runs.filter(r=>r.safe).sort((a,b)=>a.seconds-b.seconds||b.trial.gap-a.trial.gap).map(r=>({
    id:r.trial.number,seconds:+r.seconds.toFixed(2),clearanceCm:Math.round(r.trial.gap*100),
    predictedCm:Math.round(r.trial.predictedGap*100)
  }));
}
export function authorize(layout,bay,id,epoch){
  if(epoch!==layout.epoch)throw Error('Warehouse changed. Scan again.');
  const page=book(layout,bay),row=page.runs.find(r=>r.trial.number===id);
  if(!row?.safe||page.best!==id)throw Error('Select the quickest safe route');
  const checked=testRoute(layout,bay,plan(layout,bay,id-1,page.round));
  if(!checked.safe)throw Error('Route failed its final check');
  const {actual,outcome,error,...trial}=checked.trial;
  return trial;
}
// Keep replay clocks in step on different devices without sending positions.
export function activeRun(layout,ms){
  if(!layout.debris)return null;
  const since=layout.changed??layout.epoch*layoutPeriod;
  const k=Math.max(0,Math.floor((ms-since-5000)/1000/trialSeconds));
  const bay='ABCD'[Math.floor(k/3)%4],number=(k%3)*4+1;
  const page=book(layout,bay),active=visibleRoutes(page.best,number)[1],row=page.runs[active-1];
  return {bay,number:active,group:number,passed:page.passed,best:page.best,start:since+5000+k*trialSeconds*1000,...row};
}

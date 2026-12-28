import weights from './aisle-weights.mjs';
import {predictor} from './forecaster.mjs';
import {scan,coast,motorInput,shiftFor,layoutPeriod} from './dynamics.mjs';
import {bays,timing,trialSeconds,liftPose,visibleRoutes} from './fulfillment.mjs';
import {lock,measure} from './dispatch.mjs';
const aislePredictor=predictor(weights);
export const routeModel='aisle-jepa-1',margin=.16;
export {shiftFor,layoutPeriod};
export const aisleForecast=(box,motor)=>{
  const obs=scan(box);
  return aislePredictor(obs,obs)(motorInput(motor));
};
// Half-width of the truck (including its wheels and cargo) plus the
// projected half-width of the rotated carton. A negative gap means overlap.
export const boxSpan=a=>.45*Math.abs(Math.cos(a))+.414*Math.abs(Math.sin(a));
const separation=(dx,yaw)=>Math.abs(dx)-.67-boxSpan(yaw);
const round=x=>Math.round(x*1000)/1000;
function forecast(scans,motor){
  const offsets=scans.map(run=>run(motorInput(motor)));
  return Math.min(...offsets.map(([dx,,yaw])=>separation(dx,yaw)));
}
// Independent test. The truck crosses the clutter on a single heading,
// in both directions. All turns are in the two empty staging strips.
export function clearance(layout,lane){
  const gaps=layout.debris.map(o=>separation(o.x-lane,o.yaw));
  const gap=Math.min(...gaps),nearest=gaps.indexOf(gap);
  const wall=layout.width*.0813-Math.abs(lane)-1.82-.14;
  return {gap,nearest,wall};
}
function plan(layout,bay,i,roundNo,alignments=[]){
  const scans=layout.debris.map(o=>{const obs=scan(o);return aislePredictor(obs,obs)});
  const speed=(roundNo?1:1.25+.21*(i%4)),brake=2.4+.55*((i+roundNo)%4);
  const sign=i<5?-1:1;
  // Score a family of braking points in each lane, before seeing floor grip.
  const target=(i-4.5)*1.21*(roundNo?.95:1);
  let best;
  for(let j=-4;j<=4;j++){
    const motor={speed,brake,brakeAt:target+j*.085-sign*speed**2/(2*brake)};
    if(Math.sign(motor.brakeAt)!==sign)continue;
    const predicted=forecast(scans,motor);
    const score=Math.min(.48,predicted)-.008*Math.abs(j);
    if(!best||score>best.score)best={motor,predicted,score};
  }
  const {motor,predicted}=best;
  const approach=roundNo||i%3===1?1:0;
  const q=alignments[approach]??=lock(layout,bay,approach);
  return {...q,motor,number:i+1,routeModel,round:roundNo,predictedGap:round(predicted)};
}
export function testRoute(layout,bay,spec){
  const lane=coast(spec.motor,layout.grip);
  const {gap,nearest,wall}=clearance(layout,lane);
  const q={...spec,lane,gap:round(gap),nearest};
  for(const key of ['actual','outcome','error','blockedZ'])delete q[key];
  const blocked=gap<margin||wall<margin;
  if(blocked)q.blockedZ=layout.debris[nearest].z+boxSpan(layout.debris[nearest].yaw)+1.74;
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

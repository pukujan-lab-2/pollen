import {rank,modelVersion} from './forecaster.mjs';
import {observe} from './optics.mjs';
import {approach,layoutFor,advance,verdict,shiftFor,layoutPeriod} from './dynamics.mjs';
import {bays} from './fulfillment.mjs';

export function syncLayout(s,ms){
  if(s.lift||s.job?.type==='dispatch')return;
  const epoch=Math.floor(ms/layoutPeriod);
  if(s.layout?.epoch!==epoch||!s.layout.debris){
    s.patrolAnchor=null;
    s.layout={...shiftFor(epoch),changed:ms,since:s.now};
  }
  s.layout.since??=s.now;
}
export function propose(layout,bay,attempt=0){
  const sim=approach(layout,bay,attempt);
  // After an incident, lower the gain of the remote and scan again.
  const options=rank(observe(sim),attempt?.35:1);
  return {sim,options};
}
export function choices(layout,bay){
  return propose(layout,bay).options.slice(0,3).map(({id,predicted})=>({
    id,offsetCm:predicted.map(v=>+v.toFixed(2))
  }));
}
export function lock(layout,bay,attempt=0,choice){
  const {sim,options}=propose(layout,bay,attempt);
  const pick=choice==null?options[0]:options.slice(0,3).find(o=>o.id===choice);
  if(!pick)throw Error('Unknown approach setting');
  return setting(layout,bay,attempt,sim,pick);
}
function setting(layout,bay,attempt,sim,pick){
  const angle=layout.angle?.['ABCD'.indexOf(bay)]??0;
  return {model:modelVersion,epoch:layout.epoch,attempt,angle,rackX:layout.rackX?.['ABCD'.indexOf(bay)],sim,id:pick.id,action:pick.action,
    predicted:pick.predicted,height:layout.height['ABCD'.indexOf(bay)],width:layout.width};
}
// Called after the approach clock expires. No predicted value enters the physics.
export function measure({sim,action,predicted}){
  const actual=advance(sim,action);
  return {actual,outcome:verdict(actual),error:Math.hypot(...actual.map((v,i)=>v-predicted[i]))};
}
export function record(trial,now){
  const {model,epoch,attempt,id,predicted,action}=trial;
  return {model,epoch,attempt,id,predicted,action,lockedAt:now};
}
// Read-only replay scenarios. They use real rankings and independent measurements.
// Cache these public fixtures once for all visitors. No calls to an LLM or ledger.
let fixtures;
export function examples(){
  return fixtures??= [[3,'B'],[7,'A'],[15,'A']].map(([epoch,bay])=>{
    const layout=layoutFor(epoch),part=bays.find(b=>b.bay===bay).part;
    const {options}=propose(layout,bay);
    const variants=[options[0],options.find(p=>p.id===62),options[1]].map(o=>{
      const trial={...lock(layout,bay),id:o.id,action:o.action,predicted:o.predicted};
      return {...trial,...measure(trial)};
    });
    return {layout,part,bay,variants};
  });
}

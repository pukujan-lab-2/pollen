import {chooseLift} from './fit.mjs';
import {dispatchSlot,level,stock,slotAt,opening} from './slots.mjs';
import {rank,modelVersion} from './forecaster.mjs';
import {observe} from './optics.mjs';
import {approach,layoutFor,advance,verdict,shiftFor,layoutPeriod} from './dynamics.mjs';
import {bays} from './fulfillment.mjs';

export function syncLayout(s,ms,generate=shiftFor){
  if(s.lift||s.job?.type==='dispatch')return;
  const epoch=Math.floor(ms/layoutPeriod);
  // A saved pre-QR layout can still be in the current five-minute window.
  // Only replace it between dispatches, when no truck owns that floor.
  if(s.layout?.epoch!==epoch||!s.layout.debris||!s.layout.crew||s.layout.debris.some(o=>!o.parcel)){
    s.patrolAnchor=null;
    s.playAnchor=null;
    s.layout={...generate(epoch),changed:ms,since:s.now};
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
  const index='ABCD'.indexOf(bay),slot=dispatchSlot(layout.epoch,index);
  const parcel=stock(layout.epoch,index,slot);
  const target=layout.rackX&&slotAt({x:layout.rackX[index],z:-26.95,deck:layout.height[index]/100,yaw:angle*Math.PI/180},slot);
  const fit=target&&chooseLift(parcel.height);
  const transfer=target?{slot,parcel,fit:{...fit,checked:(opening-parcel.height-fit.lift)*100},faceX:target.x,faceZ:target.z}:{};
  return {...transfer,model:modelVersion,epoch:layout.epoch,attempt,angle,rackX:layout.rackX?.['ABCD'.indexOf(bay)],sim,id:pick.id,action:pick.action,
    predicted:pick.predicted,height:layout.height[index]+(target?level(slot)*100:0),width:layout.width};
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

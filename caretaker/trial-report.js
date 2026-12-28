import {slotName} from './slots.mjs';
import {labels} from './fulfillment.mjs';

const $=id=>document.getElementById(id);
export const cm=x=>Math.round(100*x)+' cm';
export const gapText=x=>x<0?cm(-x)+' overlap':cm(x);
const reasons={
  blocked:'The truck would hit a box. It stops before contact.',
  tight:'The truck fits, but has less than 16 cm to spare.',
  wall:'There is too little room to turn by the wall.',
  impact:'The forks hit the shelf during pickup.',
  short:'The truck stopped too far from the shelf.',
  caution:'The simulator cleared the box, but JEPA predicted less than 16 cm.',
  aligned:'The truck cleared the boxes, delivered the package and parked.'
};
export const verdict={blocked:'Blocked',tight:'Too close',wall:'Near wall',impact:'Shelf hit',short:'Missed',caution:'Low estimate',aligned:'Passed'};
const xyz=a=>a.map(n=>n.toFixed(1)).join(' / ');
const metric=(name,value)=>'<div><span>'+name+'</span><b>'+value+'</b></div>';
export function report(page,number,select){
  const {rows,book,bay,layout}=page;
  const row=rows[number-1],q=row.trial;
  $('trialRows').replaceChildren(...rows.map(r=>{
    const el=document.createElement('button'),n=r.trial.number;
    el.textContent=n;el.className=r.safe?'pass':'fail';
    el.setAttribute('aria-pressed',n===number);
    el.title='Route '+n+' · '+verdict[r.reason];
    el.setAttribute('aria-label',el.title);el.onclick=()=>select(n);return el;
  }));
  const selection=page.loaded?.bay===bay?page.loaded.number:null;
  const badge=selection?'Pip loaded '+selection:book.best?'Fastest safe route '+book.best:'No route passed';
  $('reading').innerHTML=
    '<p>'+book.passed+' of 10 passed · '+badge+'</p>'+
    '<h3>Route check · '+verdict[row.reason]+'</h3>'+
    '<div class="comparison"><span>JEPA <b>'+gapText(q.predictedGap)+'</b></span><span>Checked <b>'+gapText(q.gap)+'</b></span></div>'+
    '<p>'+reasons[row.reason]+'</p><small class="scrollHint">More measurements ↓</small>'+
    '<div class="trialData">'+metric('Replay','<span id="motionStep"></span>')+
      metric('Truck X / Z / lift (m)','<span id="trackingXYZ"></span>')+'</div>'+
    (q.fit?'<h3>Will the carton fit?</h3><div class="trialData">'+
      metric('Bay · slot',bay+' · '+slotName(q.slot))+
      metric('Carton height',cm(q.parcel.height))+metric('Chosen lift',cm(q.fit.lift))+
      metric('Predicted headroom',q.fit.cm.toFixed(1)+' cm')+
      metric('Geometric check',q.fit.checked.toFixed(1)+' cm')+
      '</div><p>Three lower slots and three upper slots. The model compares five lift heights. A taller carton leaves less room under the beam.</p>':'')+
    '<h3>Inspector crossing</h3><p>Pip picks a route. JEPA estimates where each inspector will be in one second. The controller checks ten times a second whether to slow down or stop.</p><div class="trialData">'+
    metric('Controller','<span id="walkAction"></span>')+
    metric('Now · X / Z (m)','<span id="walkNow"></span>')+
    metric('In 1 s · X / Z (m)','<span id="walkNext"></span>')+
    metric('Last 1 s error','<span id="walkErr"></span>')+
    metric('Stops · wait','<span id="walkWait"></span>')+'</div>'+
    '<h3>Gap to the nearest box</h3><div class="trialData">'+
    metric('Steering offset', (q.bend??0).toFixed(2)+' m')+
    metric('Prediction error',cm(Math.abs(q.predictedGap-q.gap)))+
    metric('Minimum clearance','16 cm')+'</div>'+
    '<h3>Fork alignment · cm</h3><p>X sideways / Y distance / Z height</p><div class="trialData">'+
    metric('Predicted',xyz(q.predicted))+metric('Measured',q.actual?xyz(q.actual):'Pickup skipped')+
    (q.actual?metric('Position error',q.error.toFixed(1)+' cm'):'')+
    metric('Shelf '+bay,q.height+' cm · '+q.angle+'°')+
    (row.safe?metric('Trip without stops',row.seconds.toFixed(2)+' s'):'')+'</div>'+
    '<details><summary>Inputs and controls</summary><div class="trialData">'+
    metric('Approach speed',q.motor.speed.toFixed(2)+' m/s')+metric('Brake at X',q.motor.brakeAt.toFixed(2)+' m')+
    metric('Braking',q.motor.brake.toFixed(2)+' m/s²')+
    metric('Shift / drive / lift',q.action.map(v=>+v.toFixed(3)).join(' / '))+
    metric('Floor grip (simulator)',layout.grip.toFixed(2))+'</div>'+
    '<p>The controller tests ten routes. A JEPA model estimates box positions after braking. The controller compares straight and curved paths against those estimates. A second model uses two views of shelf markers to compare 125 fork settings. The camera and labels are for you. Distances are measured from the center of the truck. Load height is above the floor. The simulator checks each path using its own floor grip. The inspector model uses the last three helmet positions from a simulated overhead sensor. It estimates the next 0.25 to 1.5 seconds. The controller considers slower motion and a separate stopping rule accounts for sudden turns. The route ranking excludes these live waits.</p></details>';
}
export function track(pose){
  const w=pose.walk;
  $('walkAction').textContent=({recover:'Recovering load',ball:'Ball crossing',blocked:'No clear lane',guard:'Safety stop',slow:'Predicted crossing · slow',yield:'Predicted crossing · stop'})[w.reason]??'Following route';
  const floorPosition=v=>v.x.toFixed(2)+' / '+v.z.toFixed(2);
  $('walkNow').textContent=floorPosition(w.worker);
  $('walkNext').textContent=floorPosition(w.lead);
  $('walkErr').textContent=w.error==null?'Measuring':cm(w.error);
  $('walkWait').textContent=w.stops+' · '+w.wait.toFixed(1)+' s';
  $('motionStep').textContent=w.reason==='blocked'?'Aisle blocked':!w.rate?'Yielding':pose.phase==='blocked'?'Stopped':labels[pose.phase];
  $('trackingXYZ').textContent=[pose.x,pose.z,pose.h].map(n=>n.toFixed(2)).join(' / ');
}

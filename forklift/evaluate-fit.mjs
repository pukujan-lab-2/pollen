// Fresh continuous-sized loads, off-centre approaches and new lift distances.
import {random} from '../caretaker/dynamics.mjs';
import {sight,fitAction,measuredGap,opening} from '../caretaker/slots.mjs';
import {estimateFit,chooseLift,minClearance} from '../caretaker/fit.mjs';

const roll=random(591430),n=2000;
const errors=[[],[],[]];
let choices=0,unsafe=0;
for(let i=0;i<n;i++){
  const h=.46+roll()*.66,space=1.15+.19*roll()-h,w=.56+roll()*.205,x=(roll()-.5)*.16;
  const lift=.04+roll()*.25,shift=(roll()-.5)*.13;
  const predicted=estimateFit(sight(h,space,w,x))(fitAction(lift,shift));
  const actual=measuredGap(h,space,w,x,lift,shift);
  actual.forEach((v,j)=>errors[j].push(Math.abs(v-predicted[j])));
  const selected=chooseLift(h,space,w);
  if(selected){
    choices++;
    if(100*(space-selected.lift)<minClearance)unsafe++;
  }
}
function metric(e){
  e.sort((a,b)=>a-b);
  return {mae:+(e.reduce((a,b)=>a+b,0)/n).toFixed(3),p95:+e[n*.95-1].toFixed(3)};
}
console.log({n,centimeters:{top:metric(errors[0]),left:metric(errors[1]),right:metric(errors[2])},
  choices,belowPredictedMargin:unsafe,opening});

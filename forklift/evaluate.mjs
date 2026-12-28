import fs from 'node:fs';
import assert from 'node:assert/strict';
import {parameters,forecaster,controls,rank,cost} from '../caretaker/forecaster.mjs';
import {layoutFor,approach,advance,verdict} from '../caretaker/dynamics.mjs';
import {observe,markers,dt,span,base,f} from '../caretaker/optics.mjs';
const {inputs,expected}=JSON.parse(fs.readFileSync(new URL('./parity.json',import.meta.url)));
const output=forecaster(inputs.slice(0,3),inputs.slice(3,6))(inputs.slice(6));
assert(output.every((v,i)=>Math.abs(v-expected[i])<.0001));
// A calibrated geometry controller sees the same pixels and 125 settings.
// Give it the actual dynamics at nominal hydraulic response, never the hidden load.
function point(frame){
  const [u,v,d]=markers(frame),scale=span/(d*6+48);
  return [-u*6*scale,f*scale-base,v*9*scale];
}
function baseline([before,current]){
  const start=point(current),speed=(point(before)[1]-start[1])/dt;
  let best,loss=Infinity;
  for(const action of controls){
    const c=cost(advance({start,speed,load:1},action));
    if(c<loss){best=action;loss=c}
  }
  return best;
}
const n=1000,records=[],times=[];
let hits=0,baselineHits=0,shuffled=0,error=[0,0,0],crashes=0,retriesFailed=0;
const epoch=2000000;
for(let i=0;i<n;i++){
  const layout=layoutFor(epoch+i),bay='ABCD'[i%4],sim=approach(layout,bay);
  const pair=observe(sim),t=performance.now(),winner=rank(pair)[0];
  times.push(performance.now()-t);
  const actual=advance(sim,winner.action);
  const hit=cmd=>verdict(advance(sim,cmd))==='aligned';
  const other=observe(approach(layoutFor(epoch+(i+347)%n),bay));
  hits+=hit(winner.action);
  baselineHits+=hit(baseline(pair));
  shuffled+=hit(rank(other)[0].action);
  if(!hit(winner.action)){
    const retry=approach(layout,bay,1);
    retriesFailed+=verdict(advance(retry,rank(observe(retry),.35)[0].action))!=='aligned';
  }
  error=error.map((v,j)=>v+Math.abs(winner.predicted[j]-actual[j]));
  const outcome=verdict(actual);
  if(outcome==='impact')crashes++;
  if(!records.some(r=>r.outcome===outcome))records.push({outcome,epoch:epoch+i,bay,actual,prediction:winner.predicted});
}
times.sort((a,b)=>a-b);
console.log(JSON.stringify({n,hits,baselineHits,shuffled,crashes,retriesFailed,maeCm:error.map(v=>v/n),parameters,bytes:parameters*4,medianMs:times[n/2],p95Ms:times[.95*n],rssMiB:process.memoryUsage().rss/1048576,records},null,2));

// Compare the frozen JS export with the trained network, then measure actual
// prediction error on intact warehouse layouts. No provider calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from '../caretaker/aisle-weights.mjs';
import {predictor} from '../caretaker/forecaster.mjs';
import {batch,authorize,margin,sharedShift} from '../caretaker/trials.mjs';
import {shiftFor} from '../caretaker/dynamics.mjs';
const {inputs,expected}=JSON.parse(fs.readFileSync(new URL('./aisle-parity.json',import.meta.url)));
const actual=predictor(net)(inputs.slice(0,3),inputs.slice(3,6))(inputs.slice(6));
assert(actual.every((x,i)=>Math.abs(x-expected[i])<.0001));
function evaluate(generate){
  let error=0,worst=0,wrongSide=0,blocked=0,cleared=0,trials=0,noRoute=0;
  const timers=[];
  for(let j=0;j<32;j++){
    const layout=generate(6000000+j);
    for(const bay of 'ABCD'){
      const start=performance.now();
      const result=batch(layout,bay);
      timers.push(performance.now()-start);
      if(!result.best)noRoute++;
      else assert.equal(authorize(layout,bay,result.best,layout.epoch).number,result.best);
      for(const {trial:q,safe,reason} of result.runs){
        const err=Math.abs(q.predictedGap-q.gap)*100;
        if((q.predictedGap>=margin)!==(q.gap>=margin))wrongSide++;
        trials++;error+=err;worst=Math.max(worst,err);
        if(reason==='blocked')blocked++;
        if(safe){cleared++;assert(q.gap>=margin&&q.predictedGap>=margin&&q.outcome==='aligned')}
      }
    }
  }
  timers.sort((a,b)=>a-b);
  console.log({set:generate.name,trials,cleared,blocked,noRoute,wrongSide,maeCm:error/trials,worstCm:worst,
    medianBatchMs:timers[64],p95BatchMs:timers[121]});
  assert(error/trials<10&&wrongSide>0&&cleared>0&&blocked>0);
  return noRoute;
}
// The public layout must keep every bay accessible. Unfiltered layouts are
// a second, harder data set that can put a box in the only turning area.
assert.equal(evaluate(sharedShift),0);
assert.ok(evaluate(shiftFor)>0);

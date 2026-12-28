// Run the same sensor stream through both predictors. Kicks and impacts
// count, even when neither predictor could anticipate them.
import assert from 'node:assert/strict';
import {shiftFor} from '../caretaker/dynamics.mjs';
import {ballGame} from '../caretaker/ball-game.mjs';

const runs=48,seconds=20;
let observations=0,missed=0,brakes=0,legs=0,proactive=0,kicks=0,bumps=0,stalled=0;
const scores=[];
for(let k=0;k<runs;k++){
  const game=ballGame(shiftFor(6001990+k),938000+k);
  let last,previous='',f;
  for(let t=0;t<seconds*10;t++){
    f=game.step(.1);
    const q=f.signal;
    assert.ok([0,30].includes(q.path.length));
    assert.ok(Number.isFinite(f.pose.x+f.pose.z+f.ball.x+f.ball.y+f.ball.z));
    observations++;
    if(!q.view.points.ball)missed++;
    if(q.reason!==previous&&/for ball$/.test(q.reason)){
      brakes++;
      if(q.conflict?.lead>1)proactive++;
    }
    previous=q.reason;
    const entry=q.scores.at(-1);
    if(entry&&entry!==last){
      assert.ok(Number.isFinite(entry.je+entry.baseline));
      scores.push(entry);last=entry;
    }
  }
  kicks+=f.kicks;bumps+=f.bumps;legs+=f.signal.leg;
  if(!f.signal.leg)stalled++;
}
assert.ok(scores.length>0);
const cm=key=>+(100*scores.reduce((total,r)=>total+r[key],0)/scores.length).toFixed(2);
console.log({runs,seconds,observations,hidden:missed,kicks,bumps,legs,noLegIn20s:stalled,
  ballResponses:brakes,conflictOverOneSecondAhead:proactive,paired1s:scores.length,
  mean3DErrorCm:{jepaWithImpacts:cm('je'),physicsOnly:cm('baseline')}});

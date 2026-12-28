// Run the same sensor stream through both predictors. Kicks and impacts
// count, even when neither predictor could anticipate them.
import assert from 'node:assert/strict';
import {shiftFor} from '../caretaker/dynamics.mjs';
import {ballGame} from '../caretaker/ball-game.mjs';

const runs=64,seconds=90;
let delivered=0,recovered=0,picked=0,complete=0;
const pickupTimes=[],shelfTimes=[];
let observations=0,missed=0,brakes=0,legs=0,proactive=0,kicks=0,bumps=0,stalled=0;
const scores=[],totals={clean:0,carries:0,feints:0,ignored:0,tips:0,truckHits:0,spills:0,strikes:0,saves:0};
for(let k=0;k<runs;k++){
  const game=ballGame(shiftFor(6001990+k),938000+k);
  let last,previous='',f,first=false,shelved=false;
  for(let t=0;t<seconds*10;t++){
    f=game.step(.1);
    const q=f.signal;
    assert.ok([0,30].includes(q.path.length));
    assert.ok(Number.isFinite(f.pose.x+f.pose.z+f.ball.x+f.ball.y+f.ball.z));
    observations++;
    if(!first&&f.pose.load){first=true;pickupTimes.push((t+1)/10)}
    if(!shelved&&f.returned){shelved=true;shelfTimes.push((t+1)/10)}
    assert.equal(f.delivered+Number(f.pose.load?.kind==='supply'),24-f.pose.shelves.filter(Boolean).length+f.returned);
    assert.equal(f.picked,f.returned+Number(f.pose.load?.kind==='return'));
    assert.equal(f.boxes.length+f.picked,3);
    if(!q.view.points.ball)missed++;
    if(q.reason!==previous&&/for ball$|^Protecting the load$/.test(q.reason)){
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
  for(const key of Object.keys(totals))totals[key]+=f[key];
  kicks+=f.kicks;bumps+=f.bumps;legs+=f.signal.leg;
  if(!f.signal.leg)stalled++;
  if(f.delivered&&f.returned)complete++;
  delivered+=f.delivered;recovered+=f.returned;picked+=f.picked;
}
assert.ok(scores.length>0);
const cm=key=>+(100*scores.reduce((total,r)=>total+r[key],0)/scores.length).toFixed(2);
const median=a=>{
  a.sort((a,b)=>a-b);
  return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;
};
console.log({runs,seconds,observations,hidden:missed,kicks,bumps,transfers:legs,noPickup:stalled,
  delivered,picked,recovered,complete,...totals,medianFirstPickup:median(pickupTimes),medianFirstRecovery:median(shelfTimes),
  ballResponses:brakes,conflictOverOneSecondAhead:proactive,paired1s:scores.length,
  mean3DErrorCm:{jepaWithImpacts:cm('je'),physicsOnly:cm('baseline')}});

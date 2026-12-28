import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {predictor} from '../caretaker/forecaster.mjs';
import weights from '../caretaker/worker-weights.mjs';
import {predictWalk} from '../caretaker/walker-model.mjs';
import {inspector} from '../caretaker/inspector.mjs';
import {pilot,observations,advancePilot,distanceToTruck} from '../caretaker/crossing.mjs';
import {liftPose} from '../caretaker/fulfillment.mjs';
import {book,sharedShift} from '../caretaker/trials.mjs';
const {inputs,expected}=JSON.parse(readFileSync(new URL('./worker-parity.json',import.meta.url)));
const predicted=predictor(weights)(inputs.slice(0,4),inputs.slice(4,8))(inputs.slice(8));
assert(expected.every((x,i)=>Math.abs(x-predicted[i])<.001));
let ae=0,stationary=0,constant=0,points=0;
for(let seed=90200;seed<90300;seed++)for(let t=1;t<63;t+=1.5){
  const [a,b,c]=observations(seed,t),w=inspector(seed,t+1),pred=predictWalk(a,b,c)[3];
  const diff=({x,z})=>Math.hypot(w.x-x,w.z-z);
  ae+=diff(pred);stationary+=diff(c);constant+=diff({x:c.x+(c.x-a.x)/.4,z:c.z+(c.z-a.z)/.4});points++;
}
const cm=v=>Math.round(1000*v/points)/10;
console.log('Mean 1s error in cm',{points,jepa:cm(ae),stationary:cm(stationary),constant:cm(constant)});
assert(ae<stationary);
let stopped=0,waiting=0,held=0,minimum=100,collisions=0,done=0,slow=0;
const start=performance.now();
for(let i=0;i<180;i++){
  const layout=sharedShift(98000+i),bay='ABCD'[i%4];
  const b=book(layout,bay);
  assert.ok(b.best,'No accessible route in the shared layout '+layout.epoch);
  const lift={trial:b.runs[b.best-1].trial,bay,started:0},p=pilot(layout.epoch,i%11,0,layout.debris);
  for(let k=0;k<1000;k++){
    advancePilot(lift,p,k/10);
    const pose=liftPose(lift,p.time);
    if(pose.phase==='ready'){done++;break}
    const gap=distanceToTruck(pose,inspector(p.seed,p.offset+k/10,p.boxes,p.anchor));
    minimum=Math.min(minimum,gap);
    if(gap<0)collisions++;
    if(k===999)held++;
  }
  stopped+=+(p.stops>0);waiting+=p.wait/10;slow+=p.slow;
}
console.log({done,stopped,held,slow,waiting:Math.round(waiting),minimum,collisions,elapsedMs:Math.round(performance.now()-start)});
assert(done>150&&stopped>0&&slow>0&&!held&&!collisions);

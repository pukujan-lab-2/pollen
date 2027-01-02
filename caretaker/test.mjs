import test from 'node:test';
import assert from 'node:assert/strict';
import {accept,initial,input,parts,promptFor,publicState,recipe,start,tick,tools,validateProgram} from './world.mjs';
import {sceneSpec} from './mistral.mjs';
import {trace} from './octo.mjs';

// Synthetic fixtures only. The running application never imports these.
const sprite={layers:Array.from({length:9},()=>['#ff9900',50,50,20,10]),motion:[0,0,2,5]};
const scene={clue:'It jumps away from splashes.',fixed:'It swims away.',plant:sprite,
  hazard:{...sprite,drift:[6,2,4,3],exit:[120,-5,10]},device:{...sprite,beam:'#55eeff'}};
const options={hazard:'Goldfish',remedy:'Water blaster',custom:null};
function program(d){
  return [...d.bench.filter(p=>!d.recipe.includes(p)).map(p=>'return '+p),
    ...d.recipe.filter(p=>!d.bench.includes(p)).map(p=>'fetch '+p),'build','apply'];
}
function advance(s,wrong=0){
  const d=promptFor(s);
  let a;
  switch(s.job.type){
    case 'scene':a=scene;break;
    case 'inspect':
      assert.equal(s.room,3);assert(!s.move);assert(s.run.seen);
      assert.deepEqual(Object.keys(d).sort(),['available','evidence','notebook','observed','tried']);
      a={tool:d.tried.length<wrong?d.available.find(t=>t!==options.remedy):options.remedy,say:'Trying the device.'};break;
    case 'program':
      assert.equal(s.room,1);assert(!s.move);assert(!s.hand);
      a={program:program(d),say:'I have a plan.'};break;
    case 'dispatch':{
      const bay=d.bays.find(b=>b.part===d.target).bay;
      a={program:['collect '+bay,'load belt','park'],say:'Sending the forklift to bay '+bay};break;
    }
    case 'reserves':
      a={restock:[],note:'I will check the shelves later.',say:'Heading home.'};break;
    case 'reflect':
      assert.equal(s.room,4);assert(!s.move);assert(s.run.verified-s.run.full>=4.99999);
      a={operation:'replace',note:'Water scared the fish.',say:'Back home.'};break;
    default:assert.fail();
  }
  accept(s,{result:a,tokens:100});
}
function exercise({minute=0,custom=null,wrong=0,speed=1,restart=false}={}){
  let s=initial();s.now+=minute;s.speed=speed;
  start(s,{...options,custom});
  for(let i=0;s.run&&i<8500*2;i++){
    if(s.job)advance(s,wrong);
    else{
      const before=s.hand,pre=s.bench.slice();
      tick(s,.05/speed);
      if(restart&&i%101===0)s=JSON.parse(JSON.stringify(s));
      assert(s.bench.length<=4);
      if(s.hand?.part&&!before)assert.equal(s.room,s.hand.back?1:2);
      if(before?.part&&!s.hand)assert.equal(s.room,before.back?2:1);
      if(s.hand?.tool&&!before)assert.equal(s.room,1);
      if(before?.tool&&!s.hand)assert.equal(s.room,before.failedAt==null?3:1);
      if(pre.length!==s.bench.length)assert.equal(s.room,1);
      if(s.stage==='watching')assert(s.health===100&&s.room===3&&!s.move);
      if(s.run?.started&&!s.run.fixed){
        const checks=s.run.checks;
        assert((s.now-(checks.at(-1)??s.run.start))/speed<310,'inspection overdue at '+s.now+' after '+checks.at(-1));
      }
    }
  }
  assert.equal(s.run,null,'unfinished at minute '+minute);
  assert.equal(s.room,4);assert.equal(s.hand,null);assert.deepEqual(s.bench,[]);assert.equal(s.health,100);
  assert.equal(s.reports[0].recovered,true);assert.equal(s.reports[0].attempts,1+wrong);
  return s;
}
test('one disturbance, no art bypass, no off-site observation',()=>{
  const s=initial();start(s,options);
  assert.throws(()=>start(s,options));assert.throws(()=>accept(s,{result:{...scene,plant:null}}));
  tick(s,4);assert.equal(s.now,484);advance(s);assert.equal(s.stage,'waiting');assert(!s.run.seen);
  s.job={type:'inspect'};assert.throws(()=>promptFor(s));s.job={type:'program'};assert.throws(()=>promptFor(s));
  s.job={type:'reflect'};assert.throws(()=>promptFor(s));
});
test('a slow artist leaves the clock and patrol live without scoring or damage',()=>{
  const s=initial();tick(s,298);
  start(s,options);const job=s.job;
  tick(s,5);assert.equal(s.room,3);
  assert.equal(s.job,job);assert.equal(s.stage,'preparing');assert(!s.run.seen);
  tick(s,20);assert.equal(s.room,4);assert.equal(s.health,100);
  assert.equal(s.run.blocks,0);assert.equal(s.run.steps,0);assert.deepEqual(s.run.checks,[]);
  assert.equal(s.run.elapsed,0);assert.equal(publicState(s).run.drawingSeconds,25);
  assert.throws(()=>start(s,options));
  s.paused=true;const pre=JSON.stringify(s);tick(s,10);assert.equal(JSON.stringify(s),pre);s.paused=false;
  advance(s);assert.equal(s.run.start,s.now);tick(s,3);
  assert.equal(s.job.type,'inspect');assert.equal(s.room,3);assert.equal(s.run.checks.length,1);
});
test('input validation and four-slot limit',()=>{
  for(const custom of [[],['x'],['Cobalt','Cobalt'],[...parts,'Amber'],'Amber'])assert.throws(()=>input({...options,custom}));
  assert.equal(input({...options,custom:parts.slice(0,4)}).custom.length,4);
});
test('artist output can only contain data and bounded geometry',()=>{
  const check=layer=>sceneSpec({...scene,plant:{...sprite,layers:[layer,...sprite.layers]}});
  assert.throws(()=>check(['bad','<script>',50,40,20,10]));
  assert.throws(()=>check(['#111111','M 0 0 alert(1) Z']));
  assert.throws(()=>check(['#123456',1,1,Infinity,5]));
  assert.throws(()=>sceneSpec({...scene,hazard:{...scene.hazard,motion:null}}));
  assert.equal(check(['wing','#002244','M 5 20 Q 20 50 40 60 L 70 80 Z']).plant.layers[0][1].length,3);
});
test('reject unknown opcodes, repeated fetches and incomplete plans',()=>{
  for(const p of [['shell whoami','build','apply'],['apply'],['fetch Amber','fetch Amber','build','apply'],['build','apply']])assert.throws(()=>validateProgram(p,[],['Amber']));
  assert.deepEqual(validateProgram(['return Quartz','fetch Amber','build','apply'],['Quartz'],['Amber']),['return Quartz','fetch Amber','build','apply']);
});
test('five real minutes at the dock at every speed, one inspection and no inference',()=>{
  for(const speed of [.5,1,2,4]){
    const s=initial();s.speed=speed;
    for(let round=0;round<2;round++){
      assert(publicState(s).sleeping);assert.equal(s.patrolRemaining,300);
      const from=s.blockCount;
      tick(s,299.9);assert.equal(s.blockCount,from);assert(!s.move);assert(!s.job);
      assert.equal(s.events.filter(e=>e.speaker==='Sensor').length,round);
      tick(s,.1);assert.equal(s.move.to,3);assert(!publicState(s).sleeping);
      for(let i=0;!publicState(s).sleeping&&i<200;i++)tick(s,.05/speed);
      assert(publicState(s).sleeping);assert(!s.job);
      assert.equal(s.events.filter(e=>e.speaker==='Sensor').length,round+1);
    }
  }
});
test('pause, a restored checkpoint and a speed change preserve the same sleep countdown',()=>{
  let s=initial();delete s.patrolRemaining;s.next=s.now+1;upgrade(s);
  tick(s,100);assert.equal(Math.round(s.patrolRemaining),200);
  s.paused=true;const pre=JSON.stringify(s);tick(s,500);assert.equal(JSON.stringify(s),pre);
  s=upgrade(JSON.parse(pre));s.paused=false;s.speed=4;
  tick(s,199.9);assert(publicState(s).sleeping);
  tick(s,.1);assert.equal(s.move.to,3);
});
test('experiment wakes Pip early, diagnosis requires arrival, no premature supply detours',()=>{
  const s=initial();tick(s,47);start(s,{...options,custom:parts});advance(s);
  tick(s,.05);assert.equal(s.move.to,3);assert(!s.run.seen);assert(!s.job);
  tick(s,3);assert.equal(s.job.type,'inspect');assert.equal(s.room,3);
  while(s.run){if(s.job)advance(s);else tick(s,.05)}
  assert.equal(s.reports[0].checks.length,2);
  assert(publicState(s).sleeping);assert.equal(s.patrolRemaining,300);
  tick(s,299);assert(publicState(s).sleeping);
});
test('an experiment during either leg of a patrol still requires an in-person inspection',()=>{
  for(const destination of [3,4]){
    const s=initial();tick(s,300);
    for(let i=0;s.move?.to!==destination&&i<200;i++)tick(s,.05);
    assert.equal(s.move.to,destination);start(s,options);advance(s);
    assert(!s.run.seen);tick(s,8);
    assert.equal(s.job.type,'inspect');assert.equal(s.room,3);assert(!s.move);
  }
});
test('fixed recipe stays fixed across the hour and run resumes after checkpoint',()=>{
  const s=exercise({minute:41,custom:parts.slice(0,4),restart:true});
  assert.equal(s.reports[0].returns,0);assert.equal(s.reports[0].plans.length,1);
  assert.equal(s.notes.length,1);assert.equal(s.queue[0].db,false);assert(trace(s.reports[0]).length>100);
});
test('hourly recipe boundary forces removal and physical return of obsolete parts',()=>{
  const reports=Array.from({length:60},(_,minute)=>exercise({minute,speed:4}).reports[0]);
  assert(reports.some(r=>r.returns>=1&&r.plans.length>1));
  assert(reports.some(r=>r.returns===0));
});
test('a wrong fix is measured and followed by another try. No hidden loss state',()=>{
  const s=exercise({wrong:tools.length-1,custom:['Copper','Quartz','Amber']});
  assert.equal(publicState(s).report.attempts,tools.length);assert.equal(s.reports[0].low,1);assert.equal(s.reports[0].wrong.length,tools.length-1);
  const report=JSON.stringify(s.reports[0]);start(s,options);advance(s);
  while(!s.job)tick(s,.05);assert.equal(promptFor(s).notebook,'Water scared the fish.');
  assert(!('reports' in publicState(s)));assert.equal(JSON.stringify(s.reports[0]),report);
});
test('review controls only matching notebook entry after docking',()=>{
  const s=initial();s.notes=[{hazard:'Goldfish',note:'Old note'},{hazard:'Raccoon',note:'Untouched'}];
  start(s,{...options,custom:['Copper']});
  while(s.job?.type!=='reflect'){if(s.job)advance(s);else tick(s,.2)}
  assert.throws(()=>accept(s,{result:{operation:'rewrite score',say:'Hey'}}));
  assert(!('seconds' in promptFor(s)));
  accept(s,{result:{operation:'forget',say:'Docked.'}});
  assert.deepEqual(s.notes,[{hazard:'Raccoon',note:'Untouched'}]);
});
test('hour rotation is independent of speed and varies at the boundary',()=>{
  const s=initial();s.run={tool:'Mini freezer'};s.now=539.99;const prior=recipe(s);s.now=540;
  assert.notDeepEqual(prior,recipe(s));assert.deepEqual(recipe(s),recipe({...s,speed:4}));
});

import {setGear,withdraw,deposit,meterStart,meterResponse,upgrade} from './world.mjs';
import {doors,hallway,distance,equal,formula} from './grid.mjs';
import {bays,liftPose,pickup,aisle,beltZ,hatchZ,shelfZ} from './fulfillment.mjs';

function atStation(s,index){s.room=index;s.pos=doors[index];s.move=null}
// Keep the retired route and checkpoint regression fixtures independent
// of the connected warehouse. New greenhouse runs default to the fleet.
function legacyLab(){return {...initial(),fleet:false}}
function shortage(part='Copper'){
  const s=legacyLab();s.stock[part]=0;start(s,{...options,custom:[part]});
  for(let i=0;i<1800;i++){
    if(s.job?.type==='dispatch')return s;
    if(s.job)advance(s);else tick(s,.05);
  }
  assert.fail('No console visit');
}
test('10 distinct recipes each hour, four finite boxes and stable migration',()=>{
  const s=initial();assert.equal(parts.length,4);assert.equal(tools.length,10);
  assert.deepEqual(Object.values(s.stock),[10,10,10,10]);
  s.stock.Amber=0;assert.equal(upgrade(JSON.parse(JSON.stringify(s))).stock.Amber,0);
  for(let h=0;h<24;h++){
    const patterns=tools.map(tool=>formula(tool,h*60).sort().join('/'));
    assert.equal(new Set(patterns).size,10);
    tools.forEach((tool,i)=>assert.notEqual(patterns[i],formula(tool,h*60+60).sort().join('/')));
  }
});
test('each route traverses every block on the operator side of the warehouse',()=>{
  function walk(path,from,to){
    assert.deepEqual(path[0],from);assert.deepEqual(path.at(-1),to);
    for(let i=1;i<path.length;i++)assert.equal(distance(path[i-1],path[i]),1);
  }
  for(let i=0;i<doors.length;i++)for(let j=0;j<doors.length;j++)walk(hallway(i,j),doors[i],doors[j]);
  walk(blocks(doors[5],pickup),doors[5],pickup);
  for(const i of doors.keys())for(const j of doors.keys())assert(hallway(i,j).every(p=>p[1]>=doors[5][1]));
});
test('only the middle rack changes gear and both kinds of cargo prevent removal',()=>{
  const s=initial();start(s,options);
  assert.throws(()=>setGear(s,'bag'));atStation(s,0);setGear(s,'bag');
  assert.throws(()=>setGear(s,'pickaxe'));assert.throws(()=>withdraw(s,'Copper'));
  atStation(s,2);withdraw(s,'Copper');assert.equal(s.stock.Copper,9);assert.throws(()=>withdraw(s,'Quartz'));
  atStation(s,0);assert.throws(()=>setGear(s,null));assert.throws(()=>deposit(s));
  atStation(s,2);deposit(s);assert.equal(s.stock.Copper,10);assert.throws(()=>setGear(s,null));
  atStation(s,0);setGear(s,null);s.hand={part:'Copper',box:true};assert.throws(()=>setGear(s,null));
  atStation(s,2);assert.throws(()=>deposit(s));s.stock.Copper=9;deposit(s);assert.equal(s.stock.Copper,10);
  assert.throws(()=>setGear(s,null));assert.throws(()=>withdraw(s,'Quartz'));
  atStation(s,0);setGear(s,null);assert.equal(s.gear,null);
});
test('health loses exactly half a point per lab minute',()=>{
  const s=initial();start(s,options);advance(s);
  for(let i=0;i<100;i++){if(s.job)advance(s);tick(s,.05)}
  assert.equal(s.health,97.5);
});
test('a dispatch needs the right console, free hands, no bag and a complete matching program',()=>{
  const s=shortage();
  assert.deepEqual(Object.keys(promptFor(s)),['target','bays','forklift','belt','forecasts']);
  atStation(s,0);assert.throws(()=>promptFor(s));
  atStation(s,5);s.gear='bag';assert.throws(()=>promptFor(s));s.gear=null;
  s.hand={part:'Copper'};assert.throws(()=>promptFor(s));s.hand=null;
  for(const program of [['collect B','load belt','park'],['collect A','load belt'],['collect A','park','load belt'],['collect A','collect A','park']]){
    assert.throws(()=>accept(s,{result:{program,say:'Loading'}}));assert(!s.lift);
  }
  advance(s);s.gear='bag';assert.throws(()=>tick(s,.05));assert(!s.hand);
});
test('the forklift keeps the box level, loads it onto the moving belt and parks empty in every bay',()=>{
  for(const {bay,x} of bays){
    const lift={bay,started:123};
    let last=liftPose(lift,123);
    assert.deepEqual(last.cargo,[x,.31,shelfZ]);
    const seen=new Set();
    for(let i=1;i<=1800;i++){
      const pose=liftPose(lift,123+i*.01);
      assert(pose.z<-11.5);
      assert(Math.hypot(...pose.cargo.map((n,j)=>n-last.cargo[j]))<.08,'discontinuous box motion in '+pose.phase);
      if(pose.phase==='belt')assert(pose.cargo[2]>=beltZ&&pose.cargo[2]<=hatchZ);
      seen.add(pose.phase);last=pose;
    }
    assert.deepEqual([...seen],['drive','lift','carry','lower','belt','park','ready']);
    assert.deepEqual(last.cargo,[2,.62,hatchZ]);assert.equal(last.x,0);assert.equal(last.z,aisle);assert.equal(last.yaw,0);
  }
});
test('a shortage requires a parked forklift, hatch collection, storage and a fresh bag trip',()=>{
  for(const part of parts){
    let s=shortage(part);
    assert.equal(s.gear,null);assert.equal(s.room,5);assert.equal(s.stock[part],0);
    advance(s);
    let parked=false,picked=false,unloaded=false,returned=false,delivered=false;
    const restarted=new Set();
    for(let i=0;i<3000&&s.run;i++){
      if(s.job){advance(s);continue}
      const p=s.pos;tick(s,.05);
      assert(distance(s.pos,p)<=1);assert(s.pos[1]>=-10);
      if(s.lift){
        assert(!s.hand&&!s.gear);assert.equal(s.room,5);
        if(s.lift.phase==='ready')parked=true;
        else assert.deepEqual(s.pos,doors[5]);
        if(!restarted.has(s.lift.phase)){
          restarted.add(s.lift.phase);
          s=upgrade(JSON.parse(JSON.stringify(s)));
        }
      }
      if(s.hand?.box){
        assert(parked&&!s.lift&&!s.gear);
        if(!picked)assert.deepEqual(s.pos,pickup);
        picked=true;
      }
      if(!unloaded&&s.stock[part]===1){assert(picked);assert.equal(s.room,2);assert(!s.gear);unloaded=true}
      if(unloaded&&!returned&&s.gear){assert.deepEqual(s.pos,doors[0]);returned=true}
      if(s.hand?.part&&!s.hand.box){assert(returned);assert.equal(s.gear,'bag');delivered=true}
    }
    assert(delivered);assert.equal(s.run,null);assert.equal(s.stock[part],0);assert.equal(s.gear,null);
    const r=s.reports[0],d=r.dispatches[0];
    assert.equal(r.dispatches.length,1);assert.equal(r.deposits.length,1);
    assert(d.at<d.loaded&&d.loaded<d.parked&&d.parked<d.collected&&d.collected<r.deposits[0].at);
    assert.equal(r.checks.length,2);assert.deepEqual([...restarted],['forecast','drive','align','contact','insert','lift','carry','lower','belt','park','ready']);
  }
});
test('a patrol due during a forklift job waits for the shipment to reach storage',()=>{
  const s=shortage('Amber');advance(s);s.patrolRemaining=.05;
  for(let i=0;s.run&&!s.run.deposits.length&&i<900;i++){tick(s,.05);assert.notEqual(s.move?.to,3)}
  assert.equal(s.stock.Amber,1);tick(s,.1);assert.equal(s.move.to,3);
});
test('unload a partial backpack first, then restock multiple empty shelves one box at a time',()=>{
  const s=initial();s.stock.Amber=s.stock.Quartz=0;start(s,{...options,custom:parts});
  const seen=[];
  for(let i=0;s.run&&i<3600;i++){
    if(s.lift?.order&&!s.lift.receipt){
      seen.push(s.lift.part);assert(!s.gear&&!s.hand);
      updateShipment(s,receipt(s.lift));
      assert(s.bench.includes('Copper'));
    }
    if(s.job)advance(s);else tick(s,.05);
  }
  assert.deepEqual(seen,['Quartz','Amber']);assert(!s.run);
  assert.equal(s.reports[0].deposits.length,2);assert.equal(s.reports[0].dispatches.length,2);
});
test('a saved mining trip migrates without losing cargo, creating boxes or restarting the run',()=>{
  for(const loaded of [true,false]){
    const s=shortage();
    const id=s.run.id;
    Object.assign(s,{gridVersion:1,gear:'pickaxe',room:5,pos:[-4,-13],traps:[[1,-11]],cooldown:0,
      job:loaded?null:{type:'mine'},hand:loaded?{part:'Copper',mined:true}:null});
    s.run.minePart='Copper';delete s.run.restockPart;
    upgrade(s);assert.deepEqual(s.pos,doors[5]);assert(!s.gear&&!s.traps&&!s.job);
    for(let i=0;s.run&&i<3000;i++){if(s.job)advance(s);else tick(s,.05)}
    assert(!s.run);const r=s.reports[0];assert.equal(r.id,id);
    assert.equal(r.dispatches.length,loaded?0:1);assert.equal(r.deposits.length,1);
  }
});
test('Pip can choose to replenish a used box with no shortage and store its own supply lesson',()=>{
  const s=initial();start(s,{...options,custom:['Amber']});
  for(let i=0;i<1500&&s.job?.type!=='reserves';i++){if(s.job)advance(s);else tick(s,.1)}
  assert.equal(promptFor(s).lastObservedBoxes.Amber,9);
  assert.throws(()=>accept(s,{result:{restock:['Amber','Amber'],say:'Two',note:'Over capacity'}}));
  accept(s,{result:{restock:['Amber'],say:'Stock up.',note:'Keep amber on hand.'}});
  for(let i=0;i<4000&&s.run;i++){
    if(s.lift?.order&&!s.lift.receipt)updateShipment(s,receipt(s.lift));
    if(s.job)advance(s);else tick(s,.05);
  }
  assert.equal(s.stock.Amber,10);assert.equal(s.gear,null);assert.equal(s.room,4);
  assert.equal(s.reports[0].stockNote,'Keep amber on hand.');assert.equal(s.reports[0].shortages.length,0);
});
test('meter records model requests before parsing, including a discarded generation',()=>{
  const s=initial();start(s,options);meterStart(s.run);meterResponse(s.run,110,null);
  assert.throws(()=>accept(s,{result:{}}));meterStart(s.run);meterResponse(s.run,120,0);advance(s);
  assert.deepEqual(publicState(s).run.usage,{requests:2,tokens:230,measured:2,priced:0,cost:0});
  meterStart(s.run);meterResponse(s.run,65,null,60,5);
  assert.deepEqual(publicState(s).run.usage,{requests:3,tokens:295,measured:3,priced:0,cost:0,split:1,input:60,output:5});
});


import {admission} from './admission.mjs';
import {ask,modelForAttempt,model,fallback} from './mistral.mjs';
import {changes,mergeFrame,compressMove,feed,subscribe} from './stream.mjs';

test('an interrupted warehouse feed waits for native recovery or reopens once after a gateway error',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const sources=[],seen=[];
  class Source{
    static CLOSED=2;
    constructor(url){assert.equal(url,'/api/events');sources.push(this)}
    addEventListener(name,handler){this[name]=handler}
    close(){this.closed=true}
  }
  const stop=subscribe('/api/events',{
    snapshot:e=>seen.push(e.data),message:e=>seen.push(e.data),offline:()=>seen.push('offline')
  },Source);
  const first=sources[0];
  first.snapshot({data:'old shift'});
  first.readyState=0;
  first.onerror();
  t.mock.timers.tick(10000);
  assert.equal(sources.length,1);
  first.readyState=Source.CLOSED;
  first.onerror();
  t.mock.timers.tick(1000);
  const second=sources[1];
  second.onopen();
  second.snapshot({data:'new shift'});
  second.onmessage({data:'moving'});
  assert.deepEqual(seen,['old shift','offline','offline','new shift','moving']);
  second.readyState=Source.CLOSED;
  second.onerror();
  stop();
  t.mock.timers.tick(30000);
  assert.equal(sources.length,2);
  assert.ok(second.closed);
});
import {motionBuffer} from './motion.mjs';
import {blocks} from './grid.mjs';

test('viewer commands cannot pause, accelerate, cancel or retry. A simultaneous start loses the reservation',async()=>{
  const s=initial(),gate=admission(s,{hosted:false});
  for(const action of ['pause','speed','cancel','retry','reset','start2']){
    await assert.rejects(gate.submit({action,speed:4}),{status:403});
  }
  const post={...options,action:'start'};
  const results=await Promise.allSettled(Array.from({length:12},()=>gate.submit(post)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.filter(r=>r.reason?.status===409).length,11);
  assert(!s.paused&&s.speed===1);assert.equal(s.job.type,'scene');
  for(const action of ['pause','speed','cancel','retry']){
    await assert.rejects(gate.submit({action,id:s.run.id}),{status:403});
  }
});
test('public review hides pending text and approves an unusual idea once. No approval on rejection or outage',async()=>{
  const post={action:'start',hazard:'Water leak',remedy:'bird'};
  let resolve;
  const s=initial(),gate=admission(s,{hosted:true,ask:()=>new Promise(r=>resolve=r)});
  const waiting=gate.submit(post);
  assert(gate.reviewing);assert(!s.run);assert(!JSON.stringify(publicState(s)).includes('bird'));
  await assert.rejects(gate.submit(post),{status:409});
  resolve({result:{safe:true}});await waiting;
  assert.equal(s.run.remedy,'bird');assert.equal(s.run.usage.requests,1);
  for(const result of [false,undefined]){
    let attempts=0;const x=initial(),a=admission(x,{hosted:true,ask:async()=>{attempts++;return {result:{safe:result}}}});
    await assert.rejects(a.submit(post),{status:result===false?422:503});
    assert.equal(attempts,result===false?1:2);assert(!x.run&&!a.reviewing);
    await assert.rejects(a.submit({...post,remedy:'https://example.com'}),{status:422});
    assert(!JSON.stringify(x).includes('bird'));
  }
});
test('all public reviewers share a rolling limit and a released slot after an error',async()=>{
  let t=0;
  const gate=admission(initial(),{hosted:true,clock:()=>t,ask:async()=>({result:{safe:false}})});
  const submit=()=>gate.submit({...options,action:'start'});
  for(let i=0;i<6;i++)await assert.rejects(submit(),{status:422});
  await assert.rejects(submit(),{status:429});t+=60000;
  await assert.rejects(submit(),{status:422});
});
test('bad first response falls back on the same step. API key stays at InferHub and thought text never leaves transport',async()=>{
  assert.equal(modelForAttempt(1,true),model);assert.equal(modelForAttempt(1,false),fallback);
  assert.equal(modelForAttempt(2,true),fallback);
  const s=initial();start(s,options);
  const send=async(url,init)=>{
    const body=JSON.parse(init.body),primary=body.model===model;
    if(primary){
      assert.equal(new URL(url).host,'api.inferhub.dev');assert.equal(init.headers.authorization,'Bearer fixture');
    }else{
      assert.equal(body.model,fallback);assert(!init.headers.authorization);assert(!JSON.stringify(init).includes('fixture'));
    }
    return Response.json({choices:[{message:{content:primary?'malformed':JSON.stringify(scene),reasoning_content:'private-output'}}],
      usage:{total_tokens:75,prompt_tokens:20,completion_tokens:55,completion_thinking_tokens:15,cost:0.00005}});
  };
  const run=async n=>{
    const route=modelForAttempt(n,true);
    meterStart(s.run,route);
    const a=await ask('scene',promptFor(s),(...data)=>meterResponse(s.run,...data),undefined,route,{send,apiKey:'fixture'});
    accept(s,a);
  };
  await assert.rejects(run(1),SyntaxError);assert.equal(s.job.type,'scene');
  await run(2);assert.equal(s.run.calls[0].model,fallback);
  assert.equal(s.run.usage.tokens,150);assert.equal(s.run.usage.thinking,30);
  assert.equal(s.run.usage.priced,1);assert(!JSON.stringify(s).includes('private-output'));
  assert.equal(modelForAttempt(1,true),model);
});
test('a custom tool is scoped to its own incident and does not extend the global catalog',()=>{
  const s=initial();
  start(s,{...options,remedy:'bird'});advance(s);tick(s,4);
  assert(promptFor(s).available.includes('bird'));assert.equal(promptFor(s).available.length,11);
  assert.equal(tools.length,10);assert(!tools.includes('bird'));
});
test('one backpack trip, timed print, return bag in lobby, pick up tool and physically store failed tool',()=>{
  let s=initial();start(s,{...options,custom:parts});
  let full=false,printed=false,returned=false,collected=false,failed=false,stowed=false,clock,inventory;
  for(let i=0;s.run&&i<5000;i++){
    if(s.job)advance(s,1);else tick(s,.05);
    if(s.hand?.parts?.length===4){assert.equal(s.gear,'bag');full=true}
    if(s.stage==='printing'){
      assert.equal(s.room,1);assert.equal(s.hand,null);assert.equal(s.bench.length,4);
      if(!printed){printed=true;clock=s.now;s=upgrade(JSON.parse(JSON.stringify(s)))}
    }
    if(s.stage==='collecting'){
      assert(s.now-clock>=2.999);assert(s.print&&!s.hand);
      if(!s.gear&&s.room===0)returned=true;
    }
    if(s.hand?.tool){assert(returned);assert(!s.print&&!s.gear);collected=true}
    if(s.stage==='discard'){
      if(!failed){assert.equal(s.room,3);inventory={...s.stock};failed=true}
      assert(s.hand?.tool);assert.deepEqual(s.stock,inventory);
    }
    if(!stowed&&Object.keys(s.bin).length){
      stowed=true;assert.equal(s.room,1);assert(!s.hand);assert.deepEqual(s.stock,inventory);
    }
  }
  assert(full&&printed&&returned&&collected&&failed&&stowed);assert(!s.run);
  assert.equal(Object.values(s.bin).reduce((n,x)=>n+x,0),1);
  assert.deepEqual(s.reports[0].bin,s.bin);assert.equal(s.reports[0].attempts,2);
});
test('compressed routes preserve every intermediate block, through the lobby and pickup hatch',()=>{
  for(const path of [blocks(pickup,doors[5]).concat(hallway(5,2).slice(1)),hallway(4,3),hallway(2,1)]){
    const {turns}=compressMove({path});
    assert.deepEqual(blocks(...turns),path);assert(turns.length<path.length);
  }
});
test('the motion buffer moves every 30 Hz frame with a tiny pickup wait and only two waypoints',()=>{
  const buffer=motionBuffer(),a={frame:1,received:1000,now:1,speed:1,pos:[0,0],wait:1e-16,
    move:{turns:[[0,0],[10,0]],index:0,spent:0}};
  buffer.push(a);
  let last=0;
  for(let i=1;i<=29;i++){
    const t=1125+1000*i/30;const frame=buffer.sample(t);
    assert(frame.x>last);assert(Math.abs(frame.x-last-2/9)<1e-6);last=frame.x;
  }
  buffer.push({...a,received:2000,frame:2,now:2,pos:[6,0],move:{...a.move,index:6,spent:.1}});
  assert(Math.abs(buffer.sample(2125).x-20/3)<.00001);
  buffer.push({...a,received:2500,frame:3,now:2.5,pos:[10,0],move:null});
  assert.equal(buffer.sample(2700).x,10);
});
test('SSE patches preserve unchanged art and reset slow or reconnecting viewers with a full snapshot',()=>{
  const x={run:{id:'a',scene,elapsed:2},hand:{part:'Quartz'},stock:{Quartz:4}};
  const y={...x,run:{...x.run,elapsed:3},hand:null,stock:{Quartz:3}};
  const delta=changes(x,y);assert(!JSON.stringify(delta).includes('layers'));
  const merged=mergeFrame(x,delta);assert.deepEqual(merged,y);assert.equal(x.run.elapsed,2);
  const f=feed(()=>x);
  const client=()=>({events:[],writableLength:0,on(){},write(v){this.events.push(JSON.parse(v.slice(6)))}});
  const a=client(),b=client();f.join(a,true);f.join(b,true);
  assert.equal(a.events.length,1);assert.deepEqual(a.events[0].run.scene,scene);
  a.writableLength=100000;x.run.elapsed++;f.publish();
  assert.equal(a.events.length,1);assert.equal(b.events[1].delta.run.elapsed,3);
  a.writableLength=0;f.publish();assert.deepEqual(a.events[1].run.scene,scene);
});

import {practiceClock} from './world.mjs';
test('unattended practice uses 15 real minutes, resets with viewers and skips busy or pending intervals',()=>{
  const s=initial();s.speed=4;
  let ms=0;const schedule=practiceClock(s,()=>ms,()=>0);
  ms=899999;assert(!schedule.poll(0));ms++;assert(!schedule.poll(1));
  ms+=899999;assert(!schedule.poll(0));ms++;assert(!schedule.poll(0,true));
  ms+=900000;assert(schedule.poll(0));assert(s.run.automatic);assert.equal(s.job.type,'scene');
  assert(tools.includes(s.run.remedy));const id=s.run.id;
  ms+=900000;assert(!schedule.poll(0));assert.equal(s.run.id,id);
  assert(!schedule.poll(1));assert.equal(s.run.id,id);
  advance(s);while(s.run){if(s.job)advance(s);else tick(s,.05)}
  assert(s.reports[0].automatic);assert(!schedule.poll(0));assert(!s.job);
  assert(!('practiceArt' in publicState(s)));
});
test('cached practice skips drawing, wakes Pip and does not expose the remedy to the inspector',()=>{
  const s=initial();start(s,{hazard:'Giant goldfish',remedy:'Water blaster'});advance(s);
  while(s.run){if(s.job)advance(s);else tick(s,.05)}
  s.lastScene=null;
  let t=0;const timer=practiceClock(s,()=>t,()=>0);t=900000;
  assert(timer.poll(0));assert(s.run.reusedArt);assert.equal(s.stage,'waiting');
  assert(!s.job);assert.equal(s.run.calls.length,0);tick(s,4);
  assert.equal(s.job.type,'inspect');assert(!('remedy' in promptFor(s)));
});

test('three recent public lines retain failure, frustration and recovery expressions in order',()=>{
  const s=initial();start(s,{...options,custom:['Amber']});
  const faces=new Set();
  for(let i=0;s.run&&i<5000;i++){
    if(s.job)advance(s,2);else tick(s,.1);
    const {chat}=publicState(s);
    assert(chat.length<=3);
    if(!chat.length)continue;
    assert.deepEqual(chat.map(e=>e.line),s.events.slice(-3).map(e=>e.line));
    assert.equal(chat.at(-1).line,s.speech);
    for(const entry of chat)faces.add(entry.face);
  }
  assert(!s.run);
  for(const face of ['calm','thinking','oops','frustrated','cheer'])assert(faces.has(face));
  assert(s.reports[0].log.some(e=>e.line.includes('Recycle bin')));
});
test('empty shelves and the rotating recipe can recover across several hour boundaries',()=>{
  for(const minute of [0,15,30,48,59.95,127,287,478]){
    const s=legacyLab();s.now+=minute;
    for(const part of parts)s.stock[part]=0;
    start(s,options);
    for(let i=0;s.run&&i<2400;i++){
      if(s.job)advance(s);else tick(s,.2);
    }
    assert(!s.run);assert(s.reports[0].recovered);
    assert.equal(s.reports[0].dispatches.length,s.reports[0].deposits.length);
  }
});

import {cue} from './effects.mjs';
test('sound follows changes once, with silent joins and reconnects',()=>{
  const prev={frame:3,received:100,bench:[],stage:'work',gear:null};
  const now={...prev,frame:4,received:200};
  assert(!cue(null,now));assert(!cue(now,now));
  for(const [patch,sound] of [[{gear:'bag'},'zip'],[{stage:'healing'},'fixed'],[{stage:'discard'},'miss'],
    [{stage:'printing'},'printer'],[{hand:{dropAt:2}},'drop'],[{lift:{phase:'belt'}},'rollers']]){
    assert.equal(cue(prev,{...now,...patch}),sound);
    assert(!cue(prev,{...now,...patch,received:4500}));
  }
});

import {journal} from './journal.mjs';
test('journal pages have five items, stable activity and separate report details',()=>{
  const s=initial(),get=q=>journal(s,new URLSearchParams(q));
  s.lineId=50;
  s.events=Array.from({length:50},(_,i)=>({id:i+1,line:'line '+i}));
  s.notes=Array.from({length:32},(_,i)=>({hazard:String(i),note:'example'}));
  s.reports=Array.from({length:40},(_,i)=>({id:'item'+i,ended:1200-i,hazard:'Goldfish',log:s.events.slice(),
    plans:Array.from({length:7},(_,j)=>({at:j,plan:['build','apply']})),calls:[]}));
  assert.equal(get('tab=activity').items[0].id,50);
  assert.equal(get('tab=activity').items.length,5);
  assert.equal(get('tab=activity&page=0').page,1);
  s.lineId++;s.events.push({id:51,line:'new'});s.events.shift();
  assert.equal(get('tab=activity&page=2&until=50').items[0].id,45);
  assert.equal(get('tab=memory&page=999').items.length,2);
  assert.equal(get('tab=runs').pages,8);
  assert.equal(get('tab=runs').items[0].log,undefined);
  assert.equal(get('tab=summary&id=item0').report.lines,50);
  assert.equal(get('tab=summary&id=item0').report.log,undefined);
  assert.equal(get('tab=history&id=item0&page=3').items[0].id,40);
  assert.equal(get('tab=programs&id=item0&page=2').items.length,2);
  assert.equal(get('tab=summary&id=missing'),null);
});

import {mailbox,mailBrief} from './mailbox.mjs';
test('hourly mail is optional, bounded, independent of the simulation and cannot edit the rules',async()=>{
  const s=exercise();let t=1000,n=0,posts=0;
  const brief=mailBrief(s);
  assert(!JSON.stringify(brief).includes('notes'));assert(!('log' in brief.latestFirst[0]));
  const saved={...s.stock};
  const opts={clock:()=>t,save:()=>{},notify:()=>posts++,ask:async(type,d)=>{
    assert.equal(type,'letter');n++;d.currentStock.Amber=0;
    return {result:n===2?{skip:true}:{subject:'A small gripe',body:'Could we try shorter trips?',stock:{}}};
  }};
  const a=mailbox(s,opts);assert(!await a.poll(true));assert.equal(n,0);
  assert.deepEqual(await Promise.all([a.poll(),a.poll()]),[true,false]);assert.equal(n,1);
  assert.deepEqual(s.stock,saved);assert(!s.job);assert(!s.run);
  const b=mailbox(s,opts);t+=3599999;assert(!await b.poll());
  t++;assert(!await b.poll());assert.equal(n,2);assert.equal(s.letters.length,1);
  t+=3600000*24;assert(await b.poll());assert.equal(n,3);
  for(let i=0;i<25;i++){t+=3600000;await b.poll()}
  assert.equal(posts,28);assert.equal(s.letters.length,24);assert(!('letters' in publicState(s)));
  const page=journal(s,new URLSearchParams('tab=mail'));
  assert.equal(page.items.length,5);assert(!page.items[0].body);
  assert(journal(s,new URLSearchParams('tab=letter&id='+page.items[0].id)).letter.body);
  start(s,options);t+=3600000;assert(!await b.poll());assert.equal(n,28);
});

import {motorFor,soundBank} from './effects.mjs';
test('client effects are compact mono buffers with energy, headroom and no audio files',()=>{
  let bytes=0;
  const bank=soundBank({createBuffer(channels,n,rate){
    assert.equal(channels,1);assert.equal(rate,24000);
    const samples=new Float32Array(n);
    bytes+=samples.byteLength;
    return {getChannelData:()=>samples};
  }});
  for(const [name,buf] of Object.entries(bank)){
    const peak=buf.getChannelData(0).reduce((m,v)=>Math.max(m,Math.abs(v)),0);
    assert(peak>.02&&peak<1,name);
  }
  assert(bytes<2*1024*1024);
  assert(bank.hello&&bank.mail);
});
test('Pip has distinct sounds for loading, printing, recycling, forklift operation and docking',()=>{
  const s=legacyLab();s.stock.Quartz=0;
  const cues=[],motors=new Set();
  let i=0;
  const state=()=>({...structuredClone(publicState(s)),frame:i,received:i*100});
  let before=state();
  start(s,{...options,custom:parts});
  for(i=1;s.run&&i<3000;i++){
    if(s.job)advance(s,1);else tick(s,.1);
    const after=state(),name=cue(before,after);
    if(name)cues.push(name);
    motors.add(motorFor({path:s.move?.path,state:after},s.lift));
    before=after;
  }
  assert(!s.run);
  for(const name of ['wheels','print','truck','belt'])assert(motors.has(name),name);
  for(const name of ['scan','think','zip','rack','pack','place','printer','printed','latch','miss','drop','fixed',
    'keys','short','start','lift','reverse','lower','rollers','park','unlock','box','dock'])assert(cues.includes(name),name);
  for(const name of ['miss','drop','fixed','dock'])assert.equal(cues.filter(c=>c===name).length,1,name);
  assert.equal(cues.filter(c=>c==='pack').length,8);
  assert.equal(cues.filter(c=>c==='place').length,8);
  assert.equal(motorFor({state:before}),undefined);
  assert.equal(cue(before,{...before,frame:before.frame+3,stage:'discard'}),undefined);
  assert.equal(cue(before,{...before,frame:before.frame+1,lastLetter:'new'}),'mail');
});

import {syncLayout,choices,lock,measure,examples} from './dispatch.mjs';
import {layoutFor,shiftFor,layoutPeriod,advance as simulate,verdict} from './dynamics.mjs';
import {rank,parameters} from './forecaster.mjs';
import {observe,markers} from './optics.mjs';
test('camera prediction uses two marker frames and no outcome, coordinates or load',()=>{
  const layout=layoutFor(3),q=lock(layout,'B'),images=observe(q.sim);
  assert.equal(parameters,1749);
  assert(!('actual' in q));assert(!('outcome' in q));
  assert.equal(rank(images).length,125);
  assert.deepEqual(rank(images)[0].predicted,q.predicted);
  assert.deepEqual(rank(observe({...q.sim,load:3}))[0].predicted,q.predicted);
  assert.notDeepEqual(rank(images.toReversed())[0].predicted,q.predicted);
  assert.throws(()=>markers(new Uint8Array(144*96)));
  assert.deepEqual(measure(q).actual,simulate(q.sim,q.action));
  assert.deepEqual(measure({...q,predicted:[999,999,999]}).actual,measure(q).actual);
  assert.throws(()=>lock(layout,'A',0,-200));
});
test('the console sees three estimates and logs its chosen setting before motion',()=>{
  const s=shortage('Quartz'),data=promptFor(s);
  assert.deepEqual(data.forecasts,choices(s.layout,'B'));
  assert.equal(data.forecasts.length,3);
  for(const f of data.forecasts)assert.deepEqual(Object.keys(f),['id','offsetCm']);
  const result={program:['collect B','load belt','park'],say:'Bay B for quartz.',setting:-12};
  assert.throws(()=>accept(s,{result}));
  result.setting=data.forecasts[1].id;
  accept(s,{result});
  const attempt=s.run.dispatches[0].trials[0];
  assert.equal(attempt.id,result.setting);assert(!attempt.actual);
  for(let i=0;s.lift.phase!=='contact'&&i<500;i++){
    assert(!publicState(s).lift.trial.actual);tick(s,.05);
  }
  assert(attempt.measuredAt>attempt.lockedAt);assert(attempt.actual);
});
test('a collision costs 30 seconds, records a failed trial and can recover after reload',()=>{
  let s=shortage('Copper');s.layout=layoutFor(7);advance(s);
  for(let i=0;i<400&&s.lift.phase!=='impact';i++)tick(s,.05);
  assert.equal(s.lift.phase,'impact');assert.equal(s.run.collisions,1);
  const start=s.now;
  tick(s,12);s=upgrade(JSON.parse(JSON.stringify(s)));
  tick(s,17.9);
  assert.equal(s.lift.phase,'impact');assert(!s.hand);assert.equal(s.stock.Copper,0);
  assert.equal(s.run.deposits.length,0);
  tick(s,.1);assert.equal(s.lift.phase,'forecast');
  assert.equal(s.lift.started-start,30);assert.equal(s.lift.trial.attempt,1);
  for(let i=0;s.run&&i<2000;i++){if(s.job)advance(s);else tick(s,.1)}
  assert.equal(s.reports[0].collisions,1);
  assert.deepEqual(s.reports[0].dispatches[0].trials.map(t=>t.outcome),['impact','aligned']);
  assert.equal(s.reports[0].deposits.length,1);
});
test('warehouse shifts every five wall-clock minutes and waits until dispatch is complete',()=>{
  assert.equal(layoutPeriod,300000);
  const s=initial();syncLayout(s,layoutPeriod-1);assert.equal(s.layout.epoch,0);
  syncLayout(s,layoutPeriod);assert.deepEqual(s.layout,{...shiftFor(1),changed:layoutPeriod,since:s.now});
  s.job={type:'dispatch'};syncLayout(s,2*layoutPeriod);assert.equal(s.layout.epoch,1);
  s.job=null;s.lift={};syncLayout(s,2*layoutPeriod);assert.equal(s.layout.epoch,1);
  s.lift=null;syncLayout(s,2*layoutPeriod);assert.equal(s.layout.epoch,2);
  for(let e=0;e<16;e++){
    const a=shiftFor(e),b=shiftFor(e+1);
    assert.notEqual(a.width,b.width);
    for(const key of ['height','speed','rackX'])for(let i=0;i<4;i++)assert.notEqual(a[key][i],b[key][i]);
  }
});
test('the replay compares alternative controls under identical conditions without forced outcomes',()=>{
  const fixtures=examples();
  assert.deepEqual(fixtures.map(x=>x.variants[0].outcome),['aligned','impact','short']);
  for(const {variants,layout,bay} of fixtures){
    for(const q of variants){
      assert.deepEqual(q.sim,variants[0].sim);
      assert.equal(verdict(simulate(q.sim,q.action)),q.outcome);
      assert.deepEqual(rank(observe(q.sim)).find(p=>p.id===q.id).predicted,q.predicted);
    }
    assert.equal(lock(layout,bay).id,variants[0].id);
  }
});

import {sharedShift,book,batch,authorize,optionsFor,clearance,activeRun,testRoute,margin} from './trials.mjs';
import {visibleRoutes,playback,trialSeconds,pathPoint} from './fulfillment.mjs';
import {warehouseClock} from './warehouse-clock.mjs';
import {publicComment} from './world.mjs';
import {bubbleText,spokenPrefix,readSpeech} from './speech.mjs';

test('one shared batch, three camera groups cover every route and always show the fastest safe one',()=>{
  let now=6000000*layoutPeriod+7000;
  const state={layout:shiftFor(6000000)},clock=warehouseClock(state,()=>now);
  const page=clock.page(new URLSearchParams());
  assert.equal(page.book.runs.length,10);assert(page.book.best);
  assert.equal(clock.page(new URLSearchParams('bay=Q')),null);
  const fresh=clock.page(new URLSearchParams('since='+page.key));
  assert(!fresh.book&&!fresh.layout);
  const seen=new Set();
  for(let i=0;i<3;i++){
    const v=clock.page(new URLSearchParams());
    const a=activeRun(state.layout,now);
    assert.equal(a.bay,v.bay);
    const group=visibleRoutes(v.book.best,v.group);
    assert(group.includes(a.number));
    assert.equal(group[0],page.book.best);assert.equal(new Set(group).size,4);
    group.forEach(n=>seen.add(n));
    now+=trialSeconds*1000;
  }
  assert.equal(seen.size,10);
  assert.notEqual(clock.page(new URLSearchParams()).bay,page.bay);
  const saved=JSON.stringify(page);
  state.layout=shiftFor(6000001);clock.scan();
  assert.notEqual(clock.page(new URLSearchParams('since='+page.key)).key,page.key);
  assert.equal(JSON.stringify(page),saved);
});
test('the previous winning path stays in view without dropping any alternatives',()=>{
  for(let best=1;best<=10;best++)for(let prior=1;prior<=10;prior++){
    const groups=[1,5,9].map(group=>visibleRoutes(best,group,prior));
    assert(groups[0].includes(prior));
    assert(groups.every(g=>g[0]===best&&new Set(g).size===4));
    assert.equal(new Set(groups.flat()).size,10);
  }
});
test('moved boxes really block old lanes, while untouched trials still pass',()=>{
  const layout=shiftFor(6000000),page=book(layout,'A');
  const old=page.runs[page.best-1],before=structuredClone(old);
  assert(old.safe);
  assert(testRoute(layout,'A',old.trial).safe);
  const copy=structuredClone(layout);
  copy.debris[old.trial.nearest].x=old.trial.lane;
  const changed=testRoute(copy,'A',old.trial);
  assert.equal(changed.reason,'blocked');assert(!changed.safe);assert(!changed.trial.actual);
  const scene=playback({...changed,bay:'A'},trialSeconds);
  assert.equal(scene.pose.phase,'blocked');assert(scene.pose.z>copy.debris[changed.trial.nearest].z);
  assert(clearance(copy,old.trial.lane).gap<0);
  const alt=batch(copy,'A');
  assert(alt.best);assert.notEqual(alt.best,page.best);
  assert.deepEqual(old,before);
  assert.notDeepEqual(alt.runs.map(r=>r.trial.predictedGap),page.runs.map(r=>r.trial.predictedGap));
});
test('clearance predictions do not know floor grip, and the simulator sometimes disagrees',()=>{
  const layout=shiftFor(6000000);
  const dry=batch({...layout,grip:1.18},'B'),slick=batch({...layout,grip:.79},'B');
  assert.deepEqual(dry.runs.map(r=>r.trial.predictedGap),slick.runs.map(r=>r.trial.predictedGap));
  assert.notDeepEqual(dry.runs.map(r=>r.trial.gap),slick.runs.map(r=>r.trial.gap));
  for(const {trial:q,safe} of [...dry.runs,...slick.runs])if(safe){
    assert(q.predictedGap>=margin&&q.gap>=margin&&q.outcome==='aligned');
  }
});
test('Pip must collect the approved route card, bring it back, park and deliver exactly one box',()=>{
  for(const {part,bay} of bays){
    let s=shortage(part);s.layout=sharedShift(6000000);
    const forecasts=promptFor(s).forecasts,page=book(s.layout,bay);
    assert.equal(forecasts[0].id,page.best);
    assert.deepEqual(forecasts,optionsFor(s.layout,bay));
    const command={program:['collect '+bay,'load belt','park'],say:'This route gives me room to turn.'};
    assert.throws(()=>accept(s,{result:{...command,setting:page.best%10+1}}),/quickest/);
    assert(!s.ticket&&!s.lift);
    accept(s,{result:{...command,setting:page.best}});
    assert(s.ticket&&!s.lift&&s.move.leg==='read');
    const seen=new Set();
    for(let i=0;i<1800&&!s.stock[part];i++){
      const at=s.pos;
      tick(s,.05);
      assert(distance(s.pos,at)<=1);
      if(s.ticket?.carrying)seen.add('card');
      if(s.lift){
        assert(!s.gear&&!s.ticket);
        assert.equal(s.lift.trial.number,page.best);
        seen.add(s.lift.phase);
      }
      if(i===11||i===92)s=upgrade(structuredClone(s));
    }
    assert.equal(s.stock[part],1);
    for(const step of ['card','drive','contact','carry','park','ready'])assert(seen.has(step),step);
    assert.equal(s.lastRoute.number,page.best);
    assert.equal(s.run.dispatches[0].trials[0].outcome,'aligned');
    assert.equal(s.run.deposits.length,1);
  }
});
test('a changed layout invalidates the ticket before any dispatch',()=>{
  const s=shortage();s.layout=shiftFor(6000000);
  const setting=promptFor(s).forecasts[0].id;
  accept(s,{result:{setting,program:['collect A','load belt','park'],say:'I’m bringing the route.'}});
  tick(s,.45);assert(s.ticket.carrying);
  const epoch=s.layout.epoch;
  syncLayout(s,(epoch+1)*layoutPeriod);
  assert.throws(()=>authorize(s.layout,'A',setting,epoch),/changed/);
  tick(s,2.5);assert(!s.ticket&&!s.lift);assert.equal(s.run.dispatches.length,0);
  assert.equal(s.stock.Copper,0);
});
test('only the public comment streams, with bounded first sentence and full journal copy',async()=>{
  const line='That drip is coming from the pipe. My raincoat can sit this one out.';
  assert.equal(bubbleText(line),'That drip is coming from the pipe.');
  const long=Array.from({length:40},(_,i)=>'word'+i).join(' ');
  assert.equal(publicComment(long).split(' ').length,30);
  assert.equal(bubbleText(long).split(' ').length,14);
  assert.equal(spokenPrefix('{"note":{"say":"ignore this "}}'),'');
  assert.equal(spokenPrefix('{"say":"<think>hidden</think> "'),'');
  assert.equal(publicComment('<think>private</think>'),'');
  const data={say:line,tool:'Water blaster'};
  const deltas=[{reasoning_content:'never display this'},...Array.from(JSON.stringify(data),content=>({content}))];
  const payload=deltas.map(delta=>JSON.stringify({choices:[{delta}]})).concat('{"usage":{"total_tokens":88}}','[DONE]').map(x=>'data: '+x+'\r\n\r\n').join('');
  const response=()=>new Response(new ReadableStream({start(c){
    const bytes=new TextEncoder().encode(payload);
    for(let i=0;i<bytes.length;i+=17)c.enqueue(bytes.slice(i,i+17));c.close();
  }}),{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
  const lines=[];
  const s=initial();start(s,options);advance(s);tick(s,4);
  const result=await ask('inspect',promptFor(s),()=>{},undefined,model,{apiKey:'fixture',
    send:async(url,req)=>{const body=JSON.parse(req.body);assert.equal(body.stream,true);return response()},
    onSpeech:text=>lines.push(text)});
  assert(lines.length>2);assert.equal(lines.at(-1),bubbleText(line));
  assert(lines.every(l=>line.startsWith(l)));assert.equal(result.tokens,88);
  accept(s,result);assert.equal(s.run.log.at(-1).line,line);
  assert.equal(publicState(s).remarks.at(-1).line,line);
  const fallbackReply=await readSpeech(Response.json({choices:[{message:{content:'{}'}}]}),()=>assert.fail());
  assert.equal(fallbackReply.choices[0].message.content,'{}');
});

import {submissionLog} from './submissions.mjs';
test('submission IDs stay private, survive reloads and rotate after inactivity',()=>{
  const now=Date.now(),log=submissionLog();
  const cookies=log.record('a','pip_browser=madeup; pip_session=madeup',now).map(v=>v.split(';')[0]).join('; ');
  const [a]=log.snapshot(now);
  assert.notEqual(a.client,'madeup');
  assert.notEqual(a.session,'madeup');
  assert.equal(publicState({...initial(),submissions:[a]}).submissions,undefined);
  const next=submissionLog(log.snapshot(now));
  next.record('b',cookies,now+60000);
  next.record('c',cookies,now+1860001);
  next.record('d','',now+1860002);
  const [,b,c,d]=next.snapshot(now+1860002);
  assert.equal(b.session,a.session);assert.equal(b.client,a.client);
  assert.equal(c.client,a.client);assert.notEqual(c.session,a.session);
  assert.notEqual(d.client,a.client);
  next.record('e',cookies,now+31*86400000);
  const rows=next.snapshot(now+31*86400000);
  assert.equal(rows.length,1);assert.notEqual(rows[0].client,a.client);
  for(let i=0;i<510;i++)next.record(String(i),'',now+31*86400000+i);
  assert.equal(next.snapshot().length,500);
});

import {pilot,advancePilot,deliveryPose,observations} from './crossing.mjs';
import {predictWalk} from './walker-model.mjs';
import {barrier,canPlace,launchTrial,privateDrive} from './reroute.mjs';

function scenario(debris){
  const layout=shiftFor(6000000);
  if(debris)layout.debris=debris;
  const b=batch(layout,'A');
  return {layout,book:b,row:{...b.runs[(b.best??1)-1],bay:'A'}};
}
test('the crossing model uses only observed markers and the paused clock survives checkpoints',()=>{
  const forecast=predictWalk(...observations(32,7));
  assert.deepEqual(forecast.map(f=>f.lead),[.25,.5,.75,1,1.25,1.5]);
  const {row}=scenario(),lift={bay:'A',trial:row.trial,started:170};
  let found=false;
  for(let seed=1;seed<10&&!found;seed++){
    lift.pilot=pilot(seed);
    for(let i=0;i<270&&!found;i++){
      advancePilot(lift,lift.pilot,i/10);
      if(lift.pilot.rate===0){
        const saved=structuredClone(lift);
        const first=deliveryPose(lift,170+i/10),next=deliveryPose(saved,170+i/10+.05);
        assert.equal(first.z,next.z);assert.equal(first.x,next.x);
        advancePilot(lift,lift.pilot,65);
        advancePilot(saved,saved.pilot,65);
        assert.deepEqual(lift.pilot,saved.pilot);
        assert.equal(deliveryPose(saved,235).phase,'ready');
        found=true;
      }
    }
  }
  assert(found);
});
test('a full barrier blocks every lane and removing a box opens a route without teleporting',()=>{
  const b=barrier(),closed=scenario(b);
  assert.equal(closed.book.passed,0);
  const d=privateDrive(launchTrial(closed,closed.row,10));
  assert.equal(d.step(8).pose.z,aisle);
  const open=scenario(b.filter((o,i)=>i!==3));
  assert(open.book.best);
  d.change(open.row);
  assert.equal(d.frame.pose.z,aisle);
  assert.equal(d.step(60).pose.phase,'ready');
});
test('a loaded truck waits for space, replans and returns with the same carton',()=>{
  const s=scenario();
  const d=privateDrive(launchTrial(s,s.row,0));
  for(let i=0;i<700&&d.frame.pose.phase!=='carry';i++)d.step(.05);
  assert.equal(d.frame.pose.phase,'carry');
  const position=f=>[f.pose.x,f.pose.z,f.pose.yaw,f.pose.h,...f.pose.cargo].map(v=>v.toFixed(8));
  const before=position(d.frame);
  const next=scenario([{x:s.row.trial.lane,z:-18.1,yaw:0}]);
  assert.notEqual(next.row.trial.lane,s.row.trial.lane);
  d.change(null);
  assert.deepEqual(position(d.step(3)),before);
  d.change(next.row);
  assert.deepEqual(position(d.frame),before);
  let crossed=false;
  for(let i=0;i<800&&d.frame.pose.phase!=='ready';i++){
    const f=d.step(.05);
    if(Math.abs(f.pose.z+18.1)<.15){
      assert.equal(f.pose.phase,'carry');
      assert(Math.abs(f.pose.x-pathPoint(next.row.trial,f.pose.z).x)<.001);
      assert(!canPlace(f,barrier()));crossed=true;
    }
  }
  assert(crossed);assert.equal(d.frame.pose.phase,'ready');
});

test('run summaries show crossing counts without exposing the patrol state',()=>{
  const reports=[{id:'test',dispatches:[{}, {number:2,part:'Copper',patrol:{seed:20,checks:75,stops:3,yieldSeconds:3.8}}]}];
  const page=journal({...initial(),reports},new URLSearchParams('tab=summary&id=test'));
  assert.deepEqual(page.report.crossings,[{route:2,part:'Copper',checks:75,stops:3,wait:3.8}]);
});

import {inspector} from './inspector.mjs';
test('a depth-only edit changes the steering curve and the selected route',()=>{
  // Fixed before/after fixture for the original depth-only regression.
  const layout={...shiftFor(6000000),grip:1.124876319852192,debris:[
    {x:-4.610031304974109,z:-20.724052615624387,yaw:.21667624230030924},
    {x:.8945250472286717,z:-17.575268509350717,yaw:.4569913002778776},
    {x:3.4985062236431985,z:-20.034291087368036,yaw:.2230582821648568}
  ]},before=batch(layout,'A');
  const old=layout.debris[1].x;
  layout.debris[1].z=-23.25;
  const after=batch(layout,'A'),q=after.runs[after.best-1].trial;
  assert.equal(layout.debris[1].x,old);
  assert.notEqual(after.best,before.best);
  assert.notEqual(q.bend,0);
  assert(Math.abs(pathPoint(q,-17).x-pathPoint(q,-22).x)>1);
  const p=liftPose({trial:q,bay:'A',started:0},4.8);
  assert(Math.abs(pathPoint(q,p.z).x-p.x)<.00001);
});
test('the patrol changes depth and width, pauses and avoids boxes',()=>{
  const layout=shiftFor(6000011);
  const path=Array.from({length:801},(_,i)=>inspector(layout.epoch,i/10,layout.debris));
  const span=k=>Math.max(...path.map(p=>p[k]))-Math.min(...path.map(p=>p[k]));
  assert(span('x')>6&&span('z')>4);
  assert(path.some(p=>p.paused));
  assert(path.every(p=>layout.debris.every(b=>Math.hypot(p.x-b.x,p.z-b.z)>1)));
});

test('restore upgrades a pre-QR layout only after the active truck parks',()=>{
  const s=initial(),ms=layoutPeriod*12+7000;
  syncLayout(s,ms);
  const old=s.layout;
  delete old.crew;
  for(const b of old.debris)delete b.parcel;
  s.lift={};syncLayout(s,ms+1000);assert.equal(s.layout,old);
  s.lift=null;syncLayout(s,ms+2000);
  assert.notEqual(s.layout,old);assert.equal(s.layout.epoch,old.epoch);
  assert.ok(s.layout.crew>=4&&s.layout.debris.every(b=>b.parcel));
  const upgraded=s.layout;
  syncLayout(s,ms+3000);assert.equal(s.layout,upgraded);
});

import {PerspectiveCamera,OrthographicCamera} from 'three';
import {spatialLevel,roomSounds} from './spatial.mjs';
import {effects} from './effects.mjs';
import {homePlayers} from './match.mjs';

test('spatial mix follows the actual lens, view offset, dock, zoom and selected pane',()=>{
  const p={x:0,y:0,z:0};
  const cam=new PerspectiveCamera(26,1.6,.1,500);
  cam.position.z=14;cam.updateMatrixWorld();
  const level=(x=0,z=0,region)=>spatialLevel(cam,{x,y:0,z},region);
  assert.equal(level().gain,1);
  assert(level(-2).pan<0&&level(2).pan>0);
  assert(level(0,-42).gain<level().gain);
  for(const [x,z] of [[6,0],[0,16],[0,-121]])assert.equal(level(x,z).gain,0);
  assert.equal(level(2,0,{crop:.6}).gain,0);
  assert.equal(level(0,0,{center:-.5,width:.5}).pan,-.5);
  cam.setViewOffset(1200,750,1200,0,1200,750);
  assert.equal(level().gain,0);
  const overhead=new OrthographicCamera(-20,20,20,-20,.1,90);
  overhead.position.z=36;overhead.updateMatrixWorld();
  assert.equal(spatialLevel(overhead,p).gain,0);
  overhead.zoom=5;overhead.updateProjectionMatrix();
  assert.equal(spatialLevel(overhead,p).gain,1);
  const cab=new PerspectiveCamera(77,1.6,.04,65);
  cab.position.z=4;cab.updateMatrixWorld();
  assert(spatialLevel(cab,p).gain>.9);
  cab.rotation.y=Math.PI;cab.updateMatrixWorld();
  assert.equal(spatialLevel(cab,p).gain,0);
});

test('the kick stays at the worker, not the moving ball or the other warehouse',()=>{
  const p={x:2,z:-20,phase:'drive',play:{kicks:2,serial:3,ball:{x:6,z:-21}}};
  const room={pose:p,x:-10,z:-4},sounds=[];
  const sample=before=>roomSounds(room,before,(...a)=>sounds.push(a),()=>{});
  const first=sample();
  assert.equal(sounds.length,0);
  Object.assign(p.play,{kicks:3,kickAge:.05,kickPoint:{x:-1,z:-17}});
  const next=sample(first);
  assert.deepEqual(sounds,[['kick',{x:-11,y:.38,z:-21}]]);
  sample(next);
  assert.equal(sounds.length,1);
});

test('muted, hidden and offscreen rooms stay silent. Returning starts motors without replaying a crash',async t=>{
  const sources=[],controls={},attrs={};
  const param=()=>({value:0,setTargetAtTime(x){this.value=x}});
  const node=()=>({connect(){},disconnect(){}});
  class SilentContext{
    state='running';currentTime=0;
    createGain(){return {...node(),gain:param()}}
    createStereoPanner(){return {...node(),pan:param()}}
    createBuffer(_,n){return {getChannelData:()=>new Float32Array(n)}}
    createBufferSource(){
      const a={...node(),playbackRate:param(),start(){sources.push(this)},stop(time){this.end=time}};
      return a;
    }
    async resume(){this.state='running'}
    async suspend(){this.state='suspended'}
  }
  const doc={hidden:false,addEventListener:(name,f)=>controls[name]=f};
  for(const [key,value] of Object.entries({document:doc,AudioContext:SilentContext,localStorage:{getItem:()=>'off',setItem(){}}})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key]});
  }
  const button={replaceChildren(){},contains:()=>false,setAttribute:(k,v)=>attrs[k]=v};
  const play=effects(button,()=>{},msg=>assert.fail(msg));
  const camera=new PerspectiveCamera(26,1.5,.01,150);
  camera.position.z=19;camera.updateMatrixWorld();
  const room={id:'truck',pose:{x:0,z:0,phase:'drive'}};
  const render=ms=>play(ms,camera,[room]);
  controls.pointerdown({});render(1);assert.equal(sources.length,0);
  button.onclick();await Promise.resolve();render(2);
  assert.equal(sources.length,1);assert(sources[0].loop);
  room.pose.phase='impact';render(20);
  assert.equal(sources.length,2);assert(!sources[1].loop);
  camera.position.x=17;camera.updateMatrixWorld();render(53);
  assert(sources.every(a=>a.end<.05));
  room.pose.phase='drive';render(87);
  room.pose.phase='impact';render(120);
  camera.position.x=0;camera.updateMatrixWorld();render(154);
  assert.equal(sources.length,2);
  room.pose.phase='drive';render(187);assert.equal(sources.length,4);
  doc.hidden=true;controls.visibilitychange();assert(sources.every(a=>a.end<.05));
  doc.hidden=false;render(230);assert.equal(sources.length,5);
  button.onclick();assert.equal(attrs['aria-pressed'],'false');
  assert(sources.every(a=>a.end<.05));
});

test('blue home truck parks between two measured impacts and a delivery without teleporting',()=>{
  const epoch=5994987,layout={...sharedShift(epoch),since:0,changed:epoch*layoutPeriod};
  let wall=layout.changed;
  const clock=warehouseClock({layout},()=>wall),render=homePlayers();
  const seen=[],phases=new Set(),original=JSON.stringify(book(layout,'D'));
  let state,prev;
  for(let i=0;i<1800&&seen.length<4;i++){
    wall=layout.changed+i*100;
    if(i%10===0){
      const next=clock.frame();
      if(next.simulation.start!==state?.simulation.start){
        if(prev)assert.equal(prev.phase,'ready');
        const {bay,trial}=next.simulation;
        seen.push(testRoute(layout,bay,trial).reason);
      }
      state={layout,...next};
    }
    const p=render(state,i/10,wall).twin.pose;
    if(prev)assert(Math.hypot(p.x-prev.x,p.z-prev.z)<.72);
    if(i===210){
      const late=homePlayers()(JSON.parse(JSON.stringify(state)),i/10,wall).twin.pose;
      assert.deepEqual([late.x,late.z,late.phase],[p.x,p.z,p.phase]);
    }
    phases.add(p.phase);prev=p;
  }
  assert.deepEqual(seen.slice(0,4),['impact','impact','aligned','impact']);
  assert(phases.has('return')&&phases.has('belt'));
  assert.equal(JSON.stringify(book(layout,'D')),original);
});

test('a blocked truck cannot jump to alignment or the belt',()=>{
  const layout=sharedShift(5994987),page=book(layout,'D');
  const trial={...page.runs[page.best-1].trial,blockedZ:-18.5};
  const lift={trial,started:0,bay:'D'};
  let stop;
  for(let i=0;i<=680;i++){
    const p=liftPose(lift,i/10);
    if(p.phase==='blocked')stop??=p;
    if(stop)assert.deepEqual([p.phase,p.x,p.z],['blocked',stop.x,stop.z]);
  }
  assert(stop);
});

import {connectWarehouse,updateShipment} from './world.mjs';
import {dispatcher} from './fleet.mjs';

function fleetShortage(part){
  const s=initial();
  assert(s.fleet);
  s.stock[part]=0;
  start(s,{...options,custom:[part]});
  for(let i=0;i<1800&&!s.lift;i++){
    assert.notEqual(s.job?.type,'dispatch');
    if(s.job)advance(s);else tick(s,.05);
  }
  assert.equal(s.room,5);assert.equal(s.lift.phase,'queued');
  return s;
}
function receipt({order,part}){
  return {order,part,run:'shift',phase:'ready',truck:3,lot:2,pickup:'E02',drop:'F10',attempts:2,
    requested:0,picked:20e9,received:90e9,cleared:94e9};
}
test('Pip only opens the hatch for the matching physical receipt, then deposits once',()=>{
  for(const part of parts){
    let s=fleetShortage(part);
    const ticket=receipt(s.lift);
    for(const patch of [{order:'another'}, {part:'Unknown'}, {lot:0}, {received:null}, {cleared:1}, {drop:'B04'}]){
      updateShipment(s,{...ticket,...patch});
      tick(s,3);
      assert(!s.hand&&!s.move);assert.equal(s.stock[part],0);
      assert(!s.lift.receipt);
    }
    updateShipment(s,{...ticket,phase:'carrying'});
    tick(s,7);assert.equal(s.lift.phase,'carrying');
    updateShipment(s,{...ticket,phase:'unloading'});
    tick(s,7);assert.equal(s.lift.phase,'unloading');assert.equal(s.stock[part],0);
    assert(updateShipment(s,ticket));
    assert.equal(s.lift.phase,'belt');
    s=upgrade(JSON.parse(JSON.stringify(s)));connectWarehouse(s);
    assert(!updateShipment(s,ticket));
    let collected=false;
    for(let t=0;t<250&&!s.stock[part];t++){
      tick(s,.05);
      if(s.hand?.box){assert.equal(s.hand.order,ticket.order);assert.equal(s.stock[part],0);collected=true}
    }
    assert(collected);assert.equal(s.room,2);assert.equal(s.stock[part],1);
    assert.equal(s.run.dispatches.length,1);
    assert.equal(s.run.deposits.length,1);
    assert.equal(s.run.deposits[0].order,ticket.order);
    assert(!updateShipment(s,ticket));assert.equal(s.stock[part],1);
  }
});
test('a lost warehouse connection retries the same order and never credits time alone',async t=>{
  const s=fleetShortage('Quartz'),order=s.lift.order;
  let attempts=0;
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    assert.equal(url.pathname,'/internal/supply');
    assert.deepEqual(JSON.parse(body),{order,part:'Quartz'});
    if(!attempts++)throw Error('down');
    return Response.json(receipt(s.lift));
  });
  const poll=()=>dispatcher('http://localhost',s,()=>{},()=>{});
  await poll()();
  assert.equal(s.lift.phase,'offline');
  tick(s,350);
  assert(!s.hand&&!s.move);assert.equal(s.stock.Quartz,0);
  await poll()();assert.equal(s.lift.phase,'belt');
  await poll()();assert.equal(attempts,2);
});
test('migrating an old dispatch requests a new pallet without crediting the demo',()=>{
  const s=shortage();
  advance(s);assert(s.lift.trial);
  connectWarehouse(s);
  tick(s,2);assert(s.lift.order);assert(!s.lift.trial);
  assert.equal(s.stock.Copper,0);assert.equal(s.lift.part,'Copper');
});

import {openGarden,orderBox,receiveBox,storeBox} from './garden.mjs';

function gardenReceipt(ticket){
  return {...receipt(ticket),truck:4,pickup:'G01',drop:'P01',slot:1,qty:1};
}
test('garden reserves space for returned items and gives shortages priority',()=>{
  const s=initial();openGarden(s);
  assert(!orderBox(s));
  s.stock.Copper-=2;s.hand={part:'Copper',parts:['Copper']};s.bench=['Copper'];
  assert(!orderBox(s));
  s.stock.Cobalt=9;s.stock.Quartz=8;s.garden.priority=['Cobalt'];
  assert(orderBox(s));assert.equal(s.garden.ticket.part,'Cobalt');
  assert(!orderBox(s));
  s.garden.ticket=null;s.stock.Amber=0;
  assert(orderBox(s));assert.equal(s.garden.ticket.part,'Amber');
});
test('a supported garden transfer stores one box across a restart while Pip keeps working',()=>{
  let s=initial();openGarden(s);start(s,options);
  s.stock.Copper=9;s.hand={part:'Amber'};s.stock.Amber--;
  const {room,stage}=s;
  assert(orderBox(s));
  const t=gardenReceipt(s.garden.ticket);
  assert.equal(t.part,'Copper');
  for(const patch of [{truck:3},{drop:'B04'},{part:'Quartz'},{order:'old'},{received:null},{qty:2},{slot:0},{phase:'unloading'}]){
    receiveBox(s,{...t,...patch});s.now+=3;
    assert(!s.garden.ticket.receipt);assert(!storeBox(s));assert.equal(s.stock.Copper,9);
  }
  assert(receiveBox(s,t));assert.equal(s.garden.ticket.phase,'belt');
  s=upgrade(JSON.parse(JSON.stringify(s)));openGarden(s);
  assert(!receiveBox(s,t));assert(!storeBox(s));
  s.now+=2;assert(storeBox(s));assert(!storeBox(s));assert(!receiveBox(s,t));
  assert.equal(s.garden.stored,1);assert.equal(s.garden.last.order,t.order);
  assert.equal(s.stock.Copper,10);assert.equal(s.run.deposits.length,1);assert.equal(s.run.dispatches.length,1);
  assert.deepEqual(s.hand,{part:'Amber'});assert.equal(s.room,room);assert.equal(s.stage,stage);
});
test('automatic delivery retries one order after an outage without requiring a running garden task',async t=>{
  const s=initial();openGarden(s);s.stock.Quartz--;
  let order;
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const request=JSON.parse(body);
    if(!order){order=request;throw Error('down')}
    assert.deepEqual(request,order);
    return Response.json(gardenReceipt(request));
  });
  const poll=()=>dispatcher('http://localhost',s,()=>{},()=>{})();
  await poll();assert.equal(s.garden.ticket.phase,'offline');
  s.now+=60;await poll();assert.equal(s.garden.ticket.phase,'belt');assert.equal(s.stock.Quartz,9);
  s.now+=2;await poll();await poll();
  assert.equal(s.garden.ticket,null);assert.equal(s.stock.Quartz,10);
  assert.equal(s.garden.stored,1);assert.equal(s.lift,null);
});
test('an open Cobalt order survives switching from the console to the garden truck',()=>{
  const s=fleetShortage('Cobalt');
  const {order,part}=s.lift;
  updateShipment(s,{...receipt(s.lift),truck:1,phase:'assigned',attempts:3,problem:'blocked',pickup:'A12',drop:'B04'});
  openGarden(s);openGarden(s);
  assert.equal(s.lift,null);assert.equal(s.garden.ticket.order,order);
  assert(!orderBox(s));assert.equal(s.stock[part],0);
  const ticket=gardenReceipt({order,part});
  assert(receiveBox(s,ticket));s.now+=2;assert(storeBox(s));
  assert.equal(s.run.dispatches.length,1);assert.equal(s.run.dispatches[0].shipment.truck,4);
  assert.equal(s.stock[part],1);assert.equal(s.run.deposits[0].order,order);
  tick(s,1);assert.equal(s.run.restockPart,null);
  const arrived=fleetShortage('Cobalt');updateShipment(arrived,receipt(arrived.lift));
  openGarden(arrived);
  assert.equal(arrived.lift.phase,'belt');assert(!orderBox(arrived));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {forecast,trajectory} from '../caretaker/flight.mjs';
import {orb,radius,bounce,drift,boundaries,distance} from '../caretaker/arena.mjs';
import {flick} from '../caretaker/throw.mjs';
import {driver} from '../caretaker/driver.mjs';
import {odometer,sense} from '../caretaker/instruments.mjs';
import {shiftFor} from '../caretaker/dynamics.mjs';
import {ballGame} from '../caretaker/ball-game.mjs';
import {barrier} from '../caretaker/reroute.mjs';

const layout=shiftFor(6001990),room=boundaries(layout),dt=1/120;
const bot={x:0,z:-14.7,travel:0,yaw:Math.PI},person={x:5,z:-20,yaw:0};

test('exported motion network agrees with the training implementation',()=>{
  const {input,expected}=JSON.parse(readFileSync(new URL('./flight-parity.json',import.meta.url)));
  assert.equal(input.length,6);
  for(const [i,x] of input.entries()){
    const y=trajectory(x.slice(0,4),x.slice(4,8))(3*x[8]);
    assert.equal(y.length,4);
    y.forEach((v,k)=>assert.ok(Math.abs(v-expected[i][k])<.0001));
  }
});

test('a low ball pushes a carton, a high one clears it, and walls and floor reflect it',()=>{
  for(const y of [radius,3.75]){
    const b=orb(-2,-19,4,0,y),box={x:0,z:-19,yaw:0};
    for(let i=0;i<60;i++){bounce(b,dt,room,[box],1);drift([box],dt,room,1)}
    if(y===radius){assert.ok(box.x>.05);assert.ok(b.vx<=0)}
    else {assert.equal(box.x,0);assert.ok(b.y>2)}
  }
  const b=orb(room.edge-.32,-19,3,0,radius);
  assert.equal(bounce(b,dt,room,[],1),'wall');
  assert.ok(b.vx<0);
  const falling=orb(0,-20,0,0,radius+.001,-5);
  assert.equal(bounce(falling,dt,room,[],1),'floor');
  assert.ok(falling.vy>0);
  const roll=grip=>{
    const r=orb(0,-20,2,0,radius);
    for(let i=0;i<120;i++)bounce(r,dt,room,[],grip);
    return r.x;
  };
  assert.ok(roll(.67)>roll(1.23));
});

test('ceiling-height throws reflect off angled rack faces, posts and walls',()=>{
  for(let i=0;i<50;i++){
    const rm=boundaries(shiftFor(6001990+i));
    for(const r of rm.fixed.slice(5)){
      const c=Math.cos(r.yaw),s=Math.sin(r.yaw);
      for(const across of [0,1.32,-1.32,1.49,-1.49]){
        const b=orb(r.x+s*1.15+c*across,r.z+c*1.15-s*across,-s*6.5,-c*6.5);
        let event;
        for(let j=0;j<6&&!event;j++)event=bounce(b,dt,rm,[],1);
        assert.equal(event,'rack');
        assert.ok(b.vx*s+b.vz*c>4.9);
        assert.ok((b.x-r.x)*s+(b.z-r.z)*c>=r.d+radius);
      }
    }
  }
  const b=orb(room.edge-.32,-19,6.6,0);
  assert.equal(bounce(b,dt,room,[],1),'wall');
  assert.ok(b.vx<0&&b.x<room.edge-radius);
});

test('a single drag across a rack stops on the near face and releases into a rebound',()=>{
  const r=room.fixed[5],c=Math.cos(r.yaw),s=Math.sin(r.yaw);
  const pos=d=>({x:r.x+s*d,z:r.z+c*d});
  const g=ballGame(layout,7);
  assert.ok(g.hold(pos(3)));
  assert.ok(g.hold(pos(-1.45)));
  assert.ok(distance(g.frame().ball,pos(r.d+radius))<.001);
  g.release({x:-s*6.6,z:-c*6.6});
  const f=g.step(.1);
  assert.equal(f.event,'rack');
  assert.ok(distance(f.ball,r)>1.48);
});

test('both forecasts turn back at the measured shelf without crossing its face',()=>{
  const r=room.fixed[5],c=Math.cos(r.yaw),s=Math.sin(r.yaw);
  const samples=[3,2.5,2].map(d=>orb(r.x+s*d,r.z+c*d,0,0,radius));
  const view=driver()(sense(room,bot,[],person,samples.at(-1)));
  assert.ok(view.map.racks.some(o=>distance(o,r)<.02));
  for(const physics of [false,true]){
    const path=forecast(samples,view.map,physics);
    const gaps=path.slice(0,7).map(b=>(b.x-r.x)*s+(b.z-r.z)*c-r.d-radius);
    assert.ok(Math.min(...gaps)>-.02&&Math.min(...gaps)<.14);
    assert.ok(gaps[0]>gaps[1]&&gaps[6]>gaps[2]+.6);
  }
});

test('a crate cuts the ball track, including unscored forecasts, until reacquisition',()=>{
  const packet=(boxes=[],x=0)=>sense(room,bot,boxes,person,orb(x,-20,0,0,radius));
  const a=packet(),occluded=packet([{x:0,z:-19.05,yaw:0}]);
  assert.deepEqual(Object.keys(a).sort(),['beams','forks','imu','tags','wheel']);
  assert.equal(a.beams.length,72);
  for(const t of a.tags)assert.deepEqual(Object.keys(t).sort(),['cam','id','range','u','v']);
  assert.ok(distance(odometer()(a).points.ball,{x:0,z:-20})<.01);
  assert.ok(!occluded.tags.some(t=>t.id==='ball'));
  const observe=driver();
  observe(a);observe(packet([],0.1));const q=observe(packet([],0.2));
  assert.equal(q.path.length,30);
  assert.equal(q.path[29].lead,3);
  assert.equal(q.checks,30);
  assert.equal(observe(occluded).path.length,0);
  assert.equal(observe(a).path.length,0);
  for(let i=0;i<11;i++)assert.equal(observe(a).scores.length,0);
});

test('each helmet is scored one second later, with independent bounded tracks across occlusion',()=>{
  const read=driver();
  const see=(tick,hidden=false)=>{
    const packet=sense(room,bot,[],[
      {x:-2-.15*Math.sin(tick*.1),z:-17.3,yaw:0},
      {x:2,z:-17.6+.22*Math.sin(tick*.2),yaw:0}
    ]);
    if(hidden)packet.tags=packet.tags.filter(t=>t.id!=='helmet');
    return read(packet).tracks;
  };
  const first=see(0);
  for(let i=1;i<4;i++)see(i);
  const at=see(4);
  for(let i=5;i<14;i++)assert.equal(see(i)[1].scores.length,0);
  const after=see(14);
  for(const id of [0,1]){
    const [score]=after[id].scores;
    assert.equal(score.predicted.lead,1);
    assert.deepEqual(score.predicted,at[id].path[3]);
    assert.equal(score.observed,after[id].point);
    assert.equal(score.je,distance(at[id].path[3],after[id].point));
    const p=at[id].point,a=first[id].point;
    const straight={x:p.x+(p.x-a.x)*2.5,z:p.z+(p.z-a.z)*2.5};
    assert.equal(score.baseline,distance(straight,score.observed));
  }
  assert.equal(see(15,true)[0],undefined);
  for(let i=16;i<30;i++)assert.equal(see(i)[0].scores.length,0);
  const back=see(30);
  assert.equal(back[0].scores.length,1);
  assert.equal(back[1].scores.length,17);
  for(let i=31;i<110;i++)see(i);
  assert.equal(see(110)[1].scores.length,60);
});

test('box motion uses consecutive sightings of one carton and physics leaves the measurement intact',()=>{
  const read=driver(),ball=orb(0,-16.25,0,0,radius);
  const see=(x,track,sphere=ball)=>read(sense(room,bot,[
    {x,z:-19,yaw:0,parcel:loose(0,track-1),track}
  ],[],sphere)).map.boxes[0];
  assert.equal(see(-.7,1).tracked,false);
  see(-.6,1);
  const moving=see(-.5,1);
  assert.ok(Math.abs(moving.x+.5)<.01);
  assert.ok(moving.vx>.95&&moving.vx<1.05);
  assert.ok(moving.shift>.18&&moving.shift<.24);
  const replacement=see(-.4,2);
  assert.equal(replacement.tracked,false);
  assert.equal(replacement.shift,undefined);
  assert.equal(see(-.4,2).shift,0);
  assert.ok(see(-.3,2,null).shift>.18);
});

test('a viewer can hold the ball indefinitely and resting for a minute triggers a new drop',()=>{
  const g=ballGame(layout,5),point={x:-6.55,z:-12.46};
  assert.equal(g.hold(point),true);
  const held=g.step(90);
  assert.ok(held.hold);
  assert.equal(held.drops,1);
  g.release({x:0,z:0});
  let f=g.frame();
  for(let i=0;i<100&&f.quiet<1;i++)f=g.step(.1);
  assert.ok(f.quiet>=1);
  f=g.step(59-f.quiet);
  assert.equal(f.drops,2);
  assert.equal(g.step(.95).drops,2);
  f=g.step(.1);
  assert.equal(f.drops,3);
  assert.ok(distance(f.ball,f.pose.walk.worker)<2.2);
  assert.ok(f.ball.y>3);
  assert.ok(Math.hypot(f.ball.vx,f.ball.vz)>1);
  assert.ok(Math.abs(f.ball.spinY)>.1);
  const {vx,vz,twist}=f.ball;
  g.drop();
  assert.notDeepEqual([g.frame().ball.vx,g.frame().ball.vz,g.frame().ball.twist],[vx,vz,twist]);
});

test('a seeded delivery senses kicks, brakes and scores only after a later observation',()=>{
  const l=shiftFor(6001990),before=structuredClone(l),g=ballGame(l,938000);
  let f,conflict=false,pass=false,scored=false;
  for(let i=0;i<300;i++){
    f=g.step(.1);
    if(i<11)assert.equal(f.signal.scores.length,0);
    if(f.signal.conflict&&Math.abs(f.signal.drive)<1)conflict=true;
    if(f.signal.leg)pass=true;
    if(f.signal.scores.length)scored=true;
    assert.ok(f.signal.scores.length<=60);
    assert.ok(Number.isFinite(f.ball.x+f.ball.y+f.ball.z+f.pose.x));
  }
  assert.ok(f.kicks>0);
  assert.ok(pass&&scored);
  assert.deepEqual(l,before);
  assert.equal(g.edit([{x:f.pose.x,z:f.pose.z,yaw:0}]),false);
  assert.equal(g.edit([{x:0,z:-40,yaw:0}]),false);
  const guard=ballGame(l,938000);
  assert.ok(guard.drop({x:1,z:-15.5},{x:-2,z:0}));
  for(let i=0;i<16;i++){
    const q=guard.step(.1).signal;
    if(q.conflict&&Math.abs(q.drive)<1)conflict=true;
  }
  assert.ok(conflict);
});

test('an impassable row stops the forklift and removing it permits a new route',()=>{
  const g=ballGame(layout,938000);
  assert.ok(g.hold({x:-6.55,z:-12.4}));
  assert.equal(g.edit(barrier()),false); // A worker occupies the center row.
  assert.ok(g.edit(barrier(-18.6)));
  for(let i=0;i<20;i++)g.step(.1);
  assert.equal(g.frame().signal.reason,'Aisle blocked');
  assert.equal(g.frame().pose.speed,0);
  assert.ok(g.edit([]));
  for(let i=0;i<40;i++)g.step(.1);
  assert.ok(g.frame().signal.route.length);
});

test('the last drag direction sets the throw, with a brief grace period and a stationary drop',()=>{
  const swipe=flick({x:0,z:0},0);
  swipe.move({x:1.5,z:0},120);
  const v=swipe.velocity(200);
  assert.ok(v.x>5&&v.x<=6.6);
  assert.equal(v.z,0);
  swipe.move({x:1.4,z:0},180);
  swipe.move({x:.6,z:0},260);
  assert.ok(swipe.velocity(265).x<0);
  assert.deepEqual(swipe.velocity(730),{x:0,z:0});
  const g=ballGame(layout);
  g.hold({x:0,z:-22});g.release(v);
  assert.ok(g.step(.25).ball.x>1.2);
  g.hold({x:0,z:-22});g.release({x:0,z:-3});
  assert.ok(g.step(.25).ball.z< -22.7);
});

test('an inspector steps toward a nearby drop, kicks at foot height and resumes patrol',()=>{
  const g=ballGame({...layout,crew:1},938000);
  assert.ok(g.edit([]));
  const w=g.frame().pose.walk.worker,origin={...w},nearby={x:w.x+2.2,z:w.z};
  assert.ok(g.drop(nearby));
  const start=g.step(.2);
  assert.ok(start.pose.walk.worker.intercept);
  assert.equal(start.kicks,0);
  let f=start;
  for(let i=0;i<90&&!f.kicks;i++)f=g.step(.035);
  assert.equal(f.kicks,1);
  assert.ok(distance(w,origin)>1.1&&distance(w,f.ball)<1.2);
  assert.ok(f.ball.y<.75);
  assert.ok(Math.hypot(f.ball.vx,f.ball.vz)>3);
  g.hold(nearby);
  for(let i=0;i<24;i++)assert.equal(g.step(.1).pose.walk.worker.intercept,false);
  assert.ok(w.travel>2);
  assert.ok(distance(w,nearby)>.96);
});

test('supply goes to the belt before a loose carton fills the exact vacancy',()=>{
  const g=ballGame(layout,938000);
  let slot,carried=false,f;
  for(let i=0;i<850;i++){
    f=g.step(.1);
    const {load,shelves}=f.pose;
    if(load?.kind==='supply'){
      slot=load.slot;
      assert.equal(Math.floor(slot/6),load.bay);
      assert.equal(shelves[slot],null);
    }
    if(load?.kind==='return'){
      assert.equal(f.delivered,1);
      assert.equal(f.boxes.length,2);
      if(f.signal.forks.load==='return')assert.equal(f.signal.forks.parcel.id,load.id);
      assert.equal(shelves[slot],null);
      carried=true;
    }
    if(f.returned)break;
  }
  assert.ok(carried);
  assert.equal(f.returned,1);
  assert.equal(f.pose.shelves[slot].kind,'return');
  assert.equal(f.fitCheck.scan.id,f.pose.shelves[slot].id);
  assert.equal(f.fitCheck.fit.options.length,5);
  assert.equal(f.fitCheck.checked,(opening-side-f.fitCheck.fit.lift)*100);
  assert.equal(f.pose.load,null);
});

test('blocking the only matching bay keeps the same load on the forks until the viewer clears it',()=>{
  const g=ballGame(layout,938000);
  let f;
  for(let i=0;i<850;i++){
    f=g.step(.1);
    if(f.signal.forks.load==='return')break;
  }
  const {parcel}=f.signal.forks;
  const slot=f.pose.shelves.findIndex(o=>!o),rack=f.room.fixed[5+parcel.bay];
  assert.equal(Math.floor(slot/6),parcel.bay);
  const target=slotAt(rack,slot%6);
  const block={...f.boxes[0],x:target.x+Math.sin(rack.yaw)*1.9,z:target.z+Math.cos(rack.yaw)*1.9};
  assert.ok(g.edit([block,f.boxes[1]]));
  for(let i=0;i<50;i++)f=g.step(.1);
  assert.equal(f.signal.reason,'Aisle blocked');
  assert.equal(f.signal.forks.parcel.id,parcel.id);
  assert.equal(f.pose.speed,0);
  assert.ok(g.edit([{...block,x:-6.5,z:-14.7},f.boxes[1]]));
  for(let i=0;i<600&&!f.returned;i++)f=g.step(.1);
  assert.equal(f.pose.shelves[slot]?.id,parcel.id);
});

test('moving the selected carton before insertion cancels the stale pickup',()=>{
  const g=ballGame(layout,938000);
  let f;
  for(let i=0;i<550;i++){
    f=g.step(.1);
    if(f.signal.task.kind==='retrieve'&&f.signal.task.mode==='insert')break;
  }
  const t=f.signal.task;
  assert.equal(t.kind,'retrieve');
  assert.equal(t.mode,'insert');
  assert.ok(g.edit(f.boxes.map((b,i)=>i===t.i?{...b,x:-5,z:-22.9}:b)));
  for(let i=0;i<12;i++)assert.equal(g.step(.1).picked,0);
  assert.equal(g.frame().boxes.length,3);
});

import {slotAt,stock,loose,opening,side,tagCartons} from '../caretaker/slots.mjs';
import {parcelURL,parseParcel} from '../caretaker/qr.mjs';
import {estimateFit,chooseLift,minClearance} from '../caretaker/fit.mjs';
import {cargoHit,workers} from '../caretaker/play.mjs';
import {deliveryPilot,handoff,parked} from '../caretaker/match.mjs';
import {lock} from '../caretaker/dispatch.mjs';
import {liftPose,timing} from '../caretaker/fulfillment.mjs';

test('only a visible QR on the printed face identifies a carton, even after a viewer opens the link',()=>{
  const parcel=loose(layout.epoch,0),box={x:0,z:-19,yaw:0,track:11,parcel};
  const read=(b,people=[])=>sense(room,bot,[{...box,...b}],people).tags.find(t=>t.id==='crate0')?.scan;
  const url=parcelURL(parcel);
  assert.equal(parseParcel(url.replace('pollen.','unrelated.')),null);
  assert.equal(parseParcel(url+'?other'),null);
  assert.deepEqual(parseParcel(url),parcel);
  assert.equal(read({yaw:Math.PI}),undefined);
  assert.equal(read({yaw:1.3}),undefined);
  assert.equal(read({rollX:Math.PI/2}),undefined);
  assert.equal(read({z:-23}),undefined);
  assert.equal(read({},[{x:0,z:-17,yaw:0}]),undefined);
  assert.deepEqual(read({}),parcel);
  assert.equal(read({yaw:Math.PI}),undefined);
  const watch=driver();
  const packet=b=>sense(room,bot,[{...box,...b}],[]);
  assert.deepEqual(watch(packet({})).map.boxes[0].scan,parcel);
  assert.deepEqual(watch(packet({yaw:Math.PI})).map.boxes[0].scan,parcel);
  assert.ok(!watch(packet({yaw:Math.PI,track:12})).map.boxes[0].scan);
  assert.equal(new Set(tagCartons(3,[{parcel},{},{}]).map(v=>v.parcel.id)).size,3);
});

test('slot scanners read both rows, detect a vacancy and never report a phantom QR',()=>{
  const contents=Array.from({length:24},(_,i)=>stock(layout.epoch,Math.floor(i/6),i%6));
  for(let j=0;j<24;j++){
    const p=slotAt(room.fixed[5+Math.floor(j/6)],j%6);
    const truck={...bot,shelves:contents,h:p.deck,yaw:p.yaw+Math.PI,
      x:p.x+1.64*Math.sin(p.yaw),z:p.z+1.64*Math.cos(p.yaw)};
    const read=()=>sense(room,truck,[],[]).tags.find(q=>q.id==='slot'+j);
    const a=read();
    assert.equal(a.full,true);assert.equal(a.scan.id,j);
    assert.ok(Math.abs(a.space+contents[j].height-opening)<.001);
    const prior=contents[j];contents[j]=null;
    assert.equal(read().full,false);assert.ok(!read().scan);
    contents[j]=prior;
  }
});

test('lift predictor matches training and never lifts the six stocked heights through a beam',()=>{
  const {inputs,expected}=JSON.parse(readFileSync(new URL('./fit-parity.json',import.meta.url)));
  estimateFit(inputs.slice(0,4))(inputs.slice(8)).forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<.001));
  const levels=new Set();
  for(let i=0;i<6;i++){
    const {height}=stock(0,0,i),q=chooseLift(height);
    const detail=chooseLift(height,opening-height,side,true);
    assert.equal(q.options,undefined);
    assert.deepEqual(detail.options.map(o=>o.lift),[.24,.20,.16,.12,.08]);
    assert.deepEqual(detail.options.find(o=>o.cm>=detail.minClearance),{lift:q.lift,cm:q.cm});
    assert.ok(q.cm>=minClearance);
    assert.ok(height+q.lift+.03<opening);
    levels.add(q.lift);
  }
  assert.ok(levels.size>=3);
  assert.equal(chooseLift(1.18),null);
  assert.ok(chooseLift(1.07).lift<chooseLift(.54).lift);
});

test('a shared delivery lifts in place and clears each shelf cell before turning',()=>{
  const cells=new Set(),heights=new Set();
  for(let i=0;i<36;i++){
    const layout=shiftFor(6100000+i);
    const trial={...lock(layout,'A'),actual:[0,0,0],lane:1.1,motor:{speed:2},outcome:'aligned'};
    const lift={trial,bay:'A',started:0},end=timing(lift).end;
    const slot=slotAt(boundaries(layout).fixed[5],trial.slot);
    assert.ok(Math.abs(slot.deck-trial.height/100)<1e-6);
    cells.add(trial.slot);heights.add(trial.parcel.height);
    let samples=0;
    for(let t=0;t<end;t+=.04){
      const p=liftPose(lift,t);
      if(!['lift','carry'].includes(p.phase))continue;
      const [x,h,z]=p.cargo;
      const gap=(x-slot.x)*Math.sin(slot.yaw)+(z-slot.z)*Math.cos(slot.yaw);
      if(gap>1.02)continue;
      assert.ok(Math.abs((x-slot.x)*Math.cos(slot.yaw)-(z-slot.z)*Math.sin(slot.yaw))<.002);
      assert.ok(h>=slot.deck-.001&&h+trial.parcel.height<=slot.deck+opening-.03);
      samples++;
    }
    assert.ok(samples>20);
  }
  assert.equal(cells.size,6);assert.equal(heights.size,6);
});

test('a shot must strike the actual load to spill it and a rolling ball passes underneath',()=>{
  const load={x:0,z:0,y:.81,yaw:0,height:side,vx:1};
  const hit=(y,vx)=>cargoHit({x:.6,z:0,y,vx,vy:0,vz:0},load);
  assert.equal(hit(radius,-9),0);
  assert.equal(hit(2,-9),0);
  assert.equal(hit(1,5),0);
  assert.ok(hit(1,-1)<3.65);
  assert.ok(hit(1,-4)>3.65);
});

test('the crew and ball resume at the same positions across a live handoff',()=>{
  const layout={...shiftFor(6001991),since:0};
  const p=deliveryPilot(layout,4);
  assert.equal(workers(p.field.play).length,5);
  const anchor=handoff(p,4);
  const resume=parked(layout,7,anchor),continuous=parked({...layout},7);
  assert.deepEqual(resume.play.ball,continuous.play.ball);
  assert.deepEqual(workers(resume.play),workers(continuous.play));
  assert.equal(parked(layout,7,anchor).play.age,continuous.play.age);
});

test('the private floor rotates automatically at one minute without revealing grip to the driver',()=>{
  const game=ballGame(layout,938000);
  const first=game.frame();
  assert.equal(first.pose.walk.people.length,4);
  for(let i=0;i<599;i++)game.step(.1);
  assert.equal(game.frame().grip,first.grip);
  assert.notEqual(game.step(.1).grip,first.grip);
  assert.ok(!('grip' in game.frame().signal.view));
});

import {impactSound,microphone,listen,lastClip,locate,sampleRate} from '../caretaker/acoustics.mjs';
import {threatToLoad,moveClamps,retention} from '../caretaker/protection.mjs';
import {playState,advancePlay} from '../caretaker/play.mjs';
import {sharedShift} from '../caretaker/trials.mjs';

test('a stationary ball and an approaching helmet trigger protection without an actual kick',()=>{
  const load={x:0,z:-16,y:.65,height:.7},ball={x:3,z:-16,y:.31};
  const crew=[{point:{x:5,z:-16},path:[{x:4,z:-16,lead:.5}]}];
  const risk=threatToLoad(ball,[],crew,load,()=>load);
  assert.equal(risk,'Kick risk');
  assert.equal(threatToLoad(null,[],crew,load,()=>load),null);
  assert.equal(threatToLoad({...ball,x:1},[],[],load,()=>load),'Ball nearby');
  assert.equal(threatToLoad(ball,[{...load,lead:.65}],[],load,()=>load),'Incoming ball');
  const s={};
  moveClamps(s,load,risk,.1);assert.equal(retention(s.brace),3.65);
  moveClamps(s,load,risk,.23);assert.equal(retention(s.brace),6.8);
  moveClamps(s,load,null,.4);assert.equal(s.brace,1);
  moveClamps(s,null,null,.1);assert.equal(s.brace,0);
});

test('a clamp can catch a close shot but a strong one still spills and hits the ground later',()=>{
  function strike(speed,brace){
    const t={...bot,h:.84,speed:0},s=playState(room,[],t,1500);
    const load={x:0,z:t.z-1.48,y:t.h,yaw:t.yaw,height:.7,id:2};
    Object.assign(s,{kicker:2,kickAge:0,cool:2,brace,ball:orb(.67,load.z,-speed,0,t.h+.25)});
    const step=()=>advancePlay(s,room,[],t,load,1,dt,false,'Kick risk');
    step();
    assert.equal(s.lastImpact.kind,'load');
    return {s,step};
  }
  const a=strike(5,1);
  assert.equal(a.s.saves,1);assert.equal(a.s.spills,0);
  assert.equal(strike(5,0).s.spills,1);
  const b=strike(8,1);
  assert.equal(b.s.spills,1);assert.equal(b.s.saves,0);
  for(let i=0;i<49;i++)b.step();
  assert.equal(b.s.lastImpact.kind,'drop');assert.equal(b.s.lastImpact.kicker,2);
  assert.equal(b.s.lastImpact.n,2);
});

test('the listener uses acoustic samples alone and can abstain on quiet or ambiguous hits',()=>{
  const sense=(mat,v,d=1)=>listen(microphone(impactSound(mat,v,111),d,5)).verdict;
  assert.equal(sense(0,2),'fragile');assert.equal(sense(0,7),'damage');
  assert.equal(sense(2,7),'thud');assert.equal(sense(0,7,17),'faint');
  const truck={x:0,z:0},a={track:1,x:0,z:2},b={track:2,x:0,z:4};
  assert.equal(locate(truck,0,[a,b]),null);
  assert.equal(locate(truck,0,[{...a,age:1}]),null);
  assert.equal(locate(truck,0,[a,b],{x:0,z:2}).key,'t1');
});

test('only shattering cargo leaves a glass tail beyond the truck’s listening window',()=>{
  const peak=wave=>wave.reduce((m,x)=>Math.max(m,Math.abs(x)),0);
  assert.equal(impactSound(0,2,1).length,.18*sampleRate);
  assert.equal(impactSound(2,7,1).length,.18*sampleRate);
  for(const seed of [0,1,2,6]){
    const wave=impactSound(0,7,seed);
    assert.deepEqual(wave,impactSound(0,7,seed));
    assert.equal(wave.length,.9*sampleRate);
    assert(peak(wave)<1);
    const tail=peak(wave.subarray(.35*sampleRate));
    assert(tail>.05&&tail<peak(wave.subarray(0,.1*sampleRate)));
    assert.equal(Math.abs(wave.at(-1)),0);
    const heard=microphone(wave,1,5);
    assert.equal(listen(heard).verdict,'damage');
    assert.equal(listen(microphone(wave,17,5)).verdict,'faint');
    wave.fill(0,.18*sampleRate);
    assert.deepEqual(microphone(wave,1,5),heard);
  }
});

test('a real floor strike binds the heard waveform to the visible box and kicker without serializing PCM',()=>{
  const g=ballGame(sharedShift(5994987),938010);
  let f;
  for(let n=0;n<70;n++)f=g.step(.1);
  const p=f.pose.play,hit=p.lastImpact;
  assert.equal(hit.kind,'floor');assert.equal(hit.verdict,'damage');
  assert.equal(hit.kicker,0);assert.equal(hit.key,'t1');
  assert.deepEqual(p.warnings.t1,{kicker:0,verdict:'damage'});
  assert.equal(lastClip(p).raw.length,.9*sampleRate);
  assert.equal(lastClip(p).heard.length,2160);
  assert.deepEqual(listen(lastClip(p).heard).verdict,hit.verdict);
  assert.equal(lastClip(structuredClone(p)),undefined);
  assert(JSON.stringify(p).length<6000);
});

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
  assert.ok(guard.drop({x:3,z:-17.8},{x:-2,z:0}));
  for(let i=0;i<16;i++){
    const q=guard.step(.1).signal;
    if(q.conflict&&Math.abs(q.drive)<1)conflict=true;
  }
  assert.ok(conflict);
});

test('an impassable row stops the forklift and removing it permits a new route',()=>{
  const g=ballGame(layout,938001);
  assert.ok(g.hold({x:-6.55,z:-12.4}));
  assert.ok(g.edit(barrier()));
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
  const g=ballGame(layout,938000);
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
  for(let i=0;i<18;i++)assert.equal(g.step(.1).pose.walk.worker.intercept,false);
  assert.ok(distance(w,nearby)>.96);
});

test('supply goes to the belt before a loose carton fills the exact vacancy',()=>{
  const g=ballGame(layout,938000);
  let slot,carried=false,f;
  for(let i=0;i<850;i++){
    f=g.step(.1);
    const {load,shelves}=f.pose;
    if(load?.kind==='supply'){
      slot=load.bay;
      assert.equal(shelves[slot],null);
    }
    if(load?.kind==='return'){
      assert.equal(f.delivered,1);
      assert.equal(f.boxes.length,2);
      assert.equal(shelves[slot],null);
      carried=true;
    }
    if(f.returned)break;
  }
  assert.ok(carried);
  assert.equal(f.returned,1);
  assert.equal(f.pose.shelves[slot].kind,'return');
  assert.equal(f.pose.load,null);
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

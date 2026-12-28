import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {trajectory} from '../caretaker/flight.mjs';
import {orb,radius,bounce,drift,boundaries,distance} from '../caretaker/arena.mjs';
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

test('a crate cuts the ball track, including unscored forecasts, until reacquisition',()=>{
  const packet=(boxes=[],x=0)=>sense(room,bot,boxes,person,orb(x,-20,0,0,radius));
  const a=packet(),occluded=packet([{x:0,z:-19.05,yaw:0}]);
  assert.deepEqual(Object.keys(a).sort(),['beams','imu','tags','wheel']);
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
});

test('a seeded shuttle senses kicks, brakes and scores only after a later observation',()=>{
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

test('an impassable row stops the shuttle and removing it permits a new route',()=>{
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

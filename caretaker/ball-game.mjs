import {boundaries,available,rectangle,crate,distance,clamp,orb,radius,drift,bounce,tile} from './arena.mjs';
import {random} from './dynamics.mjs';
import {sense} from './instruments.mjs';
import {driver} from './driver.mjs';
export const returnAfter=60;
const tick=1/120;
const bearing=(p,q)=>Math.atan2(q.x-p.x,q.z-p.z);
const hull=(t,pad=0)=>tile(t.x+Math.sin(t.yaw)*.38,t.z+Math.cos(t.yaw)*.38,1.32+pad,2.68+pad,t.yaw,2.02);
function safeSegment(p,q,r,rects){
  const n=Math.ceil(distance(p,q)/.27);
  for(let i=0;i<=n;i++){
    const x=p.x+(q.x-p.x)*i/n,z=p.z+(q.z-p.z)*i/n;
    if(rects.some(o=>rectangle(x,z,o).gap<r&&
        (i>0&&rectangle(x,z,o).gap<=rectangle(p.x,p.z,o).gap)))return false;
  }
  return true;
}
// One browser-local challenge. World mechanics are intentionally separate
// from the controller, which sees only an instrument packet every tenth second.
export function ballGame(layout,seed=layout.epoch){
  const room=boundaries(layout),roll=random(seed+158),watch=driver();
  const boxes=layout.debris.map(b=>({...b,vx:0,vz:0,omega:0}));
  const bot={x:0,z:-14.7,yaw:Math.PI,h:.32,travel:0,phase:'drive',speed:0,accel:0};
  const person={x:0,z:0,yaw:0,travel:0,speed:0,paused:false,kick:0};
  let ball,signal,steps=0,lag=0,goal,rest=0,hold=false,quiet=0,grip=layout.grip<.87?.67:layout.grip>1.1?1.23:1;
  let event='',age=0,serial=0,kicks=0,drops=0,rebounds=0,bumps=0,lastKick=-10;
  const emit=e=>{event=e;age=0;serial++};
  const home=tile(0,-14.7,1.5,3);
  const clear=(p,r)=>available(room,p,r)&&rectangle(p.x,p.z,hull(bot)).gap>r&&boxes.every(o=>rectangle(p.x,p.z,crate(o)).gap>r);
  const pick=()=>({x:(2*roll()-1)*(room.edge-.52),z:room.high-.53-roll()*(room.high-room.low-1.07)});
  function setGoal(){
    const obstacles=room.fixed.concat(boxes.map(crate),hull(bot));
    goal=null;
    for(let i=0;i<70;i++){
      const p=pick();
      if((i<47&&p.z<-25.3)||distance(p,person)<(i<30?4:1)||!safeSegment(person,p,.48,obstacles))continue;
      goal=p;goal.speed=.97+roll()*.56;break;
    }
    if(!goal)rest=.32;
  }
  // Resolve pre-existing boxes near the starting pad in a copied layout.
  for(let i=0;i<boxes.length;i++){
    const o=boxes[i];
    if(rectangle(o.x,o.z,home).gap<.85){
      for(let j=0;j<200;j++){
        const p=pick();
        if(available(room,p,.67)&&rectangle(p.x,p.z,home).gap>1&&boxes.every(b=>distance(p,b)>1.35)){Object.assign(o,p);break}
      }
    }
  }
  for(let i=0;i<400;i++){
    const p=pick();
    if(p.z<-23.5||p.z>-16.9||!clear(p,1.05)||distance(p,bot)<3.8)continue;
    Object.assign(person,p);break;
  }
  setGoal();
  if(goal)person.yaw=bearing(person,goal);
  function near(){
    const a=person.yaw;
    for(let i=0;i<50;i++){
      const t=i<1?a:a+(roll()-.5)*Math.PI*2,d=i<1?.97:.52+roll()*1.4;
      const p={x:person.x+Math.sin(t)*d,z:person.z+Math.cos(t)*d};
      if(clear(p,.36))return p;
    }
    return {x:person.x,z:person.z};
  }
  function drop(p=null,v=null){
    const auto=!p;
    if(auto)p=near();
    if(!available(room,p,radius+.01))return false;
    const a=roll()*Math.PI*2,s=auto?.18:1.45+roll()*2.1;
    ball=orb(p.x,p.z,v?.x??Math.sin(a)*s,v?.z??Math.cos(a)*s);
    hold=false;quiet=0;drops++;emit('drop');return true;
  }
  function patrol(){
    const w=person;
    w.kick=Math.max(0,w.kick-tick);
    if(rest>0){rest-=tick;w.paused=true;w.speed=0;return}
    if(!goal)setGoal();
    if(!goal)return;
    w.paused=false;
    w.yaw=bearing(w,goal);
    w.speed=Math.min(goal.speed,w.speed+tick*4);
    const x=w.x+Math.sin(w.yaw)*w.speed*tick,z=w.z+Math.cos(w.yaw)*w.speed*tick;
    if(!clear({x,z},.435)&&!room.fixed.concat(boxes.map(crate),hull(bot)).every(r=>{
      const next=rectangle(x,z,r).gap;
      return next>.435||next>rectangle(w.x,w.z,r).gap;
    })){
      goal=null;w.speed=0;rest=.13;return;
    }
    w.x=x;w.z=z;w.travel+=w.speed*tick;
    if(distance(w,goal)<.055){goal=null;rest=1+roll()*2}
  }
  function moveTruck(){
    const t=bot,old=t.speed;
    const yaw=t.yaw+signal.turn/12,a=(signal.drive===0?5.4:2.25)*grip;
    const v=t.speed+clamp(signal.drive-t.speed,-a*tick,a*tick);
    const p={x:t.x+Math.sin(yaw)*v*tick,z:t.z+Math.cos(yaw)*v*tick,yaw};
    const h=hull(p);
    // Contact constraints belong to the physics engine. Never report object
    // coordinates, ground truth collisions or future events to watch().
    const contact=rectangle(person.x,person.z,h).gap<.44||
      boxes.some(o=>rectangle(o.x,o.z,h).gap<.62)||
      !available(room,p,1.13);
    if(contact){t.speed=0}
    else {Object.assign(t,p);t.travel+=v*tick;t.speed=v}
    t.accel=(t.speed-old)/tick;
  }
  function update(){
    steps++;age+=tick;
    patrol();moveTruck();
    if(!hold){
      const r=tile(bot.x,bot.z,1.36,1.96,bot.yaw,1.84);
      const e=bounce(ball,tick,room,boxes,grip,r);
      if(e){if(age>.7||e!=='floor')emit(e);if(e==='box')bumps++;else rebounds++}
      if(distance(person,ball)<.81&&ball.y<.62&&steps*tick-lastKick>1.25){
        const yaw=person.yaw+(roll()-.5)*1.52,speed=3.4+roll()*3.2;
        ball.vx=Math.sin(yaw)*speed;ball.vz=Math.cos(yaw)*speed;
        ball.vy=1.55+roll()*1.7;
        person.kick=.39;person.kickYaw=yaw;lastKick=steps*tick;kicks++;quiet=0;emit('kick');
      }
      if(Math.hypot(ball.vx,ball.vz,ball.vy)>.075)quiet=0;
    }
    drift(boxes,tick,room,grip,[hull(bot),tile(person.x,person.z,.73,.73)]);
    if(steps%12===0)signal=watch(sense(room,bot,boxes,person,hold?null:ball));
  }
  function step(seconds){
    // The idle return uses elapsed time. Never accelerate motion after a hidden tab.
    if(!hold&&Math.hypot(ball.vx,ball.vz,ball.vy)<.075&&ball.y<3)quiet+=seconds;
    if(quiet>=returnAfter&&!hold)drop();
    lag+=clamp(seconds,0,.25);
    while(lag>=tick-1e-9){update();lag-=tick}
    return frame();
  }
  function frame(){
    const human=signal.human,walk={forecast:human,lead:human[3],worker:person,reason:signal.reason,rate:bot.speed};
    return {pose:{...bot,walk},ball,signal,boxes,room,event,age,serial,kicks,drops,bumps,rebounds,grip,quiet,hold,time:steps*tick};
  }
  drop();
  signal=watch(sense(room,bot,boxes,person,ball));
  return {step,frame,drop,near,
    hold(p){
      if(!available(room,p,radius+.01))return false;
      hold=true;quiet=0;ball=orb(p.x,p.z);return true;
    },
    release(v){if(hold)drop(ball,v)},
    setGrip(value){grip=clamp(value,.65,1.23)},
    edit(next){
      for(const b of next){
        if(!available(room,b,.615)||rectangle(b.x,b.z,hull(bot)).gap<.69||distance(b,person)<1.06||
          (!hold&&ball.y<1.18&&rectangle(ball.x,ball.z,crate(b)).gap<radius))return false;
      }
      boxes.splice(0,boxes.length,...next.map(o=>({...o,vx:0,vz:0,omega:0})));
      return true;
    }
  };
}

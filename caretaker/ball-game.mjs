import {boundaries,dragBall,available,rectangle,crate,distance,clamp,orb,radius,drift,bounce,tile} from './arena.mjs';
import {random} from './dynamics.mjs';
import {sense} from './instruments.mjs';
import {reach} from './cargo.mjs';
import {driver} from './driver.mjs';
export const returnAfter=60;
const tick=1/120;
const bearing=(p,q)=>Math.atan2(q.x-p.x,q.z-p.z);
const hull=t=>tile(t.x+Math.sin(t.yaw)*.38,t.z+Math.cos(t.yaw)*.38,1.32,2.68,t.yaw,2.02);
// Test the chassis and narrower front assembly separately. A round margin
// around the entire vehicle used to catch on corners in clear lanes.
function hitsBox(p,box,loaded){
  const c=Math.cos(p.yaw),s=Math.sin(p.yaw),x=box.x-p.x,z=box.z-p.z;
  const u=c*x-s*z,v=s*x+c*z;
  if(Math.abs(u)>1.3||v< -1.6||v>2.51)return false;
  const a=box.yaw-p.yaw,C=Math.abs(Math.cos(a)),S=Math.abs(Math.sin(a));
  const overlap=(offset,w,d)=>{
    const y=v-offset;
    return Math.abs(u)<w+.45*C+.42*S&&Math.abs(y)<d+.45*S+.42*C&&
      Math.abs(u*Math.cos(a)-y*Math.sin(a))<.45+w*C+d*S&&
      Math.abs(y*Math.cos(a)+u*Math.sin(a))<.42+d*C+w*S;
  };
  return overlap(-.105,.664,.846)||overlap(1.19,loaded?.49:.29,loaded?.71:.55);
}
function safeSegment(p,q,r,rects){
  const n=Math.max(1,Math.ceil(distance(p,q)/.27));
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
  const shelves=layout.height.map((_,i)=>({kind:'supply',bay:i}));
  let belt=null,delivered=0,returned=0,picked=0;
  const person={x:0,z:0,yaw:0,travel:0,speed:0,paused:false,kick:0};
  let ball,signal,steps=0,lag=0,goal,rest=0,hold=false,quiet=0,grip=layout.grip<.87?.67:layout.grip>1.1?1.23:1;
  let event='',age=0,serial=0,kicks=0,drops=0,rebounds=0,bumps=0,lastKick=-10,skipKickUntil=0;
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
    for(let i=0;i<50;i++){
      const t=roll()*Math.PI*2,d=1.1+roll()*.93;
      const p={x:person.x+Math.sin(t)*d,z:person.z+Math.cos(t)*d};
      if(clear(p,.36))return p;
    }
    return {x:person.x,z:person.z};
  }
  function drop(p=null,v=null){
    const auto=!p;
    if(auto)p=near();
    if(!available(room,p,radius-.001))return false;
    // Automatic drops cross the patrol at varying speeds and angles.
    if(auto){
      const a=bearing(p,person)+(roll()-.5)*1.18,s=1.36+roll()*1.8;
      v={x:Math.sin(a)*s,z:Math.cos(a)*s};
    }
    ball=orb(p.x,p.z,v?.x??0,v?.z??0);
    if(auto)ball.twist=(roll()<.5?-1:1)*(5+roll()*10);
    hold=false;quiet=0;skipKickUntil=0;drops++;emit('drop');return true;
  }
  function intercept(){
    const w=person;
    if(hold||steps<skipKickUntil||steps*tick-lastKick<1.45)return;
    const d=distance(w,ball);
    if(d>2.65||ball.y>1.7&&ball.vy>=0)return;
    if(ball.y>1&&ball.y<1.22&&Math.abs(ball.vy)<.025)return;
    // Aim a short step ahead of a rolling ball. Never follow it around the
    // warehouse or kick through a crate, even if the animation overlaps.
    const lead=clamp((d-.7)/2,0,.34);
    const p={x:ball.x+ball.vx*lead,z:ball.z+ball.vz*lead};
    if(distance(w,p)>2.85)return;
    const obstacles=room.fixed.concat(boxes.map(crate),hull(bot));
    if(!safeSegment(w,ball,.15,obstacles))return;
    return p;
  }
  function patrol(){
    const w=person;
    w.kick=Math.max(0,w.kick-tick);
    const shot=intercept();
    w.intercept=!!shot;
    if(!shot&&(w.kick>0||rest>0)){
      rest=Math.max(0,rest-tick);w.paused=true;w.speed=0;return;
    }
    if(!goal&&!shot)setGoal();
    const dest=shot||goal;
    if(!dest)return;
    w.paused=false;
    const d=distance(w,dest);
    if(d>.05)w.yaw=bearing(w,dest);
    if(shot&&d<=.66){w.speed=0;return}
    w.speed=Math.min(shot?1.95:goal.speed,w.speed+tick*(shot?6:4));
    const x=w.x+Math.sin(w.yaw)*w.speed*tick,z=w.z+Math.cos(w.yaw)*w.speed*tick;
    if(!clear({x,z},.435)&&!room.fixed.concat(boxes.map(crate),hull(bot)).every(r=>{
      const next=rectangle(x,z,r).gap;
      return next>.435||next>rectangle(w.x,w.z,r).gap;
    })){
      // Resume the patrol when the approach is blocked. Otherwise the
      // inspector and the yielding truck can both wait for the same gap.
      if(shot){skipKickUntil=steps+240;w.intercept=false}
      goal=null;w.speed=0;rest=.13;return;
    }
    w.x=x;w.z=z;w.travel+=w.speed*tick;
    if(!shot&&distance(w,goal)<.055){goal=null;rest=1+roll()*2}
  }
  // The controller requests a transfer. Only a physical match at the forks
  // can switch the load sensor or change this local inventory.
  function forks(){
    const t=bot,{height,kind,i,transfer,phase}=signal.task;
    t.phase=phase;
    t.h+=clamp(height-t.h,-.7*tick,.65*tick);
    if(belt){
      belt.progress+=tick/1.31;
      if(belt.progress>=1)belt=null;
    }
    if(!transfer||Math.abs(t.speed)>.13)return;
    const target=kind==='retrieve'?boxes[i]:room.fixed[i];
    if(!target)return;
    const slot=i-5,level=kind==='retrieve'?.102:kind==='belt'?.62:target.deck;
    const point={x:t.x+reach*Math.sin(t.yaw),z:t.z+reach*Math.cos(t.yaw)};
    const err=t.yaw-target.yaw;
    if(distance(point,target)>.19||Math.abs(t.h-level)>.018)return;
    if(kind==='retrieve'){
      if(t.load||Math.abs(Math.sin(err*2))>.33||Math.hypot(target.vx,target.vz)>.48)return;
      t.load={kind:'return',yaw:target.yaw-t.yaw};boxes.splice(i,1);picked++;
    }else if(kind==='supply'){
      if(t.load||!shelves[slot]||Math.cos(err)>-.98)return;
      t.load={kind:'supply',bay:slot,orange:shelves[slot].kind==='return',yaw:Math.PI};shelves[slot]=null;
    }else if(kind==='belt'){
      if(t.load?.kind!=='supply'||belt||Math.cos(err)<.98)return;
      belt={...t.load,progress:0};t.load=null;delivered++;
    }else if(kind==='store'){
      if(t.load?.kind!=='return'||shelves[slot]||Math.cos(err)>-.98)return;
      shelves[slot]={kind:'return',bay:slot};t.load=null;returned++;
    }
  }
  function moveTruck(){
    const t=bot,old=t.speed;
    const yaw=t.yaw+signal.turn/12,a=(signal.drive===0?5.4:2.25)*grip;
    const v=t.speed+clamp(signal.drive-t.speed,-a*tick,a*tick);
    const p={x:t.x+Math.sin(yaw)*v*tick,z:t.z+Math.cos(yaw)*v*tick,yaw};
    const h=hull(p);
    // Contact constraints belong to the physics engine. Never report object
    // coordinates, ground truth collisions or future events to watch().
    const task=signal.task;
    const contact=rectangle(person.x,person.z,h).gap<.44||
      boxes.some((o,i)=>{
        if(task.insert&&task.kind==='retrieve'&&task.i===i)return false;
        if(!hitsBox(p,o,!!t.load))return false;
        // A replan can happen mid-insertion. Let the forks withdraw from
        // under the carton, but never advance or turn through the carton.
        return !(v<0&&signal.turn===0&&distance(p,o)>distance(t,o)&&hitsBox(t,o,!!t.load));
      })||
      !available(room,p,task.insert?.5:1.05);
    if(contact){t.speed=0}
    else {Object.assign(t,p);t.travel+=v*tick;t.speed=v}
    t.accel=(t.speed-old)/tick;
  }
  function update(){
    steps++;age+=tick;
    patrol();moveTruck();forks();
    if(!hold){
      const r=tile(bot.x,bot.z,1.36,1.96,bot.yaw,1.84);
      const e=bounce(ball,tick,room,boxes,grip,r);
      if(e){if(age>.7||e!=='floor')emit(e);if(e==='box')bumps++;else rebounds++}
      if(person.intercept&&distance(person,ball)<.96&&ball.y<.62){
        const yaw=bearing(person,ball)+(roll()-.5)*.78,speed=3.4+roll()*3.2;
        person.intercept=false;person.speed=0;person.yaw=yaw;
        ball.twist=(roll()-.5)*21;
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
    const cargo=[bot.x+Math.sin(bot.yaw)*reach,bot.h,bot.z+Math.cos(bot.yaw)*reach];
    return {pose:{...bot,walk,cargo,shelves,beltParcel:belt},ball,signal,boxes,room,event,age,serial,
      delivered,returned,picked,kicks,drops,bumps,rebounds,grip,quiet,hold,time:steps*tick};
  }
  drop();
  signal=watch(sense(room,bot,boxes,person,ball));
  return {step,frame,drop,near,
    hold(p){
      if(hold)p=dragBall(room,ball,p);
      if(!available(room,p,radius-.001))return false;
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

import {boundaries,dragBall,available,rectangle,crate,distance,clamp,radius,tile} from './arena.mjs';
import {random} from './dynamics.mjs';
import {sense} from './instruments.mjs';
import {reach,stock,tagCartons,opening,slotAt,side,slotWidth} from './slots.mjs';
import {workers} from './play.mjs';
import {driver} from './driver.mjs';
import {hull,dropBall,holdBall,advancePlay,playState,near,returnAfter,feedback} from './play.mjs';
export {returnAfter};
const tick=1/120;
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
// One browser-local challenge. World mechanics are intentionally separate
// from the controller, which sees only an instrument packet every tenth second.
export function ballGame(layout,seed=layout.epoch){
  const room=boundaries(layout),roll=random(seed+158),watch=driver();
  let serial=0;
  const boxes=tagCartons(layout.epoch,layout.debris.map(b=>({...b,track:++serial,vx:0,vz:0,omega:0})));
  const bot={x:0,z:-14.7,yaw:Math.PI,h:.32,travel:0,phase:'drive',speed:0,accel:0};
  const shelves=Array.from({length:24},(_,j)=>stock(layout.epoch,Math.floor(j/6),j%6));
  bot.shelves=shelves;
  let belt=null,delivered=0,returned=0,picked=0,clean=0,carriedAt=0,waited=0;
  const surfaces=[.67,1,1.23],firstGrip=layout.grip<.87?0:layout.grip>1.1?2:1;
  let signal,steps=0,lag=0,grip=surfaces[firstGrip],fitCheck=null;
  const home=tile(0,-14.7,1.5,3);
  const pick=()=>({x:(2*roll()-1)*(room.edge-.52),z:room.high-.53-roll()*(room.high-room.low-1.07)});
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
  const play=playState(room,boxes,bot,seed,layout.crew??4);
  const drop=(p,v)=>dropBall(play,room,boxes,bot,p,v);
  const observe=()=>watch(sense(room,bot,boxes,workers(play),play.hold?null:play.ball));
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
    const slot=i-5,bay=Math.floor(slot/6),cell=slot%6;
    const target=kind==='retrieve'?boxes[i]:kind==='belt'?room.fixed[4]:
      slotAt(room.fixed[5+bay],cell);
    if(!target)return;
    const level=kind==='retrieve'?.102:kind==='belt'?.62:target.deck;
    const point={x:t.x+reach*Math.sin(t.yaw),z:t.z+reach*Math.cos(t.yaw)};
    const err=t.yaw-target.yaw;
    if(distance(point,target)>.19||Math.abs(t.h-level)>.018)return;
    if(kind==='retrieve'){
      if(t.load||Math.abs(Math.sin(err*2))>.33||Math.hypot(target.vx,target.vz)>.48)return;
      const reading=signal.task.scan;
      if(!reading||reading.id!==target.parcel.id||reading.bay!==target.parcel.bay||
         !shelves.some((v,k)=>!v&&Math.floor(k/6)===reading.bay))return;
      carriedAt=play.spills;feedback(play,'Protect the load');
      t.load={...target.parcel,track:target.track,reading,yaw:target.yaw-t.yaw};boxes.splice(i,1);picked++;
    }else if(kind==='supply'){
      if(t.load||!shelves[slot]||Math.cos(err)>-.98)return;
      const parcel=shelves[slot];
      if(!checkFit(target,point,parcel,kind)||!signal.task.scan||signal.task.scan.id!==parcel.id)return;
      carriedAt=play.spills;feedback(play,'Protect the load');
      t.load={...parcel,kind:'supply',slot,reading:signal.task.scan,orange:parcel.kind==='return',yaw:Math.PI};
      shelves[slot]=null;
    }else if(kind==='belt'){
      if(t.load?.kind!=='supply'||belt||Math.cos(err)<.98)return;
      belt={...t.load,progress:0};t.load=null;delivered++;
      if(carriedAt===play.spills)clean++;
      feedback(play,carriedAt===play.spills?'Delivered safely':'Delivered after recovery');
    }else if(kind==='store'){
      if(t.load?.kind!=='return'||shelves[slot]||Math.cos(err)>-.98)return;
      if(t.load.bay!==bay||!checkFit(target,point,t.load,kind))return;
      shelves[slot]={...t.load,kind:'return'};t.load=null;returned++;
    }
  }
  function checkFit(target,point,parcel,kind){
    const {fit,slot,bay}=signal.task;
    if(!fit||!parcel)return false;
    const dx=point.x-target.x,dz=point.z-target.z;
    const lateral=Math.abs(dx*Math.cos(target.yaw)-dz*Math.sin(target.yaw));
    const a=target.yaw-bot.yaw;
    const edge=side*(Math.abs(Math.cos(a))+Math.abs(Math.sin(a)))/2;
    const cm=100*(opening-parcel.height-fit.lift);
    const ok=cm>=3&&edge+lateral<slotWidth/2;
    fitCheck={fit,checked:cm,ok,kind,slot,bay,scan:signal.task.scan};
    return ok;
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
    const contact=workers(play).some(w=>rectangle(w.x,w.z,h).gap<.44&&rectangle(w.x,w.z,h).gap<rectangle(w.x,w.z,hull(t)).gap)||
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
    steps++;
    grip=surfaces[(firstGrip+Math.floor(steps*tick/60))%3];
    if(play.recovery||(!signal.drive&&signal.conflict))waited+=tick;
    if(play.recovery){bot.speed=0;bot.accel=0}
    else {moveTruck();forks()}
    const a=Math.sin(bot.yaw),b=Math.cos(bot.yaw);
    const load=bot.load&&{id:bot.load.id,track:bot.load.track,x:bot.x+reach*a,z:bot.z+reach*b,y:bot.h,height:bot.load.height,yaw:bot.yaw,vx:a*bot.speed,vz:b*bot.speed};
    advancePlay(play,room,boxes,bot,load,grip,tick,false,signal.threat,signal);
    bot.recovering=play.recovery>0;
    if(steps%12===0)signal=observe();
  }
  function step(seconds){
    // Count real idle time even when the tab was hidden, without speeding up motion.
    if(!play.hold&&play.quiet>0)play.quiet+=Math.max(0,seconds-.25);
    if(play.quiet>=returnAfter&&!play.hold)drop();
    lag+=clamp(seconds,0,.25);
    while(lag>=tick-1e-9){update();lag-=tick}
    return frame();
  }
  function frame(){
    const people=workers(play).map(worker=>{
      const forecast=signal.tracks[worker.id]?.path;
      return {worker,forecast,lead:forecast?.[3]};
    });
    const walk={...people.find(p=>p.worker===play.worker),people,reason:signal.reason,rate:bot.speed};
    const cargo=[bot.x+Math.sin(bot.yaw)*reach,bot.h,bot.z+Math.cos(bot.yaw)*reach];
    return {...play,pose:{...bot,walk,cargo,shelves,beltParcel:belt,play},signal,boxes,room,
      delivered,clean,returned,picked,waited,fitCheck,grip,time:steps*tick};
  }
  signal=observe();
  return {step,frame,drop,near:()=>near(play,room,boxes,bot),
    hold(p){
      if(play.hold)p=dragBall(room,play.ball,p);
      if(!available(room,p,radius-.001))return false;
      holdBall(play,p);return true;
    },
    release(v){if(play.hold)drop(play.ball,v)},
    edit(next){
      const {hold,ball}=play;
      for(const b of next){
        if(!available(room,b,.615)||rectangle(b.x,b.z,hull(bot)).gap<.69||workers(play).some(w=>distance(b,w)<1.06)||
          (!hold&&ball.y<1.18&&rectangle(ball.x,ball.z,crate(b)).gap<radius))return false;
      }
      boxes.splice(0,boxes.length,...tagCartons(layout.epoch,next.map(o=>({...o,track:o.track??++serial,vx:0,vz:0,omega:0}))));
      return true;
    }
  };
}

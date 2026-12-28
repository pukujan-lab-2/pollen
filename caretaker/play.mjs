import {side as cartonSide} from './slots.mjs';
import {hearHit} from './acoustics.mjs';
import {moveClamps,retention,looseLimit} from './protection.mjs';
// All choices belong to the simulated inspector. Controllers see motion,
// never a destination, a decision, the random stream or a future kick.
import {available,rectangle,crate,distance,clamp,orb,radius,drift,bounce,tile,tip} from './arena.mjs';

export const interest=5.6,returnAfter=60;
export const hull=t=>tile(t.x+Math.sin(t.yaw)*.38,t.z+Math.cos(t.yaw)*.38,1.32,2.68,t.yaw,2.02);
const bearing=(p,q)=>Math.atan2(q.x-p.x,q.z-p.z);
const along=(p,yaw,d)=>({x:p.x+Math.sin(yaw)*d,z:p.z+Math.cos(yaw)*d});
const roll=s=>(s.rng=(1664525*s.rng+1013904223)>>>0)/4294967296;
function emit(s,name){
  s.event=name;s.age=0;s.serial++;
}
function clear(room,p,r,boxes,truck){
  return available(room,p,r)&&rectangle(p.x,p.z,truck).gap>r&&
    boxes.every(o=>rectangle(p.x,p.z,crate(o)).gap>r);
}
function freeSegment(p,q,obstacles,r){
  const dx=q.x-p.x,dz=q.z-p.z;
  for(const o of obstacles){
    const t=clamp(((o.x-p.x)*dx+(o.z-p.z)*dz)/(dx*dx+dz*dz||1),0,1);
    if(Math.hypot(p.x+dx*t-o.x,p.z+dz*t-o.z)>r+Math.hypot(o.w,o.d))continue;
    const n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.25));
    const start=rectangle(p.x,p.z,o).gap;
    for(let i=1;i<=n;i++){
      const gap=rectangle(p.x+dx*i/n,p.z+dz*i/n,o).gap;
      if(gap<r&&(gap<=start||i===n))return false;
    }
  }
  return true;
}
const point=(s,r)=>({x:(roll(s)*2-1)*(r.edge-.55),z:r.high-.55-roll(s)*(r.high-r.low-1.1)});
function destination(s,room,boxes,truck,carry=false){
  const obstacles=room.fixed.concat(boxes.map(crate),truck);
  const w=s.worker;
  for(let i=0;i<60;i++){
    const p=carry&&i<14?{x:roll(s)*6-3,z:-22+roll(s)*5}:point(s,room);
    const d=distance(w,p);
    if(d<(i<35?2.4:1)||d>(carry?6.6:15)||!freeSegment(w,p,obstacles,carry?.66:.46))continue;
    return {...p,speed:1+roll(s)*.53};
  }
  return null;
}
export function near(s,room,boxes,t){
  for(let i=0;i<48;i++){
    const p=along(s.worker,roll(s)*Math.PI*2,1.1+roll(s)*1.04);
    if(clear(room,p,.36,boxes,hull(t)))return p;
  }
  return {x:s.worker.x,z:s.worker.z};
}
function abandon(s,delay){
  s.mode='walk';s.cool=delay;s.goal=null;s.rest=0;
  s.worker.intercept=false;s.worker.carry=0;s.worker.bend=0;
}
export function dropBall(s,room,boxes,t,p,v){
  const auto=!p;
  if(auto)p=near(s,room,boxes,t);
  if(!available(room,p,radius-.001))return false;
  if(auto){
    const a=bearing(p,s.worker)+(roll(s)-.5)*1.18,speed=1.36+roll(s)*1.8;
    v={x:Math.sin(a)*speed,z:Math.cos(a)*speed};
  }
  s.ball=orb(p.x,p.z,v?.x??0,v?.z??0);
  s.kicker=null;
  if(auto)s.ball.twist=(roll(s)<.5?-1:1)*(5+roll(s)*10);
  abandon(s,0);
  s.hold=false;s.quiet=0;s.drops++;emit(s,'drop');return true;
}
export function workers(s){
  const list=[s.worker];
  for(const a of s.team)list.push(a.worker);
  return list.sort((a,b)=>a.id-b.id);
}
export function playState(room,boxes,t,seed,count=1){
  const worker={id:0,x:0,z:-20,yaw:0,travel:0,speed:0,paused:false,kick:0};
  const s={team:[],rng:(seed+158)>>>0,worker,mode:'walk',cool:0,rest:0,goal:null,hold:false,quiet:0,
    acousticSeed:seed>>>0,serial:0,kicks:0,drops:0,bumps:0,rebounds:0,carries:0,feints:0,ignored:0,tips:0,
    strikes:0,spills:0,saves:0,brace:0,truckHits:0,recovery:0,wobble:0,feedback:'',feedbackTime:0};
  for(let i=0;i<400;i++){
    const p=point(s,room);
    if(p.z<-23.5||p.z>-16.9||!clear(room,p,1.05,boxes,hull(t))||distance(p,t)<3.8)continue;
    Object.assign(worker,p);break;
  }
  dropBall(s,room,boxes,t);
  for(let id=1;id<count;id++){
    for(let j=0;j<320;j++){
      const p=point(s,room);
      if(!clear(room,p,.66,boxes,hull(t))||workers(s).some(w=>distance(w,p)<1.65)||distance(p,s.ball)<1.4)continue;
      s.team.push({rng:Math.floor(roll(s)*4294967296),worker:{...worker,...p,id},mode:'walk',rest:0,cool:0,hold:true});
      break;
    }
  }
  return s;
}
export function holdBall(s,p){
  abandon(s,0);s.hold=true;s.quiet=0;s.kicker=null;s.ball=orb(p.x,p.z);
}
const handling=s=>['scoop','carry','set'].includes(s.mode);
function planShot(s,boxes,t,load){
  const b=s.ball,w=s.worker;
  const moving=Math.abs(t.speed)>.18,choice=roll(s);
  let aim='free',target=null;
  if(moving&&choice<(load?.64:.34)&&distance(w,t)>2.1&&distance(w,t)<9){
    aim='truck';target=load??t;
  }else if(boxes.length&&choice<.72){
    const options=boxes.filter(o=>distance(b,o)>1.1&&distance(b,o)<8);
    if(options.length){aim='box';target=options[Math.floor(roll(s)*options.length)]}
  }
  const soft=!target&&roll(s)<.45;
  const speed=soft?1.05+roll(s)*1.75:target?6.1+roll(s)*2:3.9+roll(s)*3.6;
  let yaw=bearing(w,b)+(roll(s)-.5)*1.25;
  let vy=soft?.38+roll(s)*.72:1.7+roll(s)*1.7;
  if(target){
    const d=distance(b,target),lead=clamp(d/speed,.23,1.35);
    const end=aim==='truck'?along(target,t.yaw,t.speed*lead*.78):target;
    yaw=bearing(b,end)+(roll(s)-.5)*.105;
    const time=clamp(distance(b,end)/speed,.22,1.5);
    vy=aim==='truck'&&load?clamp((load.y+.34-radius)/time+4.905*time,2,6.5):1.2+roll(s)*.75;
  }
  return {aim,yaw,speed,vy,twist:(roll(s)-.5)*(target?7:21)};
}
function strike(s,boxes,t,load){
  const b=s.ball,w=s.worker;
  const shot=planShot(s,boxes,t,load);
  const {yaw,speed,vy,twist}=shot;
  w.kick=.39;w.kickYaw=w.yaw=yaw;w.speed=0;
  Object.assign(b,{vx:Math.sin(yaw)*speed,vz:Math.cos(yaw)*speed,vy,twist});
  s.lastShot=shot;s.quiet=0;s.kicks++;
  s.kicker=w.id;s.kickAge=0;s.kickPoint={x:b.x,z:b.z};
  abandon(s,1.8+roll(s)*3.5);s.rest=.42;emit(s,'kick');
}
function consider(s,room,boxes,truck){
  const w=s.worker,b=s.ball,d=distance(w,b);
  if(s.hold||s.cool>0||s.mode!=='walk'||d>interest||b.y>1.5&&b.vy>=0)return;
  if(!freeSegment(w,b,room.fixed.concat(boxes.map(crate),truck),.16)){s.cool=.36;return}
  // Draw once per encounter. Ignoring a ball lasts several seconds even
  // at high frame rates. A feint begins as a genuine approach.
  const choice=roll(s);
  if(choice<.14){s.ignored++;s.cool=3+roll(s)*5;return}
  s.mode='approach';s.rest=0;s.goal=null;
  s.feint=choice<.31?.34+roll(s)*.62:0;s.take=choice>.72;
  s.chase=4.8;s.worker.intercept=true;
}
function walk(s,room,boxes,t,load,dt,people){
  const w=s.worker,b=s.ball,truck=hull(t);
  w.kick=Math.max(0,w.kick-dt);s.cool=Math.max(0,s.cool-dt);
  s.rest=Math.max(0,s.rest-dt);
  consider(s,room,boxes,truck);
  const stop=()=>{w.speed=0;w.paused=true};
  if(s.mode==='scoop'||s.mode==='set'){
    stop();
    const u=clamp(s.handTime+=dt/.56,0,1),up=s.mode==='scoop'?u:1-u;
    w.bend=Math.sin(u*Math.PI)*.82;w.carry=up;
    const grip=along(w,w.yaw,.53);
    b.x=s.foot.x+(grip.x-s.foot.x)*up;b.z=s.foot.z+(grip.z-s.foot.z)*up;
    b.y=radius+(1.18-radius)*up*up;
    if(u>=1){
      if(s.mode==='set')strike(s,boxes,t,load);
      else {s.mode='carry';s.goal=destination(s,room,boxes,truck,true);s.carries++;emit(s,'carry')}
    }
    return;
  }
  if(s.mode==='approach'){
    s.chase-=dt;
    if(s.feint>0&&(s.feint-=dt)<=0){
      abandon(s,2.5+roll(s)*3);s.feints++;s.rest=.3;emit(s,'feint');return stop();
    }
    if(s.chase<0||distance(w,b)>interest+1.35){
      abandon(s,1.4);return stop();
    }
    if(distance(w,b)<.88&&b.y<.6&&Math.abs(b.vy)<3.8){
      if(!freeSegment(w,b,room.fixed.concat(boxes.map(crate),truck),.14)){abandon(s,1.2);return stop()}
      if(s.take&&Math.hypot(b.vx,b.vz)<3.3){
        w.yaw=bearing(w,b);s.foot={x:b.x,z:b.z};s.handTime=0;s.mode='scoop';
        w.intercept=false;b.vx=b.vy=b.vz=b.twist=0;emit(s,'scoop');return stop();
      }
      strike(s,boxes,t,load);return stop();
    }
  }
  if(s.rest>0||w.kick>0)return stop();
  const chase=s.mode==='approach',carrying=s.mode==='carry';
  if(!s.goal&&!chase&&!carrying){
    s.goal=destination(s,room,boxes,truck);
    if(!s.goal){s.rest=.27;return stop()}
  }
  const lead=clamp((distance(w,b)-.7)/2,0,.35);
  const dest=chase?{x:b.x+b.vx*lead,z:b.z+b.vz*lead,speed:1.93}:s.goal;
  const d=dest?distance(w,dest):0;
  if(d>.055){
    const yaw=bearing(w,dest);
    const turn=Math.atan2(Math.sin(yaw-w.yaw),Math.cos(yaw-w.yaw));
    w.yaw+=clamp(turn,-dt*6,dt*6);
    if(Math.abs(turn)>.65&&!chase){
      if(carrying)Object.assign(b,along(w,w.yaw,.53));
      return stop();
    }
  }
  if(chase&&d<.66)return stop();
  const speed=Math.min(dest?.speed||0,w.speed+dt*5),p=along(w,w.yaw,Math.min(speed*dt,d));
  const clearance=rectangle(p.x,p.z,truck).gap;
  const blocked=clearance<.45&&clearance<rectangle(w.x,w.z,truck).gap||
    people.some(q=>q!==w&&distance(p,q)<.72&&distance(p,q)<=distance(w,q))||
    !available(room,p,.435)||boxes.some(o=>{
      const r=crate(o),d=rectangle(p.x,p.z,r).gap;
      return d<.435&&d<=rectangle(w.x,w.z,r).gap;
    });
  if(d<.08||blocked){
    if(carrying){
      let foot;
      for(const offset of [0,.6,-.6,1.4,-1.4,2.4,-2.4,Math.PI]){
        const q=along(w,w.yaw+offset,.66);
        if(clear(room,q,.325,boxes,truck)){foot=q;w.yaw+=offset;break}
      }
      if(!foot){s.goal=destination(s,room,boxes,truck,true);return stop()}
      s.foot=foot;s.handTime=0;s.mode='set';
    }else {
      if(chase)abandon(s,1.6);
      s.goal=null;s.rest=blocked?.2:.54+roll(s)*2;
    }
    return stop();
  }
  Object.assign(w,p);w.speed=speed;w.travel+=speed*dt;w.paused=false;
  if(carrying)Object.assign(b,along(w,w.yaw,.53),{y:1.18+.04*Math.sin(w.travel*4.65)});
}
// A load has an underside. A rolling ball below it can hit the wheels,
// but only a sufficiently strong contact with the carton can dislodge it.
export function cargoHit(b,load){
  if(!load||b.y+radius<load.y||b.y-radius>load.y+(load.height??cartonSide))return 0;
  const n=rectangle(b.x,b.z,tile(load.x,load.z,cartonSide,cartonSide,load.yaw));
  if(n.gap>radius)return 0;
  const dy=b.y-clamp(b.y,load.y,load.y+(load.height??cartonSide)),gap=Math.hypot(Math.max(n.gap,0),dy);
  if(gap>radius)return 0;
  const lift=gap?dy/gap:0,side=gap?Math.max(0,n.gap)/gap:1;
  const speed=-((b.vx-(load.vx||0))*n.x*side+(b.vz-(load.vz||0))*n.z*side+b.vy*lift);
  if(speed<=0)return 0;
  b.x+=n.x*side*(radius-gap+.001);b.z+=n.z*side*(radius-gap+.001);b.y+=lift*(radius-gap+.001);
  b.vx+=speed*1.5*n.x*side;b.vz+=speed*1.5*n.z*side;b.vy+=speed*1.5*lift;
  return speed;
}
export function feedback(s,text,time=1.6){s.feedback=text;s.feedbackTime=time}
export function advancePlay(s,room,boxes,t,load,grip,dt,fixed=false,threat=null,signal=null){
  moveClamps(s,load,threat,dt);
  if(s.kicker!=null)s.kickAge+=dt;
  s.age+=dt;
  s.feedbackTime=Math.max(0,s.feedbackTime-dt);
  s.wobble=Math.max(0,s.wobble-dt);
  if(s.recovery>0){
    s.recovery=Math.max(0,s.recovery-dt);
    if(s.fall&&s.recovery<=3.2-.39){
      hearHit(s,t,s.fall,Math.sqrt(19.62*Math.max(.04,s.fall.y-.112)),'drop');
      s.fall=null;
    }
    if(!s.recovery)feedback(s,'Load recovered');
  }
  const people=workers(s);
  // Only one person may handle the shared ball at a time. Give the closest
  // free inspector the next decision, while everyone else continues patrol.
  if(s.team.length&&s.mode==='walk'&&!s.hold&&!s.cool&&!s.worker.kick){
    let closest=null,d=Math.min(interest,distance(s.worker,s.ball));
    for(const a of s.team){
      const gap=distance(a.worker,s.ball);
      if(gap+.03<d&&!a.worker.kick){closest=a;d=gap}
    }
    if(closest)for(const k of ['worker','goal','rest'])[s[k],closest[k]]=[closest[k],s[k]];
  }
  walk(s,room,boxes,t,load,dt,people);
  for(const a of s.team){
    a.ball=s.ball;
    walk(a,room,boxes,t,null,dt,people);
    delete a.ball;
  }
  if(!s.hold&&!handling(s)){
    const b=s.ball;
    const struck=bounce(b,dt,room,boxes,grip,tile(t.x,t.z,1.36,1.96,t.yaw,1.84),
      (box,v)=>hearHit(s,t,box,v,'floor',boxes,signal));
    if(struck){
      if(s.age>.7||struck!=='floor')emit(s,struck);
      if(struck==='box')s.bumps++;else s.rebounds++;
      if(struck==='truck')s.truckHits++;
    }
    if(load&&!s.recovery){
      const strength=cargoHit(b,load);
      if(strength>0){
        s.strikes++;s.wobble=.56;
        if(strength>.9)hearHit(s,t,load,strength,'load');
        if(strength>=retention(s.brace)){
          s.fall={...load,...along(load,t.yaw,.34),kicker:s.lastImpact.kicker};
          s.recovery=3.2;s.spills++;emit(s,'spill');feedback(s,'Box dropped',1.5);
        }else if(strength>=looseLimit){
          s.saves=(s.saves||0)+1;s.wobble=.18;emit(s,'save');feedback(s,'Clamps held!',2);
        }else {emit(s,'bump');feedback(s,'Load wobbling')}
      }
    }
    s.quiet=Math.hypot(b.vx,b.vz,b.vy)<.075&&b.y<3?s.quiet+dt:0;
    if(s.quiet>=returnAfter)dropBall(s,room,boxes,t);
  }
  if(fixed){
    // Shared trials keep the approved floor plan. Loose cartons can turn
    // onto their sides, but do not slide into someone else's checked route.
    for(const o of boxes){tip(o,dt);o.vx=o.vz=o.omega=0}
  }else drift(boxes,dt,room,grip,[hull(t),...people.map(w=>tile(w.x,w.z,.73,.73))]);
  const tips=boxes.reduce((n,b)=>n+(b.tips||0),0);
  if(tips>s.tips)emit(s,'tip');
  s.tips=tips;
}
export function playLabel(s){
  if(s.threat&&!s.recovery&&!(s.feedbackTime&&s.feedback==='Clamps held!')){
    return s.brace<1?'Bracing for ball':s.threat+' · Clamped';
  }
  if(s.feedbackTime>0)return s.feedback;
  if(s.recovery>0)return 'Picking it back up';
  if(s.mode==='carry'||s.mode==='scoop')return 'Inspector has the ball';
  if(s.mode==='set')return 'Setting up a kick';
  if(s.age<1.15){
    if(s.event==='feint')return 'Changed their mind';
    if(s.event==='tip')return 'Box knocked over';
    if(s.event==='kick')return s.lastShot.aim==='truck'?'Shot at the truck':s.lastShot.aim==='box'?'Shot at a box':s.lastShot.speed<3?'Gentle tap':'Power kick';
  }
  return '';
}

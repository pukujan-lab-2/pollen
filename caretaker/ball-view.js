import {flick} from './throw.mjs';
import {T,V,group,ring,ball,cyl,pi,aura} from '../src/kit.js';
const $=id=>document.getElementById(id);
function write(id,s){const node=$(id);if(node.textContent!==s)node.textContent=s}
const events={kick:'Inspector kicked it',floor:'Ground bounce',wall:'Wall rebound',rack:'Shelf rebound',box:'Box impact',top:'Landed on a box',truck:'Truck contact',drop:'Ceiling drop'};
const cue={kick:'miss',floor:'boop',wall:'box',rack:'box',box:'box',top:'place',truck:'miss',drop:'latch'};
const cm=v=>Math.round(100*v)+' cm';
function chart(rows){
  const c=$('orbGraph'),ctx=c.getContext('2d'),w=c.width,h=c.height;
  ctx.clearRect(0,0,w,h);
  const max=Math.max(.1,...rows.flatMap(r=>[r.je,r.baseline]));
  ctx.fillStyle='#b4c9e7';ctx.font='20px monospace';
  ctx.fillText(cm(max),4,20);ctx.fillText('0',4,h-5);
  ctx.fillStyle='#48627d';
  for(const f of [0,.5,1])ctx.fillRect(92,14+f*(h-24),w-95,1);
  for(const [key,color] of [['baseline','#ffb464'],['je','#59f1ca']]){
    ctx.fillStyle=ctx.strokeStyle=color;ctx.lineWidth=3;ctx.beginPath();
    rows.forEach((p,i)=>{
      const x=96+i*(w-102)/Math.max(12,rows.length-1),y=14+(h-24)*(1-p[key]/max);
      ctx.lineTo(x,y);ctx.fillRect(x-3,y-3,6,6);
    });ctx.stroke();
    const mean=rows.reduce((sum,p)=>sum+p[key],0)/rows.length;
    write(key==='je'?'orbJEPA':'orbPhysics',rows.length?cm(mean):'Waiting');
  }
  write('orbCount',rows.length?'Mean of the last '+rows.length+' forecast'+(rows.length===1?'':'s')+' during motion':'Waiting for one second of visible motion');
}
function metrics(f){
  const q=f.signal,b=q.view.points.ball,n=q.path[9];
  write('orbHeight',b?b.y.toFixed(2)+' m':'Hidden');
  write('orbSpeed',q.path.length?q.speed.toFixed(2)+' m/s':'Unknown');
  write('orbDecision',q.reason);
  write('orbSensors',q.view.beams.length?Object.keys(q.view.points).length+' · 72':'Waiting');
  write('orbOdo',q.view.ego.speed.toFixed(1)+' m/s · '+q.view.imu.acceleration.toFixed(1)+' m/s²');
  write('orbChecks',String(q.checks));
  write('orbNext',n?[n.x,n.y,n.z].map(x=>x.toFixed(1)).join(' / '):'No track');
  write('orbTrack',f.hold?'In your hand':!b?'Out of sight':!n?'Acquiring':q.settled?'At rest':'Visible');
  write('orbJobs',f.delivered+' · '+f.returned);
  write('orbKicks',f.kicks+' · '+f.bumps);
  chart(q.scores);
  for(const btn of document.querySelectorAll('[data-grip]'))btn.setAttribute('aria-pressed',+btn.dataset.grip===f.grip);
}
export function ballView(scene,objects,grid){
  const root=group(scene),piece=group(root);
  root.visible=false;
  ball(piece,0,0,0,.314,.314,.314,'#e6ff29',24);
  for(const a of [0,pi/2]){
    const stripe=ring(piece,0,0,0,.311,.018,'#1c3848');stripe.rotation.x=a;
  }
  const shadow=aura(root,0,.145,0,1.14,1.14,'#061534',.76);
  const spot=ring(root,0,.16,0,.48,.032,'!#f4ff81');
  const halo=ring(root,0,.165,0,.51,.044,'!#fdff72');
  const aim=new T.ArrowHelper(V(1,0,0),V(),1,0xe9ff66);
  aim.line.material.depthTest=aim.cone.material.depthTest=false;
  aim.line.renderOrder=aim.cone.renderOrder=5;root.add(aim);
  objects.push({node:piece,kind:'ball',name:'Ball',size:[.63,.63,.63]});
  const rim=new T.MeshBasicMaterial({color:0x132638,side:T.BackSide});
  const dots=Array.from({length:30},(_,i)=>{
    const dot=ball(root,0,0,0,1,1,1,i%10===9?'!#fffdd4':'!#e8ff53',10);
    ball(dot,0,0,0,1.27,1.27,1.27,rim,10);return dot;
  });
  const route=Array.from({length:12},()=>cyl(root,0,.135,0,.042,1,'!#4fefd4',6));
  const handler=document.createElement('button');
  handler.id='ballHandle';handler.hidden=true;handler.setAttribute('aria-label','Pick up and drop the ball');handler.title='Flick to throw or hold still to drop';
  grid.append(handler);
  let camera,rect,state,game,pointer,serial=0,at=0;
  const ray=new T.Raycaster(),plane=new T.Plane(V(0,1,0),-.1);
  function locate(e){
    const x=(e.clientX-rect.left)/rect.width*2-1,y=1-(e.clientY-rect.top)/rect.height*2;
    ray.setFromCamera({x,y},camera);
    return ray.ray.intersectPlane(plane,V());
  }
  function move(e){
    if(!pointer||pointer.id!==e.pointerId||!camera)return;
    if(!pointer.moved&&Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)<5)return;
    if(!pointer.fromBall){pointer=null;return}
    const p=locate(e);if(!p)return;
    pointer.moved=true;
    pointer.swipe.move(p,e.timeStamp);
    game.hold(p);
  }
  function release(cancel,t=performance.now()){
    if(!pointer)return;
    const {start,fromBall,swipe}=pointer;pointer=null;
    if(fromBall)game.release(cancel?{x:0,z:0}:swipe.velocity(t));
    else if(!cancel)game.drop(start,{x:0,z:0});
  }
  function down(e){
    if(!game||!camera||e.button!==0)return;
    if(pointer){release(true);return}
    const fromBall=e.target===handler;
    if(!fromBall&&e.target.closest('button'))return;
    if(!e.isPrimary)return;
    const start=locate(e);if(!start)return;
    pointer={id:e.pointerId,start,fromBall,x:e.clientX,y:e.clientY};
    if(fromBall){
      if(e.isTrusted)handler.setPointerCapture(e.pointerId);
      e.stopPropagation();
      pointer.swipe=flick(start,e.timeStamp);
      game.hold(state.ball);
    }
  }
  grid.addEventListener('pointerdown',down,true);
  grid.addEventListener('pointermove',e=>{
    if(!pointer||e.pointerId!==pointer.id)return;
    if(!camera){release(true);return}
    for(const sample of e.getCoalescedEvents?.()??[])move(sample);
    move(e);
  },true);
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
    grid.addEventListener(name,e=>{
      if(e.pointerId!==pointer?.id)return;
      if(name==='pointerup')move(e);
      release(name!=='pointerup',e.timeStamp);
    },true);
  }
  handler.onclick=e=>{if(!e.detail&&game)game.drop()};
  for(const btn of document.querySelectorAll('[data-grip]'))btn.onclick=()=>game?.setGrip(+btn.dataset.grip);
  function draw(f,cam,bounds,reading,stamp){
    state=f;const {ball:b,signal:q}=f;
    camera=cam.isOrthographicCamera?cam:null;rect=bounds;
    piece.visible=true;root.visible=true;
    piece.position.set(b.x,b.y+.08,b.z);
    piece.rotation.set(b.spinX,b.spinY,b.spinZ);
    const v=pointer?.swipe?.velocity(stamp);
    const speed=v?Math.hypot(v.x,v.z):0;
    aim.visible=speed>.12&&f.hold;
    if(aim.visible){
      aim.position.copy(piece.position);
      aim.setDirection(V(v.x,0,v.z).normalize());
      aim.setLength(.75+.36*speed,.46,.36);
    }
    shadow.position.set(b.x,.146,b.z);shadow.scale.setScalar(1+Math.min(.35,b.y*.1));
    spot.position.set(b.x,.157,b.z);spot.scale.setScalar(f.hold?1.42:1);
    halo.visible=f.age<.45&&!f.hold;
    if(halo.visible){halo.position.set(b.x,.164,b.z);halo.scale.setScalar(1+f.age*1.7)}
    dots.forEach((dot,i)=>{
      const p=q.path[i];dot.visible=!!p&&!f.hold&&!q.settled;
      if(!dot.visible)return;
      dot.position.set(p.x,.095+p.y,p.z);dot.scale.setScalar((i%10===9?.125:.074)*(bounds.width<560?1.38:1));
    });
    let last=f.pose;
    route.forEach((r,i)=>{
      const next=q.route[i];r.visible=!!next;if(!next)return;
      const dx=next.x-last.x,dz=next.z-last.z;
      r.position.set((next.x+last.x)*.5,.137,(next.z+last.z)*.5);
      r.scale.y=Math.hypot(dx,dz);
      r.quaternion.setFromUnitVectors(V(0,1,0),V(dx,0,dz).normalize());last=next;
    });
    if(camera){
      const p=piece.position.clone().project(camera);
      handler.style.left=50*(1+p.x)+'%';handler.style.top=50*(1-p.y)+'%';
    }
    handler.hidden=!camera;
    if(reading&&stamp-at>115){metrics(f);at=stamp}
    const result=serial!==f.serial?cue[f.event]:null;serial=f.serial;
    return result;
  }
  function caption(f){
    if(f.hold){
      const v=pointer?.swipe?.velocity(performance.now());
      return v&&Math.hypot(v.x,v.z)>.12?'Throw · '+Math.hypot(v.x,v.z).toFixed(1)+' m/s':'Release to drop';
    }
    if(f.age<1&&f.event==='rack')return events.rack;
    if(f.pose.walk.worker.intercept)return 'Lining up a kick';
    if(f.age<1&&f.event)return f.event==='drop'&&Math.hypot(f.ball.vx,f.ball.vz)>.5?'Ball in flight':events[f.event];
    if(f.quiet>.5)return 'Drops again in '+Math.max(1,Math.ceil(60-f.quiet))+' s';
    if(f.signal.loss)return 'Ball out of sight';
    return f.signal.path.length?'3 s forecast':'Finding the ball';
  }
  return {draw,caption,start(g){game=g;serial=0},stop(){
    release(true);handler.hidden=true;root.visible=piece.visible=false;game=camera=state=null;
  }};
}

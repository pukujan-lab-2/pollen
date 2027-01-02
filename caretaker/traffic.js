import {group,box,ring,cyl,ball,aura,batch,pi,chrome,mark} from '../src/kit.js';
import {seal} from './parcel-view.js';
import {side} from './slots.mjs';
import {waypoints,pathPoint} from './fulfillment.mjs';

const clamp=n=>Math.min(1,Math.max(0,n));
const ease=n=>{const k=clamp(n);return k*k*(3-2*k)};
const dark='#10253a',orange='#fb7536';
// All three views draw the same ball, drop shadow and impact pulse.
export function gameBall(root){
  const piece=group(root);
  ball(piece,0,0,0,.314,.314,.314,'#e6ff29',24);
  for(const a of [0,pi/2]){
    const stripe=ring(piece,0,0,0,.311,.018,'#1c3848');stripe.rotation.x=a;
  }
  const shadow=aura(root,0,.145,0,1.14,1.14,'#061534',.76);
  const spot=ring(root,0,.16,0,.48,.032,'!#f4ff81');
  const halo=ring(root,0,.165,0,.51,.044,'!#fdff72');
  const draw=({ball:b,hold,age})=>{
    piece.position.set(b.x,b.y+.08,b.z);
    piece.rotation.set(b.spinX,b.spinY,b.spinZ);
    shadow.position.set(b.x,.146,b.z);shadow.scale.setScalar(1+Math.min(.35,b.y*.1));
    spot.position.set(b.x,.157,b.z);spot.scale.setScalar(hold?1.42:1);
    halo.visible=age<.45&&!hold;
    if(halo.visible){halo.position.set(b.x,.164,b.z);halo.scale.setScalar(1+age*1.7)}
  };
  return {piece,draw,spot};
}
export function sharedBall(scene){
  const root=group(scene),orb=gameBall(root);
  const dots=Array.from({length:9},()=>ball(root,0,0,0,.067,.067,.067,'!#ecff66',8));
  return pose=>{
    root.visible=!!pose?.play;
    if(!root.visible)return;
    orb.draw(pose.play);
    dots.forEach((dot,i)=>{
      const p=pose.ballPath?.[i];
      dot.visible=!!p&&!pose.play.worker.carry;
      if(p)dot.position.set(p.x,.095+p.y,p.z);
    });
  };
}
// Recovery is timed by the simulation. Render the fall, bounce and fork
// descent, then reseat the parcel before the controller resumes travel.
export function loadPose(p){
  const s=p?.play;
  if(!p?.cargo||!s)return p;
  if(!s.recovery)return s.wobble?{...p,lean:.26*s.wobble*Math.sin(32*s.wobble)}:p;
  const t=3.2-s.recovery,up=ease((t-1.95)/1.25);
  const down=clamp(t/.39),rest=down*down*(1-up);
  const bounce=clamp((t-.39)/.34);
  const shift=.42*ease(t/.55)*(1-ease((t-1.44)/.51));
  const [x,y,z]=p.cargo;
  const h=p.h+(.107-p.h)*ease((t-.55)/.89)*(1-up);
  const height=y+(.112-y)*rest+.118*Math.sin(pi*bounce);
  const lean=.39*Math.sin(pi*clamp(t/.71));
  return {...p,h,lean,cargo:[x+Math.sin(p.yaw)*shift,height,z+Math.cos(p.yaw)*shift]};
}
export function stripedBox(p){
  const g=group(p);
  box(g,0,0,0,.90,.82,.83,orange,.048);
  for(const s of [-1,1]){
    box(g,s*.32,0,0,.085,.84,.85,dark);
    box(g,0,0,s*.42,.34,.32,.024,'!#ffdfa3');
    box(g,0,0,s*.437,.05,.16,.012,dark);
  }
  box(g,0,.423,0,.86,.019,.095,'!#ffd890');
  box(g,0,.438,.18,.34,.023,.15,dark);
  for(let i=0;i<5;i++)box(g,-.11+i*.05,.454,.18,.016,.009,.11,'!#fff1dd');
  batch(g);g.scale.setScalar(side/.91);return g;
}
function trolley(p){
  const g=group(p);
  box(g,0,.33,0,1.56,.31,.96,dark,.07);
  box(g,0,.58,0,1.59,.25,1.03,'#ffc444',.05);
  for(const s of [-1,1]){
    for(const z of [-.48,.48])cyl(g,s*.49,.24,z,.165,.14,dark,12).rotation.x=pi/2;
    box(g,s*.71,.91,-.43,.06,.8,.07,chrome);
    box(g,s*.72,.56,.53,.11,.15,.05,'!#ff5120');
  }
  box(g,0,1.28,-.43,1.48,.08,.08,chrome);
  box(g,0,.83,0,.9,.27,.74,'#384e6a',.04);
  mark(g,'SUPPLY',0,.82,.38,1.12,'#ffdf91');
  batch(g);
  return g;
}
// A moving restock cart leaves three cartons. Their final poses are the very
// same measurements used by the simulator. The animation never decides a hit.
export function traffic(scene,objects){
  const cart=trolley(scene);
  const crates=Array.from({length:7},()=>{
    const body=stripedBox(scene),warning=group(scene);
    ring(warning,0,0,0,.78,.04,'!#ff8550');
    for(let i=0;i<8;i++)box(warning,.93*Math.cos(i*pi/4),0,.93*Math.sin(i*pi/4),.13,.03,.064,'!#ffb664').rotation.y=-i*pi/4;
    batch(warning);
    return {body,warning,print:seal(body,.45,.457)};
  });
  if(objects){
    crates.forEach(({body},i)=>objects.push({node:body,kind:'box',name:'Box '+(i+1),index:i,size:[.91,.89,.85]}));
    objects.push({node:cart,kind:'cart',name:'Cart',size:[1.64,1.32,1.1],y:.66});
  }
  return (layout,elapsed)=>{
    const boxes=layout?.debris;
    cart.visible=!!boxes&&elapsed>=0&&elapsed<4.45;
    const x=-10+elapsed*4.65;
    const zAt=position=>{
      if(!boxes?.length)return -19;
      const order=boxes.slice().sort((a,b)=>a.x-b.x);
      const i=order.findIndex(b=>b.x>=position);
      if(i<0)return order.at(-1).z;
      if(!i)return order[0].z;
      const a=order[i-1],b=order[i];
      return a.z+(b.z-a.z)*ease((position-a.x)/Math.max(.01,b.x-a.x));
    };
    if(cart.visible)cart.position.set(x,0,zAt(x));
    crates.forEach(({body,warning},i)=>{
      const o=boxes?.[i];
      body.visible=warning.visible=!!o;
      if(!o)return;
      crates[i].print(o.parcel);
      const t=cart.visible?elapsed-(o.x+10)/4.65:1;
      const fall=clamp(t/.51),open=ease(t/.65);
      body.visible=t>-.16;
      const jump=Math.max(0,Math.sin((t-.51)*22))*.146*(1-clamp((t-.51)/.35));
      body.position.set(o.x+Math.min(0,t)*4.65,.1+side/2+(o.rise||0)+(1-fall*fall)*.84+jump,cart.visible&&t<0?zAt(x):o.z);
      body.rotation.set((1-open)*1.48+(o.rollX||0),o.yaw*open,(1-open)*-.36+(o.rollZ||0),'YXZ');
      warning.visible=t>=0;
      warning.position.set(o.x,.136,o.z);
      warning.scale.setScalar(1+.036*Math.sin(elapsed*4+i));
    });
    return cart.visible?cart.position:null;
  };
}
export function routeLines(scene,color){
  const root=group(scene),lines=[];
  for(let i=0;i<15;i++){
    const g=group(root);
    box(g,0,0,0,.099,.014,1,'!'+color);
    lines.push(g);
  }
  const goal=ring(root,0,0,0,.28,.058,'!'+color);
  const warning=group(root);
  for(const s of [-1,1])box(warning,0,0,0,.17,.043,1.04,'!#ff554c').rotation.y=s*.8;
  return (q,failed=false)=>{
    root.visible=q?.lane!=null;
    if(!root.visible)return;
    const points=waypoints(q);
    lines.forEach((line,i)=>{
      const [x,z]=points[i],[u,v]=points[i+1];
      line.position.set((x+u)/2,.126,(z+v)/2);
      line.scale.z=Math.max(.02,Math.hypot(u-x,v-z));line.rotation.y=Math.atan2(u-x,v-z);
    });
    goal.position.set(q.lane,.135,-14.7);
    warning.visible=failed;
    if(failed)warning.position.set(pathPoint(q,q.blockedZ??-18.1).x,.16,q.blockedZ??-18.1);
  };
}

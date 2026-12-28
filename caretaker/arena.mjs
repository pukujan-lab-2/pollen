import {side} from './slots.mjs';
// Metres. Y is the height above the floor. Rectangles use the Three.js yaw convention.
export const radius=.31, g=9.81, clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
export const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
export const tile=(x,z,w,d,yaw=0,h=3)=>({x,z,w:w/2,d:d/2,yaw,h});
// The simulator and the camera-derived map use the same physical profiles.
// Only the measured position, angle and height enter the driver's copy.
export function walls(edge,low,high){
  return [tile(-edge-.25,-20,.5,20),tile(edge+.25,-20,.5,20),tile(0,low-.25,20,.5),tile(0,high+.25,20,.5)]
    .map(r=>({...r,surface:'wall'}));
}
export const rack=(x,z,yaw,deck)=>({...tile(x,z,2.75,1.39,yaw,deck+2.84),deck,surface:'rack'});
export function boundaries(layout){
  const edge=.0799*layout.width,low=-28.55,high=-11.66;
  const fixed=[...walls(edge,low,high),tile(2,-12.41,1.52,1.57,0,1.88)];
  layout.rackX.forEach((x,i)=>{
    const deck=layout.height[i]/100;
    fixed.push(rack(x,-26.95,layout.angle[i]*Math.PI/180,deck));
  });
  return {edge,low,high,fixed};
}
export const crate=o=>tile(o.x,o.z,side,side,o.yaw,side+.1);
export function rectangle(x,z,r){
  const c=Math.cos(r.yaw),s=Math.sin(r.yaw),a=x-r.x,b=z-r.z,u=c*a-s*b,v=s*a+c*b;
  let dx=u-clamp(u,-r.w,r.w),dz=v-clamp(v,-r.d,r.d);
  let gap=Math.hypot(dx,dz);
  if(gap){dx/=gap;dz/=gap}
  else if(Math.abs(u)-r.w>Math.abs(v)-r.d){dx=Math.sign(u)||1;gap=Math.abs(u)-r.w}
  else {dz=Math.sign(v)||1;gap=Math.abs(v)-r.d}
  return {x:dx*c+dz*s,z:dz*c-dx*s,gap};
}
export function available(room,p,r){
  return Math.abs(p.x)+r<room.edge&&p.z-r>room.low&&p.z+r<room.high&&room.fixed.slice(4).every(o=>rectangle(p.x,p.z,o).gap>r);
}
export function orb(x,z,vx=0,vz=0,y=3.75,vy=0){
  return {x,y,z,vx,vy,vz,spinX:0,spinY:0,spinZ:0,twist:0};
}
export function roll(b,dt,grip){
  const airborne=b.y>radius+.00001||b.vy>0;
  let hit=false;
  if(airborne){
    b.y+=b.vy*dt-g*dt*dt/2;b.vy-=g*dt;
    if(b.y<=radius){
      b.y=radius;hit=b.vy<-.92;b.vy=b.vy<-.55?-b.vy*.65:0;
      b.vx*=.945;b.vz*=.945;
    }
  }
  const v=Math.hypot(b.vx,b.vz),drag=airborne?.044*v:grip*(.74+.088*v);
  const factor=v?Math.max(0,1-dt*drag/v):0;
  b.x+=b.vx*dt*(1+factor)*.5;b.z+=b.vz*dt*(1+factor)*.5;
  b.vx*=factor;b.vz*=factor;
  // Sidespin curves the flight and fades quickly against the floor.
  if(b.twist){
    const angle=b.twist*(airborne?.011:.004)*dt,c=Math.cos(angle),s=Math.sin(angle);
    const vx=b.vx;
    b.vx=c*vx+s*b.vz;b.vz=c*b.vz-s*vx;
    b.spinY+=b.twist*dt;b.twist*=Math.exp(-(airborne?.32:2.2)*dt);
  }
  b.spinX+=b.vz*dt/radius;b.spinZ-=b.vx*dt/radius;
  return hit;
}
// Walls and racks block the ball up to the ceiling. Sweep the centre
// against the padded faces in local space so a throw through a corner
// rebounds off the first face it crosses, even between forecast samples.
function faceHit(x,z,dx,dz,r){
  const c=Math.cos(r.yaw),s=Math.sin(r.yaw),w=r.w+radius,d=r.d+radius;
  const u=c*(x-r.x)-s*(z-r.z),v=s*(x-r.x)+c*(z-r.z);
  const du=c*dx-s*dz,dv=s*dx+c*dz;
  if(Math.abs(u)>w+Math.abs(du)||Math.abs(v)>d+Math.abs(dv))return;
  const tx=du?(-Math.sign(du)*w-u)/du:-Infinity;
  const tz=dv?(-Math.sign(dv)*d-v)/dv:-Infinity;
  const t=Math.max(tx,tz);
  if(t<0||t>1||Math.abs(u+t*du)>w+1e-8||Math.abs(v+t*dv)>d+1e-8)return;
  const side=tx>tz?-Math.sign(du):-Math.sign(dv);
  return {t,x:side*(tx>tz?c:s),z:side*(tx>tz?-s:c)};
}
// A fast pointer can jump across a whole rack in one event. Keep the
// ball on the near side while the gesture still supplies throw velocity.
export function dragBall(room,b,p){
  const dx=p.x-b.x,dz=p.z-b.z;
  let t=1;
  for(const r of room.fixed){
    if(!r.surface)continue;
    const hit=faceHit(b.x,b.z,dx,dz,r);
    if(hit)t=Math.min(t,Math.max(0,hit.t-.0001));
  }
  return {x:b.x+dx*t,z:b.z+dz*t};
}
// Resolve top and side impacts separately. A high ball can pass over a box.
export function impact(b,r,box,previousY,x=b.x,z=b.z,contact=null){
  if(r.surface){
    const dx=b.x-x,dz=b.z-z,n=faceHit(x,z,dx,dz,r);
    if(n){
      // Reflect the remaining distance as well as the velocity.
      const rebound=.0001-1.78*(1-n.t)*(dx*n.x+dz*n.z);
      b.x+=n.x*rebound;b.z+=n.z*rebound;
      const speed=Math.min(0,b.vx*n.x+b.vz*n.z);
      b.vx-=1.78*speed*n.x;b.vz-=1.78*speed*n.z;
      return r.surface;
    }
  }
  const n=rectangle(b.x,b.z,r);
  if(n.gap>=radius||(!r.surface&&b.y-radius>=r.h))return;
  if(!r.surface&&previousY>=r.h+radius-.002&&b.vy<0){
    if(box&&b.vy<-.9)contact?.(box,-b.vy);
    b.y=r.h+radius;b.vy=-b.vy*.53;
    if(b.vy<.36){b.vy=0;b.vx+=n.x*.015;b.vz+=n.z*.015}
    return 'top';
  }
  const overlap=radius-n.gap+.0001;
  b.x+=n.x*overlap;b.z+=n.z*overlap;
  const rel=(b.vx-(box?.vx||0))*n.x+(b.vz-(box?.vz||0))*n.z;
  if(rel>=0)return;
  if(box&&rel<-.9)contact?.(box,-rel);
  // Transfer a share of the normal impulse to the light cartons.
  const impulse=-rel*(box?1.6/1.42:1.78);
  b.vx+=impulse*n.x;b.vz+=impulse*n.z;
  if(box){
    box.vx=(box.vx||0)-impulse*.42*n.x;box.vz=(box.vz||0)-impulse*.42*n.z;
    box.omega=(box.omega||0)+((b.x-r.x)*n.z-(b.z-r.z)*n.x)*impulse*.53;
    if(impulse>4&&!box.tipping){
      // Roll onto the side away from the impact. Snap only the resting
      // orientation, the renderer animates the pivot over the lower edge.
      const a=n.x*Math.cos(r.yaw)-n.z*Math.sin(r.yaw);
      const d=n.x*Math.sin(r.yaw)+n.z*Math.cos(r.yaw);
      const axis=Math.abs(a)>Math.abs(d)?'rollZ':'rollX';
      box.tipping={axis,from:box[axis]||0,turn:Math.sign(axis==='rollZ'?a:-d)*Math.PI/2,t:0};
      box.tips=(box.tips||0)+1;
    }
  }
  return rel<-.4?(box?'box':r.surface||'wall'):null;
}
export function tip(box,dt){
  const m=box.tipping;
  if(!m)return;
  m.t=Math.min(1,m.t+dt/.52);
  const t=m.t;
  const p=t<.76?t/.76:1-.085*Math.sin((t-.76)/.24*Math.PI);
  box[m.axis]=m.from+m.turn*p;
  box.rise=side/2*(Math.abs(Math.cos(m.turn*p))+Math.abs(Math.sin(m.turn*p))-1);
  if(t===1){box.rise=0;box.tipping=null}
}
function slide(a,n,depth,other){
  if(depth<=0)return;
  const f=other ? .5 : 1;
  a.x+=n.x*depth*f;a.z+=n.z*depth*f;
  if(other){other.x-=n.x*depth*f;other.z-=n.z*depth*f}
  const rel=(a.vx-(other?.vx||0))*n.x+(a.vz-(other?.vz||0))*n.z;
  if(rel>=0)return;
  const j=-1.38*rel*f;
  a.vx+=j*n.x;a.vz+=j*n.z;
  if(other){other.vx=(other.vx||0)-j*n.x;other.vz=(other.vz||0)-j*n.z}
}
export function drift(boxes,dt,room,grip,obstacles=[]){
  for(const o of boxes){
    tip(o,dt);
    if(!o.vx&&!o.vz&&!o.omega)continue;
    o.vx??=0;o.vz??=0;
    o.x+=o.vx*dt;o.z+=o.vz*dt;o.yaw+=(o.omega||0)*dt;
    const f=Math.max(0,1-2.55*grip*dt/(Math.hypot(o.vx,o.vz)||.0001));
    o.vx*=f;o.vz*=f;o.omega=(o.omega||0)*Math.exp(-4*dt);if(Math.abs(o.omega)<.018)o.omega=0;
    for(const r of [...room.fixed,...obstacles]){
      const n=rectangle(o.x,o.z,r);
      slide(o,n,.618-n.gap);
    }
    for(const q of boxes){
      if(q===o)continue;
      const d=distance(o,q);
      if(d&&d<1.24)slide(o,{x:(o.x-q.x)/d,z:(o.z-q.z)/d},1.24-d,q);
    }
  }
}
export function bounce(b,dt,room,boxes,grip,truck=null,contact=null){
  const {x,y,z}=b;
  let event=roll(b,dt,grip)?'floor':null;
  for(const obj of room.fixed)event=impact(b,obj,null,y,x,z)||event;
  for(const box of boxes)event=impact(b,crate(box),box,y,b.x,b.z,contact)||event;
  if(truck&&impact(b,truck,null,y))event='truck';
  return event;
}

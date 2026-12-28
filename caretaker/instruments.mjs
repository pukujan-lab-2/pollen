import {tile,crate} from './arena.mjs';
const half=Math.PI/2,head=1.97;
// Simulator side only. Four 90-degree virtual cameras read colour tags. Each
// tag is paired with a collocated range beam. Solid objects block the beam.
function hit(x,z,dx,dz,r){
  const c=Math.cos(r.yaw),s=Math.sin(r.yaw),u=c*(x-r.x)-s*(z-r.z),v=s*(x-r.x)+c*(z-r.z);
  const a=(dx*c-dz*s)||1e-12,b=(dx*s+dz*c)||1e-12;
  const x0=(-r.w-u)/a,x1=(r.w-u)/a,z0=(-r.d-v)/b,z1=(r.d-v)/b;
  const first=Math.max(0,Math.min(x0,x1),Math.min(z0,z1));
  const last=Math.min(Math.max(x0,x1),Math.max(z0,z1));
  return first<=last?[first,last]:null;
}
function quant(n,unit=1000){return Math.round(n*unit)/unit}
export function sense(room,bot,boxes,person,sphere){
  const tags=[],beams=[],solids=room.fixed.concat(boxes.map(crate));
  const human=tile(person.x,person.z,.53,.45,person.yaw,2);
  solids.push(human);
  function tag(id,o,y,own=null,offset=0){
    const dx=o.x-bot.x,dz=o.z-bot.z,dy=y-head,d=Math.hypot(dx,dz);
    if(d<.14||d>21)return;
    const az=Math.atan2(dx,dz)-bot.yaw,face=Math.round(az/half);
    const depth=d*Math.cos(az-face*half);
    if(Math.abs(dy)>depth*2.85)return;
    for(const r of solids){
      if(own===r)continue;
      const h=hit(bot.x,bot.z,dx,dz,r);
      if(h&&h[0]<.998&&head+dy*(dy<0?Math.min(1,h[1]):h[0])<r.h)return;
    }
    // Pinhole projection. A subpixel centroid is read at 1/8 pixel.
    const u=quant(128+128*Math.tan(az-face*half),8),v=quant(368-dy*128/depth,8);
    tags.push({id,cam:(face+8)%4,u,v,range:quant(Math.hypot(d,dy)-offset)});
  }
  if(sphere)tag('ball',sphere,sphere.y,null,.31);
  tag('helmet',person,1.96,human);
  boxes.forEach((b,i)=>{
    const r=solids[room.fixed.length+i],key='crate'+i;
    tag(key,b,.87,r);
    tag(key+'R',{x:b.x+.33*Math.cos(b.yaw),z:b.z-.33*Math.sin(b.yaw)},.87,r);
  });
  // Reflective strips along the walls, the rack faces and the conveyor.
  room.fixed.forEach((r,i)=>{
    if(i>=4)tag('station'+i,r,r.h,r);
    if(i>4)tag('station'+i+'R',{x:r.x+.72*Math.cos(r.yaw),z:r.z-.72*Math.sin(r.yaw)},r.h,r);
  });
  for(let k=0;k<72;k++){
    const a=k*Math.PI/36+bot.yaw,dx=Math.sin(a),dz=Math.cos(a);
    let dist=24,wall=false,surface;
    for(let i=0;i<solids.length;i++){
      const r=solids[i],h=hit(bot.x,bot.z,dx,dz,r);
      if(!h||h[0]>dist||h[0]<=0)continue;
      dist=h[0];wall=i<4;surface=i<room.fixed.length?'fixed':r===human?'worker':'crate'+(i-room.fixed.length);
    }
    beams.push([k,quant(dist,100),wall,surface]);
  }
  const forks={height:quant(bot.h??.32),load:bot.load?.kind??null};
  return {tags,beams,forks,imu:{heading:quant(bot.yaw,10000),acceleration:quant(bot.accel||0)},
    wheel:quant(bot.travel,10000)};
}
// Robot side. No world transform, mesh, velocity label or random seed crosses
// this boundary. Wheel travel is measured relative to a known dock origin.
export function odometer(){
  const p={x:0,z:-14.7,yaw:Math.PI,travel:0};
  return packet=>{
    const {imu,wheel,beams,tags}=packet,move=wheel-p.travel;
    const mid=(p.yaw+imu.heading)/2;
    p.yaw=imu.heading;p.travel=wheel;
    p.x+=Math.sin(mid)*move;p.z+=Math.cos(mid)*move;
    const points={};
    for(const {id,cam,u,v,range} of tags){
      const a=p.yaw+cam*half,dx=(u-128)/128,dy=(368-v)/128;
      const k=(range+(id==='ball'?.31:0))/Math.hypot(1,dx,dy);
      points[id]={x:p.x+k*(Math.sin(a)+dx*Math.cos(a)),y:head+dy*k,z:p.z+k*(Math.cos(a)-dx*Math.sin(a))};
    }
    const walls=beams.filter(q=>q[2]).map(([k,d])=>{
      const a=k*Math.PI/36+p.yaw;
      return {x:p.x+d*Math.sin(a),z:p.z+d*Math.cos(a)};
    });
    return {ego:{...p,speed:move*10},points,walls,imu,beams};
  };
}

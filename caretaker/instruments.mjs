import {printFace,readable} from './qr.mjs';
import {scanPrint} from './scanner.mjs';
import {opening,slotAt,side} from './slots.mjs';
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
  const people=Array.isArray(person)?person:[person];
  const workers=people.map(w=>tile(w.x,w.z,.53,.45,w.yaw,2));
  solids.push(...workers);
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
    const reading={id,cam:(face+8)%4,u,v,range:quant(Math.hypot(d,dy)-offset)};
    tags.push(reading);
    return reading;
  }
  if(sphere)tag('ball',sphere,sphere.y,null,.31);
  people.forEach((w,i)=>tag('helmet'+(i||''),w,1.96,workers[i]));
  boxes.forEach((b,i)=>{
    const r=solids[room.fixed.length+i],key='crate'+i;
    const reading=tag(key,b,side+.1,r);
    if(reading&&b.parcel){
      const f=printFace(b);
      // A blank reading is not a material ID. The truck has to maneuver.
      const eye={x:bot.x,y:head,z:bot.z};
      reading.track=b.track;
      reading.normal=[quant(f.nx),quant(f.nz)];
      if(readable(eye,f)&&tag('qr'+i,f,f.y,r))reading.scan=scanPrint(b.parcel);
    }
    tag(key+'R',{x:b.x+.33*Math.cos(b.yaw),z:b.z-.33*Math.sin(b.yaw)},side+.1,r);
  });
  // Reflective strips along the walls, the rack faces and the conveyor.
  room.fixed.forEach((r,i)=>{
    if(i>=4)tag('station'+i,r,r.h,r);
    if(i>4&&bot.shelves){
      for(let k=0;k<6;k++){
        const j=(i-5)*6+k,p=slotAt(r,k),o=bot.shelves[j];
        const face={x:p.x+.62*Math.sin(r.yaw),z:p.z+.62*Math.cos(r.yaw)};
        const sx=bot.x-face.x,sz=bot.z-face.z;
        if(Math.sin(r.yaw)*sx+Math.cos(r.yaw)*sz<Math.hypot(sx,sz)*.18)continue;
        const light=tag('slot'+j,face,p.deck-.07,r);
        if(light){
          // Optical occupancy lamp and vertical range profile at the rack.
          light.full=!!o;
          if(o){
            light.height=quant(o.height,200);
            const f={...face,nx:Math.sin(r.yaw),nz:Math.cos(r.yaw),ny:0,y:p.deck+o.height/2};
            if(Math.hypot(sx,sz)<2.15&&Math.abs(f.y-bot.h-.33)<.48&&readable({x:bot.x,z:bot.z,y:bot.h+.33},f))light.scan=scanPrint(o);
          }
          light.space=quant(opening-(o?.height||0),200);
        }
      }
    }
    if(i>4)tag('station'+i+'R',{x:r.x+.72*Math.cos(r.yaw),z:r.z-.72*Math.sin(r.yaw)},r.h,r);
  });
  for(let k=0;k<72;k++){
    const a=k*Math.PI/36+bot.yaw,dx=Math.sin(a),dz=Math.cos(a);
    let dist=24,wall=false,surface;
    for(let i=0;i<solids.length;i++){
      const r=solids[i],h=hit(bot.x,bot.z,dx,dz,r);
      if(!h||h[0]>dist||h[0]<=0)continue;
      dist=h[0];wall=i<4;surface=i<room.fixed.length?'fixed':workers.includes(r)?'worker':'crate'+(i-room.fixed.length);
    }
    beams.push([k,quant(dist,100),wall,surface]);
  }
  const forks={height:quant(bot.h??.32),load:bot.load?.kind??null};
  if(bot.recovering)forks.recovering=true;
  if(bot.load)forks.parcel=bot.load.reading;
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
    for(const {id,cam,u,v,range,...reading} of tags){
      const a=p.yaw+cam*half,dx=(u-128)/128,dy=(368-v)/128;
      const k=(range+(id==='ball'?.31:0))/Math.hypot(1,dx,dy);
      points[id]={...reading,x:p.x+k*(Math.sin(a)+dx*Math.cos(a)),y:head+dy*k,z:p.z+k*(Math.cos(a)-dx*Math.sin(a))};
    }
    const walls=beams.filter(q=>q[2]).map(([k,d])=>{
      const a=k*Math.PI/36+p.yaw;
      return {x:p.x+d*Math.sin(a),z:p.z+d*Math.cos(a)};
    });
    return {ego:{...p,speed:move*10},points,walls,imu,beams};
  };
}

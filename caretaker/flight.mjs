import net from './flight-weights.mjs';
import {clamp,radius,orb,bounce,impact,crate,drift} from './arena.mjs';
export const steps=30,dt=.1;
// Inputs are relative, in a coordinate system aligned with observed motion.
// The predictor never receives world seed, ground grip, future kicks or clicks.
function mlp(pairs){
  const ops=pairs.map(([w,b])=>({w:new Float32Array(w.flat()),b:new Float32Array(b),out:new Float64Array(b.length)}));
  return x=>{
    for(const op of ops){
      let k=0;
      for(let i=0;i<op.b.length;i++){
        let v=op.b[i];
        for(let j=0;j<x.length;j++)v+=op.w[k++]*x[j];
        op.out[i]=op===ops.at(-1)?v:v/(1+Math.exp(-v));
      }
      x=op.out;
    }
    return Array.from(x);
  };
}
const encode=mlp(net.encoder),predict=mlp(net.predictor),decode=mlp(net.readout);
export function trajectory(a,b){
  const p=encode(a),c=encode(b),ctx=c.concat(c.map((x,i)=>x-p[i]));
  return t=>{
    const d=predict(ctx.concat([t/3,t*t/9,Math.sqrt(t)]));
    return decode(c.map((x,i)=>x+d[i]));
  };
}
const point=(b,t)=>({x:b.x,y:b.y,z:b.z,lead:t});
// Visible crates can keep sliding when the ball stops or leaves the cameras.
function coast(boxes,map){
  if(boxes.some(o=>o.vx||o.vz))for(let i=0;i<60;i++)drift(boxes,dt/6,map,1);
  return boxes;
}
export function forecast(samples,map,physics=false,onBoxes){
  const boxes=map.boxes.map(q=>({...q}));
  if(samples.length<3){
    onBoxes?.(coast(boxes,map));
    return [];
  }
  const [a,b,c]=samples;
  const dx=c.x-b.x,dz=c.z-b.z,d=Math.hypot(dx,dz);
  const ux=d?dx/d:1,uz=d?dz/d:0;
  const body=orb(c.x,c.z,dx/dt,dz/dt,c.y,(c.y-b.y)/dt);
  const path=[];
  const ground=Math.max(a.y,b.y,c.y)<radius+.025;
  if(ground){body.vy=0;body.y=radius}
  else body.vy-=.4905;
  let prev=0,hit=false;
  if(ground&&d<.012){
    onBoxes?.(coast(boxes,map));
    return Array.from({length:steps},(_,i)=>point(body,(i+1)*dt));
  }
  const f=physics?null:trajectory([-d/10,b.y/4,((b.x-a.x)*ux+(b.z-a.z)*uz)/.6,(b.y-a.y)/.8],[0,c.y/4,d/.6,(c.y-b.y)/.8]);
  for(let k=1;k<=steps;k++){
    const t=k*dt;
    if(physics||hit){
      for(let j=0;j<6;j++){
        bounce(body,dt/6,map,boxes,1);
        drift(boxes,dt/6,map,1);
      }
    }else{
      const [s,h,,vy]=f(t),step=clamp(s*10-prev,0,.82);
      prev+=step;
      body.vy=vy*8;body.vx=step*ux/dt;body.vz=step*uz/dt;
      const target=ground?radius:clamp(h*4,radius,5.5);
      const dy=(target-body.y)/4;
      // The net forecasts free motion, including ground rebounds. Evaluate
      // impacts on the measured map and integrate the rebound independently.
      for(let j=0;j<4;j++){
        if(hit){
          // Finish the rest of this sample after an early impact.
          bounce(body,dt/4,map,boxes,1);
          drift(boxes,dt/4,map,1);
          continue;
        }
        const {x,y,z}=body;
        body.x+=ux*step/4;body.z+=uz*step/4;body.y+=dy;
        drift(boxes,dt/4,map,1);
        for(const r of map.fixed)hit=!!impact(body,r,null,y,x,z)||hit;
        for(const box of boxes)hit=!!impact(body,crate(box),box,y)||hit;
      }
    }
    if(k===10)onBoxes?.(boxes);
    path.push(point(body,t));
  }
  return path;
}

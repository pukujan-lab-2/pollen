// CPU inference only. Inputs are the two fork-camera rasters and actuator
// settings. This module has no access to the simulator, shelf map or scoring.
import net from './fork-weights.mjs';
import {markers} from './optics.mjs';
export const modelVersion='fork-jepa-1';
export const controls=[];
for(let x=-2;x<=2;x++)for(let y=-2;y<=2;y++)for(let z=-2;z<=2;z++)controls.push([x/2,y/2,z/2]);
export const parameters=Object.values(net).flat().reduce((n,[w,b])=>n+b.length*(1+w[0].length),0);
function layers(pairs){
  const ops=pairs.map(([w,b])=>({w:new Float32Array(w.flat()),b:new Float32Array(b),out:new Float64Array(b.length)}));
  return input=>{
    for(const op of ops){
      let k=0;
      for(let i=0;i<op.b.length;i++){
        let v=op.b[i];
        for(let j=0;j<input.length;j++)v+=input[j]*op.w[k++];
        op.out[i]=op===ops.at(-1)?v:v/(1+Math.exp(-v));
      }
      input=op.out;
    }
    return input;
  };
}
export function predictor(model){
 const encode=layers(model.encoder),predict=layers(model.predictor),decode=layers(model.probe);
 return function(previous,current){
  const p=encode(previous).slice(),c=encode(current).slice();
  const inp=[...c,...c.map((v,i)=>4*(v-p[i])),0,0,0],poly=new Float64Array(14);
  return action=>{
    for(let i=0;i<3;i++)inp[i+8]=action[i];
    const dz=predict(inp);
    for(let i=0;i<4;i++)poly[i]=c[i]+dz[i];
    let k=4;
    for(let i=0;i<4;i++)for(let j=0;j<=i;j++)poly[k++]=poly[i]*poly[j];
    return Array.from(decode(poly));
  };
}
}
export const forecaster=predictor(net);
export function cost([x,y,z]){return x*x+(y+.5)**2*.79+z*z}
export function rank(images,gain=1){
  const project=forecaster(...images.map(markers));
  return controls.map((setting,id)=>{
    const action=gain===1?setting:setting.map(v=>v*gain);
    const predicted=project(action);
    return {id,action,predicted,cost:cost(predicted)};
  }).sort((a,b)=>a.cost-b.cost);
}

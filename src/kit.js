import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
export {T};
const geos=new Map(),mats=new Map();
export const pi=Math.PI,tau=pi*2;
const up=new T.Vector3(0,1,0);
export const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
export function rng(seed){return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)}
function geo(key,fn){if(!geos.has(key))geos.set(key,fn());return geos.get(key)}
function material(c){
 if(c.isMaterial)return c;
 if(mats.has(c))return mats.get(c);
 const bright=c[0]==='!',glass=c[0]==='%',metal=c[0]==='~';
 const color=c.slice((bright||glass||metal)?1:0);
 const m=bright?new T.MeshBasicMaterial({color}):glass?
   new T.MeshPhongMaterial({color,transparent:true,opacity:.245,depthWrite:false,side:T.DoubleSide,shininess:85}):
   new T.MeshStandardMaterial({color,metalness:metal?.46:.09,roughness:metal?.32:.63});
 m.userData.key=bright?'emit':glass?c:metal?'steel':'paint';
 mats.set(c,m);
 return m;
}
export function group(p,x=0,y=0,z=0){let g=new T.Group();g.position.set(x,y,z);p.add(g);return g}
export function put(p,geo,c,x,y,z){
 const m=material(c),q=new T.Mesh(geo,m);
 q.position.set(x,y,z);q.castShadow=!m.transparent&&!m.isMeshBasicMaterial;q.receiveShadow=q.castShadow;
 p.add(q);return q;
}
export function box(p,x,y,z,w,h,d,c,r=0){
 const shape=r?geo('r'+[w,h,d,r],()=>new RoundedBoxGeometry(w,h,d,1,r)):geo('b',()=>new T.BoxGeometry());
 const q=put(p,shape,c,x,y,z);
 if(!r)q.scale.set(w,h,d);return q;
}
export function cyl(p,x,y,z,r,h,c,n=24,top=1){
 const q=put(p,geo('c'+[n,top],()=>new T.CylinderGeometry(top,1,1,n)),c,x,y,z);
 q.scale.set(r,h,r);return q;
}
export function ball(p,x,y,z,w,h,d,c,n=12){
 const q=put(p,geo('s'+n,()=>new T.SphereGeometry(1,n,Math.max(5,n*.66|0))),c,x,y,z);
 q.scale.set(w,h,d);return q;
}
export function bar(p,a,b,r,c,n=10,top=1){
 const A=V(...a),B=V(...b),o=A.clone().lerp(B,.5);
 const obj=cyl(p,o.x,o.y,o.z,r,A.distanceTo(B),c,n,top);
 obj.quaternion.setFromUnitVectors(up,B.sub(A).normalize());return obj;
}
export function tube(p,points,r,c,steps=18){
 const line=new T.CatmullRomCurve3(points.map(v=>V(...v)),false);
 return put(p,new T.TubeGeometry(line,steps,r,7,false),c,0,0,0);
}
export function ring(p,x,y,z,r,t,c,start=0,span=tau){
 const tor=geo('t'+[r,t,span],()=>new T.TorusGeometry(r,t,8,Math.ceil(span*11),span));
 const o=put(p,tor,c,x,y,z);o.rotation.set(-pi/2,0,start);return o;
}
export function canvasTexture(w,h,draw){
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d');draw(ctx,w,h);
 const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4;
 return tex;
}
const lights=new Map();
export function aura(p,x,y,z,w,d,c='#000000',op=.65){
 const k=c+op;
 if(!lights.has(k)){
   const tex=canvasTexture(128,128,(q,w,h)=>{
     const t=q.createRadialGradient(64,64,0,64,64,64);
     t.addColorStop(0,'white');t.addColorStop(.48,'rgba(255,255,255,0.47)');t.addColorStop(1,'rgba(255,255,255,0)');
     q.fillStyle=t;q.fillRect(0,0,w,h);
   });
   const m=new T.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false,color:c,opacity:op,
     blending:c==='#000000'?T.NormalBlending:T.AdditiveBlending});
   m.userData.key='lamp'+k;lights.set(k,m);
 }
 const q=put(p,geo('pl',()=>new T.PlaneGeometry()),lights.get(k),x,y,z);
 q.rotation.x=-pi/2;q.scale.set(w,d,1);q.renderOrder=c==='#000000'?1:2;return q;
}
export function panel(p,x,y,z,w,h,tex,ry=0){
 let o=put(p,geo('pl',()=>new T.PlaneGeometry()),new T.MeshBasicMaterial({map:tex,side:T.DoubleSide,transparent:true,alphaTest:.01}),x,y,z);
 o.rotation.y=ry;o.scale.set(w,h,1);return o;
}
const labelMap=new Map();
export function mark(p,text,x,y,z,w,c='#cde7ff',ry=0){
 const key=text+c;
 if(!labelMap.has(key)){
  labelMap.set(key,canvasTexture(512,96,(u)=>{
   u.font='bold 58px monospace';u.textAlign='center';u.textBaseline='middle';u.fillStyle=c;
   u.fillText(text,256,48,506);
  }));
 }
 return panel(p,x,y,z,w,w*96/512,labelMap.get(key),ry);
}
export function point(p,x,y,z,c,power,dist){
 const l=new T.PointLight(c,power,dist,1.8);l.position.set(x,y,z);p.add(l);return l;
}
// Merge the immutable shell without flattening any moving parts.
export function batch(root){
 const collection=new Map();
 root.updateWorldMatrix(true,true);
 const inv=root.matrixWorld.clone().invert();
 root.traverse(o=>{
  if(!o.isMesh||o.isInstancedMesh||!o.material.userData.key)return;
  const key=o.geometry.uuid+o.material.userData.key;
  if(!collection.has(key))collection.set(key,[]);
  collection.get(key).push(o);
 });
 collection.forEach(q=>{
  if(q.length<2)return;
  const src=q[0],m=src.material.clone(),painted=!m.map;
  if(painted)m.color.set(0xffffff);
  const ins=new T.InstancedMesh(src.geometry,m,q.length);
  ins.castShadow=src.castShadow;ins.receiveShadow=src.receiveShadow;ins.renderOrder=src.renderOrder;
  q.forEach((o,i)=>{ins.setMatrixAt(i,new T.Matrix4().multiplyMatrices(inv,o.matrixWorld));
    if(painted)ins.setColorAt(i,o.material.color);o.removeFromParent()});
  ins.computeBoundingSphere();root.add(ins);
 });
}
export const dark='#192840',trim='#415779',chrome='~#acc9dc',white='#e6f1ff',rim='#7890ae',slate='#425776';
export const rooms={
 seed:{name:'Seed lab',short:'Planting',icon:'arm',color:'#41f0ba',light:'#0fffc2',x:6.35,z:4.94,pin:[7.39,3.13,4.01],door:[4.32,0,2.54],
        title:'Time a seed drop',text:'Choose when to open the gripper. Compare your landing with three trained models.'},
 vision:{name:'Vision bay',short:'Camera input',icon:'scan',color:'#57c5ff',light:'#13adff',x:-6.4,z:4.86,pin:[-6.66,2.92,4.6],door:[-4.74,0,2.75],
        title:'See through the camera',text:'Inspect the exact camera view and five possible release times. Change an input and watch the scores update.'},
 train:{name:'Training lab',short:'Representation collapse',icon:'net',color:'#ff69be',light:'#ff3591',x:-6.48,z:-4.68,pin:[-6.6,3.32,-4.43],door:[-4.72,0,-2.67],
        title:'Watch the model learn',text:'Replay training. See what happens when a model starts treating different scenes as if they were alike.'},
 grow:{name:'Grow room',short:'Trial results',icon:'leaf',color:'#ffbe55',light:'#ffa83e',x:6.39,z:-4.86,pin:[6.76,3.10,-4.9],door:[4.7,0,-2.70],
       title:'Compare the harvest',text:'Explore 316 simulated trials per run. See which choices landed a seed inside the target.'}
};

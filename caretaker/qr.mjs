import qr from 'qrcode-generator';
import {codeName,side} from './slots.mjs';
const base='https://pollen.design-bakery.com/forklift#box=';
export const parcelURL=o=>base+codeName(o)+'-'+Math.round(o.height*100);
export function parseParcel(url){
  if(!url.startsWith(base))return null;
  const match=/^([ABCD])(\d{2})-(\d{2,3})$/.exec(url.slice(base.length));
  if(!match)return null;
  const bay='ABCD'.indexOf(match[1]),id=+match[2]-1,height=+match[3]/100;
  if(id<0||id>99||height<.45||height>1.1)return null;
  return {bay,id,height,kind:id<24?'supply':'return'};
}
const cache=new Map();
export function label(o){
  const url=parcelURL(o);
  if(!cache.has(url)){
    const code=qr(0,'M');code.addData(url);code.make();
    if(cache.size>96)cache.delete(cache.keys().next().value);
    cache.set(url,code);
  }
  return cache.get(url);
}
// Rectified black and white image of the same printed symbol used by the mesh.
export function qrImage(o,scale=4){
  const m=label(o),n=m.getModuleCount(),width=(n+8)*scale;
  const pixels=new Uint8ClampedArray(width*width*4).fill(255);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(m.isDark(y,x)){
    for(let v=0;v<scale;v++)for(let u=0;u<scale;u++){
      const j=4*(((y+4)*scale+v)*width+(x+4)*scale+u);
      pixels[j]=pixels[j+1]=pixels[j+2]=0;
    }
  }
  return {pixels,width};
}
// Outward normal of the printed front face after a tumble (Three YXZ).
export function printFace(o){
  const a=o.rollX||0,k=Math.cos(a),nx=k*Math.sin(o.yaw),nz=k*Math.cos(o.yaw),ny=-Math.sin(a);
  return {x:o.x+nx*side/2,z:o.z+nz*side/2,y:.1+side/2+ny*side/2,nx,ny,nz};
}
export function readable(t,f){
  const x=t.x-f.x,z=t.z-f.z,y=t.y-f.y,d=Math.hypot(x,y,z);
  return d<=6.5&&d>.25&&(x*f.nx+z*f.nz+y*f.ny)>d*Math.cos(55*Math.PI/180);
}

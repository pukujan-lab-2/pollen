// A simulated infrared fork camera sees two retroreflectors 64 cm apart.
// Only this raster crosses into the marker detector. No depth or pose channel.
export const W=144,H=96,f=84,base=100,span=64,dt=.15;
export function expose([x,y,z]){
  const frame=new Uint8Array(W*H);
  for(const edge of [-span/2,span/2]){
    const u=W/2+f*(edge-x)/(base+y),v=H/2+f*z/(base+y);
    for(let i=Math.floor(u);i<=Math.ceil(u);i++)for(let j=Math.floor(v);j<=Math.ceil(v);j++){
      if(i>=0&&i<W&&j>=0&&j<H)frame[j*W+i]=Math.round(255*(1-Math.abs(i-u))*(1-Math.abs(j-v)));
    }
  }
  return frame;
}
export function markers(frame){
  let l=0,r=0,lu=0,ru=0,v=0;
  for(let i=0;i<frame.length;i++){
    const a=frame[i];if(!a)continue;
    const u=i%W;
    if(u<W/2){l+=a;lu+=a*u}else{r+=a;ru+=a*u}
    v+=Math.floor(i/W)*a;
  }
  if(!l||!r)throw Error('Fork camera lost a reflector');
  return [((lu/l+ru/r)*.5-W/2)/6,(v/(l+r)-H/2)/9,(ru/r-lu/l-48)/6];
}
export function observe({start:[x,y,z],speed}){
  return [expose([x,y+speed*dt,z]),expose([x,y,z])];
}

// Relative to the pallet mouth, in cm. X right, Y remaining gap, Z high.
// Acceleration-limited side shift, rolling resistance, brake and hydraulic lift.
// The controller has half a second to center and stop. No model code here.
export const duration=.5,steps=30;
export function advance({start,speed,load},[side,drive,lift],fraction=1){
  let [x,y,z]=start,v=speed,s=0,w=0;
  for(let i=0;i<steps*fraction;i++){
    const dt=duration/steps*Math.min(1,steps*fraction-i);
    s+=dt*(145*side-2.65*s);
    v=Math.max(0,v+dt*((drive<0?142:104)*drive*load-.4*v));
    w+=dt*((lift>0?193:209)*lift*load-2.45*w);
    x+=s*dt;y-=v*dt;z+=w*dt;
  }
  return [x,y,z];
}
export function verdict([x,y,z]){
  if(y>4)return 'short';
  return y< -5||Math.abs(x)>4||Math.abs(z)>4?'impact':'aligned';
}
export function random(seed){
  let x=seed>>>0;
  return ()=>{x=(1664525*x+1013904223)>>>0;return x/4294967296};
}
export function layoutFor(epoch){
  const roll=random(Math.imul(epoch,166991)+419);
  return {epoch,width:92+Math.floor(roll()*18),height:Array.from({length:4},()=>33+Math.floor(roll()*41))};
}
export function approach(layout,bay,attempt=0){
  const n='ABCD'.indexOf(bay);
  const roll=random(Math.imul(layout.epoch,91121)+Math.imul(n,38113)+attempt*65387+173);
  const speed=40+roll()*28, y=.45*speed+(roll()-.5)*18;
  const start=[roll()*18-9,y,(53-layout.height[n])*.62];
  // A retry backs out, re-centers using the mast and approaches more slowly.
  return {start:attempt?[start[0]*.35,19+roll()*3,start[2]*.35]:start,
    speed:attempt?45:speed,load:.82+roll()*.36};
}

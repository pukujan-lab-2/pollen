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
// Real time is shared by all viewers. Layout changes wait for a parked truck.
export const layoutPeriod=5*60*1000;
export function shiftFor(epoch){
  const roll=random(Math.imul(epoch,8137)+114);
  const four=f=>Array.from({length:4},(_,i)=>f(i));
  // Keep each approach within the sensor and actuator ranges of the training set.
  const width=(epoch%2?104:94)+Math.floor(roll()*5);
  const height=four(i=>((epoch+i)%2?56:39)+Math.floor(roll()*12));
  // Re-slot the four racks. Keep end bays facing into the building.
  const slots=four(i=>(i+epoch)%4);
  const angle=slots.map((j,i)=>(j===0?1:j===3?-1:((epoch+i)%2?1:-1))*(14+Math.floor(roll()*15)));
  const rackX=slots.map(j=>[-6,-2,2,6][j]*width/100);
  const debris=Array.from({length:3},(_,i)=>({
    x:(i-1)*4+(roll()-.5)*2.1,z:-19.18+(roll()-.5)*3.37,
    yaw:(roll()-.5)*2.75,side:i!==1
  }));
  const grip=.79+roll()*.39;
  // The fixed delivery trials need a turning area for every rack. Spread
  // one carton towards the front edges on wide layouts. Visitors can also
  // obstruct the turns, in which case waiting may be the only valid plan.
  if(width>100){
    const i=roll()<.5?0:2;
    debris[i].x=(i-1)*(5.75+roll()*1.45);
    debris[i].z=-21.25+roll()*8.5;
  }
  const speed=four(i=>((epoch+i)%2?54:40)+Math.floor(roll()*14));
  return {epoch,width,height,angle,speed,rackX,debris,grip};
}
export function approach(layout,bay,attempt=0){
  const n='ABCD'.indexOf(bay);
  const roll=random(Math.imul(layout.epoch,91121)+Math.imul(n,38113)+attempt*65387+173);
  const initialSpeed=40+roll()*28,speed=layout.speed?.[n]??initialSpeed;
  const y=.45*speed+(roll()-.5)*18;
  // On the adjustable racks both trucks enter with the forks 53 cm above the floor.
  const start=[roll()*18-9,y,(53-layout.height[n])*(layout.speed?1:.62)];
  // A retry backs out, re-centers using the mast and approaches more slowly.
  return {start:attempt?[start[0]*.35,19+roll()*3,start[2]*.35]:start,
    speed:attempt?45:speed,load:.82+roll()*.36};
}

// A short drive across the apron before turning into a lane. Coasting
// distance follows constant-deceleration braking. Real grip is unobserved.
export function coast({brakeAt,speed,brake},grip){
  return brakeAt+Math.sign(brakeAt)*speed**2/(2*brake*grip);
}
export function scan(box){
  // Range scanner rounds to 1 cm. The vehicle starts from rest on the apron.
  return [Math.round(box.x*100)/700,(Math.round(box.z*100)/100+19.2)/5.3,box.yaw/1.4];
}
export function motorInput({brakeAt,speed,brake}){
  return [brakeAt/7,(speed-1.45)/.75,(brake-3.2)/1.6];
}

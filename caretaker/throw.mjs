// Estimate horizontal velocity in floor coordinates. A fingertip can pause
// briefly before lifting. Holding longer deliberately cancels the throw.
export function flick(start,time){
  let trace=[{x:start.x,z:start.z,time}];
  return {
    move(p,t){
      if(t<trace.at(-1).time)return;
      const prev=trace.at(-1);
      if(Math.hypot(p.x-prev.x,p.z-prev.z)<.018)return;
      if(t-prev.time>220)trace=[{...prev,time:t-95}];
      trace.push({x:p.x,z:p.z,time:t});
      while(trace.length>2&&trace[1].time<t-115)trace.shift();
    },
    velocity(t){
      const a=trace[0],b=trace.at(-1),dx=b.x-a.x,dz=b.z-a.z;
      const d=Math.hypot(dx,dz),age=t-b.time;
      if(d<.045||age>=410)return {x:0,z:0};
      const rate=d*1000/Math.max(55,b.time-a.time);
      const speed=6.6*Math.tanh(rate/6.6)*Math.min(1,(410-age)/260);
      return {x:dx*speed/d,z:dz*speed/d};
    }
  };
}

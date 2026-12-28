import {blocks,equal,stepDuration} from './grid.mjs';

// Hold a short buffer for immediate events. Between heartbeats play the
// server-issued route locally, never predicting past the last waypoint.
export function motionBuffer(){
  const frames=[];
  return {
    push(s){
      const prev=frames.at(-1);
      if(s.move?.turns){
        const path=s.move.turns===prev?.move?.turns?prev.move.path:blocks(...s.move.turns);
        s={...s,move:{...s.move,path}};
      }
      if(prev&&(s.received-prev.received>1800||s.now<prev.now||s.frame<prev.frame))frames.length=0;
      frames.push(s);
      if(frames.length>12)frames.shift();
    },
    sample(t){
      const at=t-125;
      while(frames.length>1&&frames[1].received<=at)frames.shift();
      const [a,b]=frames;
      if(!a)return;
      const f=b?Math.max(0,(at-a.received)/(b.received-a.received||1)):0;
      const dt=b?(b.now-a.now)*f:a.paused?0:Math.min(1.25,Math.max(0,(at-a.received)/1000))*a.speed;
      const now=a.now+(a.job&&a.job.type!=='scene'?0:dt);
      // The first moving sample may already be partway down the first tile.
      if(!a.move&&b?.move&&equal(a.pos,b.move.path[0])){
        let elapsed=b.move.spent-(b.now-a.now-dt);
        for(let i=0;i<b.move.index;i++)elapsed+=stepDuration(b.move.path[i],b.move.path[i+1]);
        if(elapsed>0)return pose(a,b.move,0,elapsed,now);
      }
      if(!a.move)return {state:a,now,x:a.pos[0],z:a.pos[1]};
      const m=a.move;
      // A tiny residual wait after a pickup must never stall interpolation.
      return pose(a,m,m.index,m.spent+dt,now);
    }
  };
}
function pose(state,move,i,time,now){
  const path=move.path;
  while(i<path.length-1){
    const [x,z]=path[i],[nx,nz]=path[i+1],step=stepDuration(path[i],path[i+1]);
    if(time<step){
      const f=time/step;
      return {state,now,x:x+(nx-x)*f,z:z+(nz-z)*f,heading:Math.atan2(nx-x,nz-z),path,i};
    }
    time-=step;i++;
  }
  const [x,z]=path[i];
  return {state,now,x,z};
}

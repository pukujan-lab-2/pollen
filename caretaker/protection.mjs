import {distance,clamp,radius} from './arena.mjs';

// The planner uses the most recent ball and helmet readings, even at rest.
// It cannot see a worker's chosen target or a future impulse.
export function threatToLoad(ball,flight,people,load,project){
  if(!ball||!load)return null;
  const range=distance(ball,load);
  if(range<5.5&&ball.y<1.6&&people.some(({point,path})=>
    distance(point,ball)<1.75||path.some(p=>p.lead<=.8&&distance(p,ball)<1.35)))return 'Kick risk';
  if(range<2.35&&ball.y<load.y+2)return 'Ball nearby';
  for(const b of flight){
    if(b.lead>1.2)break;
    if(b.y+radius<load.y-.12||b.y-radius>load.y+(load.height??.7)+.12)continue;
    if(distance(load,b)<1.18||distance(project(b.lead)??load,b)<1.18)return 'Incoming ball';
  }
  return null;
}

export const looseLimit=3.65,closeSeconds=.32;
// First the pads rise beside the carton. Only the squeeze supplies extra
// holding force. The threshold is a simplified game mechanic, in m/s.
export const retention=brace=>looseLimit+3.15*clamp((brace-.65)/.35,0,1);
export function moveClamps(s,loaded,threat,dt){
  if(!loaded||s.recovery){
    s.brace=s.holdTime=0;s.threat=null;return;
  }
  if(threat){s.holdTime=.8;s.threat=threat}
  else s.holdTime=Math.max(0,(s.holdTime||0)-dt);
  s.brace=clamp((s.brace||0)+(s.holdTime?dt/closeSeconds:-dt/.22),0,1);
  if(!s.brace)s.threat=null;
}

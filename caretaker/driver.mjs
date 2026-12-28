// The controller receives instrument readings, including the fork switch,
// with no access to layout, friction, inspector plans or future contacts.
import {clamp,tile,distance} from './arena.mjs';
import {forecast} from './flight.mjs';
import {predictWalk} from './walker-model.mjs';
import {dispatchCargo} from './cargo.mjs';
import {odometer} from './instruments.mjs';

const error=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
function updateMap(view,memory){
  const {walls,points}=view,boxes=[];
  if(walls.length){
    memory.edge=Math.max(memory.edge,...walls.map(w=>Math.abs(w.x)));
    memory.low=Math.min(memory.low,...walls.map(w=>w.z));
    memory.high=Math.max(memory.high,...walls.map(w=>w.z));
  }
  const {edge,low,high}=memory,fixed=[tile(-edge-.2,-20,.4,20),tile(edge+.2,-20,.4,20),
    tile(0,low-.2,20,.4),tile(0,high+.2,20,.4)];
  for(let i=4;i<9;i++){
    const key='station'+i,p=points[key],q=points[key+'R'];
    if(p&&(q||i===4)){
      memory.stations[i]={...p,i,yaw:q?Math.atan2(p.z-q.z,q.x-p.x):0,deck:q?p.y-2.84:.62};
    }
    const r=memory.stations[i];
    if(r)fixed.push(tile(r.x,r.z,i===4?1.54:2.8,1.6,r.yaw,r.y));
  }
  for(let i=0;i<7;i++){
    const tag='crate'+i,c=points[tag],e=points[tag+'R'],old=memory.boxes[i];
    if(c){
      const yaw=e?Math.atan2(c.z-e.z,e.x-c.x):old?.yaw??0;
      const moving=old&&old.age===0&&distance(c,old)>.012&&distance(c,old)<.54;
      memory.boxes[i]={...c,i,age:0,yaw,vx:moving?(c.x-old.x)*10:0,vz:moving?(c.z-old.z)*10:0};
    }else if(old){old.age++;old.vx=old.vz=0}
    const o=memory.boxes[i];if(o&&o.age<30)boxes.push(o);
  }
  return {fixed,boxes,edge,high,low,belt:memory.stations[4],racks:memory.stations.slice(5).filter(Boolean)};
}
// Search a small visibility graph of offset points around the sensed crates.
// Each edge must leave space for the truck. Use an alternative lane when a
// stationary ball blocks a turn, and yield for moving obstacles.
function plan(p,goal,map,still){
  const hazards=map.boxes.map(o=>({...o,r:1.78}));
  if(still&&distance(still,goal)>1.15)hazards.push({...still,r:1.23});
  if(map.belt)hazards.push({...map.belt,r:2.15});
  const points=[p,goal];
  const gap=(a,b,o)=>{
    const dx=b.x-a.x,dz=b.z-a.z,u=clamp(((o.x-a.x)*dx+(o.z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
    return Math.hypot(a.x+u*dx-o.x,a.z+u*dz-o.z);
  };
  function free(a,b){
    return hazards.every(o=>gap(a,b,o)>=Math.min(o.r,distance(a,o)-.001));
  }
  if(free(p,goal))return [goal];
  for(const o of hazards)for(let k=0;k<10;k++){
    const a=k*Math.PI/5;
    const q={x:o.x+(o.r+.24)*Math.sin(a),z:o.z+(o.r+.24)*Math.cos(a)};
    if(distance(q,p)<.19||Math.abs(q.x)>map.edge-1.66||q.z< -23.78||q.z> -14.55||hazards.some(v=>distance(v,q)<v.r))continue;
    points.push(q);
  }
  const costs=points.map(()=>Infinity),back=[],seen=new Set();costs[0]=0;
  for(;;){
    let i;
    for(let j=0;j<points.length;j++)if(!seen.has(j)&&costs[j]<(costs[i]??Infinity))i=j;
    if(i==null)return [];
    if(i===1)break;
    seen.add(i);
    for(let j=1;j<points.length;j++)if(!seen.has(j)){
      const cost=costs[i]+distance(points[i],points[j])+.02;
      if(cost<costs[j]&&free(points[i],points[j])){costs[j]=cost;back[j]=i}
    }
  }
  const route=[];for(let i=1;i;i=back[i])route.unshift(points[i]);return route;
}
export function driver(){
  const read=odometer(),memory={edge:5,low:-22,high:-16,boxes:[],stations:[]};
  let history=[],helmets=[],tick=0,blind=0,loss=0,stops=0,lastReason='',checks=0;
  const scores=[],queue=[],job=dispatchCargo(plan);
  let anchor,stuck=0,retreat=0,lastCommand=false;
  return packet=>{
    if(packet.forks.load==='return'&&memory.lastLoad!=='return')memory.boxes=[];
    memory.lastLoad=packet.forks.load;
    const view=read(packet),{points,ego}=view,map=updateMap(view,memory),b=points.ball,w=points.helmet;
    tick++;blind=w?0:blind+1;loss=b?0:loss+1;
    if(b&&history.length&&error(b,history.at(-1))>1.42){history=[];queue.length=0}
    history=b?[...history.slice(-2),b]:[];
    helmets=w?[...helmets.slice(-4),w]:[];
    const human=helmets.length===5?predictWalk(helmets[0],helmets[2],w):[];
    const measured=history.length===3;
    const path=measured?forecast(history,map):[],base=measured?forecast(history,map,true):[];
    const speed=measured?error(history[2],history[1])*10:0;
    const settled=measured&&speed<.13&&b.y<.36;
    // Score forecasts only when the corresponding later observation arrives.
    // Preserve errors across physical impacts. A new drop starts a new series.
    if(!b)queue.length=0;
    if(measured&&!settled){
      queue.push({tick,learned:path[9],base:base[9]});
      checks+=path.length;
    }
    while(queue.length&&tick-queue[0].tick>=10){
      const q=queue.shift();
      if(b&&tick===q.tick+10){
        scores.push({je:error(q.learned,b),baseline:error(q.base,b)});
        if(scores.length>60)scores.shift();
      }
    }
    // If the wheels and heading have stopped responding, make room for a
    // wider turn and search again. A deliberate stop never triggers this.
    if(!anchor||!lastCommand||distance(anchor,ego)>.09||Math.abs(anchor.yaw-ego.yaw)>.1){
      anchor=ego;stuck=0;
    }else if(++stuck>=8){retreat=12;stuck=0}
    const task=job(view,packet.forks,map,settled?b:null,retreat);
    const {route,turn,leg}=task,rev=task.reverse?-1:1;
    const heading=ego.yaw+turn;
    let drive=task.speed,reason=task.reason,conflict=null;
    const ahead=t=>({x:ego.x+Math.sin(heading)*rev*drive*t,z:ego.z+Math.cos(heading)*rev*drive*t});
    const overlap=(p,t,margin)=>distance(ahead(t),p)<margin;
    // A crossing ahead matters, a person walking away behind the truck does not.
    const along=p=>rev*((p.x-ego.x)*Math.sin(heading)+(p.z-ego.z)*Math.cos(heading));
    if(drive&&w&&(along(w)>0&&distance(ego,w)<(rev>0?2.23:1.66)||
        human.some(q=>along(q)>0&&overlap(q,q.lead,rev>0?1.93:1.55)))){
      drive=0;reason='Yielding to inspector';
    }else if(drive&&b&&!settled){
      conflict=path.find(o=>o.y<2.3&&along(o)>-.25&&overlap(o,o.lead,1.57));
      if(along(b)>0&&distance(b,ego)<1.66&&b.y<2.3||conflict){
        drive=conflict?.lead>1.3?Math.min(drive,.78):0;
        reason=drive?'Slowing for ball':'Braking for ball';
      }
    }
    if(!w)drive=Math.min(.81,drive);
    if(!b)drive=Math.min(1.44,drive);
    // A close return from the selected dock or target carton is expected
    // during insertion. The independent worker and obstacle guards stay on.
    if(drive&&packet.beams.some(([k,d,,surface])=>{
      if(task.insert&&surface===task.contact)return false;
      const front=Math.cos(k*Math.PI/36)*d*rev;
      const width=surface==='worker'?.82:front<.95?.67:packet.forks.load?.50:.32;
      return front>0&&Math.abs(Math.sin(k*Math.PI/36)*d)<width&&front<(rev<0?1.04:1.76)+Math.abs(ego.speed)*.15;
    })){drive=0;reason='LiDAR stop'}
    lastCommand=!retreat&&['travel','insert'].includes(task.mode)&&
      (drive>.35||Math.abs(turn)>.045||reason==='LiDAR stop');
    if(retreat)retreat--;
    if(!drive&&reason!==lastReason&&reason!=='Turning')stops++;
    lastReason=reason;
    return {task,drive:drive*rev,turn,reason,path,base,history,route,view,checks,
      map,stops,scores,human,conflict,settled,speed,leg,loss,blind};
  };
}

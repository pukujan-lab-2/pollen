// The controller is a pure consumer of a sensor stream. It has a dock-relative
// shuttle task, with no access to layout, friction, inspector plans or contacts.
import {clamp,tile,distance} from './arena.mjs';
import {forecast} from './flight.mjs';
import {predictWalk} from './walker-model.mjs';
import {odometer} from './instruments.mjs';

const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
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
    const r=points['station'+i]??memory.stations[i];
    if(!r)continue;
    memory.stations[i]=r;
    fixed.push(tile(r.x,r.z,i===4?1.54:2.8,1.6,0,r.y));
  }
  for(let i=0;i<7;i++){
    const tag='crate'+i,c=points[tag],e=points[tag+'R'],old=memory.boxes[i];
    if(c){
      const yaw=e?Math.atan2(c.z-e.z,e.x-c.x):old?.yaw??0;
      const moving=old&&old.age===0&&distance(c,old)>.012&&distance(c,old)<.54;
      memory.boxes[i]={...c,age:0,yaw,vx:moving?(c.x-old.x)*10:0,vz:moving?(c.z-old.z)*10:0};
    }else if(old){old.age++;old.vx=old.vz=0}
    const o=memory.boxes[i];if(o&&o.age<30)boxes.push(o);
  }
  return {fixed,boxes,edge,high,low,belt:memory.stations[4]};
}
// Search a small visibility graph of offset points around the sensed crates.
// Each edge must leave space for the truck. Use an alternative lane when a
// stationary ball blocks a turn, and yield for moving obstacles.
function plan(p,goal,map,still){
  const hazards=map.boxes.map(o=>({...o,r:1.78}));
  if(still)hazards.push({...still,r:1.39});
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
    if(Math.abs(q.x)>map.edge-1.9||q.z< -23.65||q.z> -14.45||hazards.some(v=>distance(v,q)<v.r))continue;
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
  let history=[],helmets=[],tick=0,leg=0,blind=0,loss=0,stops=0,lastReason='',target,route=[],checks=0;
  const scores=[],queue=[];
  return packet=>{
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
    const goal=()=>({x:[0,0,3.2,-2.7,-3.4,0][leg%6],z:leg%2?-14.8:-23.15});
    if(!target||distance(ego,target)<.46){
      if(target)leg++;
      target=goal();route=[];
    }
    if(!route.length||tick%4===1||distance(route[0],ego)<.36){
      route=plan(ego,target,map,settled?b:null);
      if(!route.length){
        for(const x of [0,-3,3,-4.6,4.6]){
          const alt={x,z:target.z},candidate=plan(ego,alt,map,settled?b:null);
          if(candidate.length){target=alt;route=candidate;break}
        }
      }
    }
    const next=route[0]??target,rev=leg%2?-1:1;
    const aim=Math.atan2((next.x-ego.x)*rev,(next.z-ego.z)*rev);
    const turn=clamp(wrap(aim-ego.yaw),-.18,.18);
    const heading=ego.yaw+turn,delta=Math.abs(wrap(aim-heading));
    let drive=delta>.48?0:Math.min(1.54,Math.sqrt(3*distance(ego,target)));
    let reason=drive?'Driving':'Turning';
    const ahead=t=>({x:ego.x+Math.sin(heading)*rev*drive*t,z:ego.z+Math.cos(heading)*rev*drive*t});
    const overlap=(p,t,margin)=>distance(ahead(t),p)<margin;
    let conflict=null;
    if(!route.length){reason='Aisle blocked';drive=0}
    else if(w&&(distance(ego,w)<2.18||human.some(q=>overlap(q,q.lead,2.13)))){
      drive=0;reason='Yielding to inspector';
    }else if(!w&&blind<7){drive=0;reason='Inspector hidden'}
    else if(!b&&loss<=6){drive=0;reason='Ball hidden'}
    else if(b&&!settled){
      conflict=path.find(o=>o.y<2.3&&overlap(o,o.lead,1.94));
      if(distance(b,ego)<2.1||conflict){
        drive=conflict?.lead>1.5?.48:0;
        reason=drive?'Slowing for ball':'Braking for ball';
      }
    }
    if(!w||!b)drive=Math.min(.52,drive);
    // Short-range safety gate uses the actual scanner packet, independent
    // of the learned forecast. Ignore returns behind a reversing vehicle.
    if(drive&&packet.beams.some(([k,d])=>Math.cos(k*Math.PI/36)*rev>0&&Math.abs(Math.sin(k*Math.PI/36)*d)<.82&&Math.abs(Math.cos(k*Math.PI/36)*d)<(rev<0?1.19:1.87)+Math.abs(ego.speed)*.24)){
      drive=0;reason='LiDAR stop';
    }
    if(!drive&&reason!==lastReason&&reason!=='Turning')stops++;
    lastReason=reason;
    return {drive:drive*rev,turn:route.length?turn:0,reason,path,base,history,route,view,checks,
      map,stops,scores,human,conflict,settled,speed,leg,loss,blind};
  };
}

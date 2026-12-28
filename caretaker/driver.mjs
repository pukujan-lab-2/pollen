// The controller receives instrument readings, including the fork switch,
// with no access to layout, friction, inspector plans or future contacts.
import {clamp,tile,distance,walls as wallTiles,rack} from './arena.mjs';
import {forecast} from './flight.mjs';
import {predictWalk} from './walker-model.mjs';
import {dispatchCargo,reach} from './cargo.mjs';
import {slotAt} from './slots.mjs';
import {odometer} from './instruments.mjs';
import {threatToLoad} from './protection.mjs';

const error=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
function updateMap(view,memory){
  const {walls,points}=view,boxes=[];
  if(walls.length){
    memory.edge=Math.max(memory.edge,...walls.map(w=>Math.abs(w.x)));
    memory.low=Math.min(memory.low,...walls.map(w=>w.z));
    memory.high=Math.max(memory.high,...walls.map(w=>w.z));
  }
  const {edge,low,high}=memory,fixed=wallTiles(edge,low,high);
  for(let i=4;i<9;i++){
    const key='station'+i,p=points[key],q=points[key+'R'];
    if(p&&(q||i===4)){
      memory.stations[i]={...p,i,yaw:q?Math.atan2(p.z-q.z,q.x-p.x):0,deck:q?p.y-2.84:.62};
    }
    const r=memory.stations[i];
    if(i>4&&r)for(let k=0;k<6;k++){
      const j=(i-5)*6+k,s=points['slot'+j],prior=memory.slots[j];
      if(s)memory.slots[j]={...slotAt(r,k),i:5+j,bay:i-5,full:s.full,space:s.space,
        height:s.height,scan:s.scan??(s.full===prior?.full?prior?.scan:null),age:0};
      else if(prior)prior.age++;
    }
    if(r)fixed.push(i===4?tile(r.x,r.z,1.52,1.57,r.yaw,r.y):rack(r.x,r.z,r.yaw,r.deck));
  }
  for(let i=0;i<7;i++){
    const tag='crate'+i,c=points[tag],e=points[tag+'R'],old=memory.boxes[i];
    if(c){
      const yaw=e?Math.atan2(c.z-e.z,e.x-c.x):old?.yaw??0;
      const tracked=old?.age===0&&c.track===old.track&&distance(c,old)<.54;
      const moving=tracked&&distance(c,old)>.012;
      const scan=c.scan??memory.codes.get(c.track);
      if(c.scan&&c.track!=null)memory.codes.set(c.track,c.scan);
      memory.boxes[i]={...c,scan,i,age:0,tracked,yaw,vx:moving?(c.x-old.x)*10:0,vz:moving?(c.z-old.z)*10:0};
    }else if(old){old.age++;old.vx=old.vz=0}
    const o=memory.boxes[i];if(o&&o.age<30)boxes.push(o);
  }
  return {fixed,boxes,edge,high,low,belt:memory.stations[4],racks:memory.stations.slice(5).filter(Boolean),slots:memory.slots.filter(Boolean)};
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
// Compare a helmet forecast only to a later sighting of the same helmet.
// Any break in visibility drops the pending checks for that person.
function watchHelmet(track,point){
  const {history,pending,scores}=track;
  history.push(point);
  if(history.length>5)history.shift();
  if(history.length<5)return {point,path:[],scores};
  const path=predictWalk(history[0],history[2],point);
  // Straight-line baseline uses the same 0.4 s observation window.
  const straight={x:point.x+2.5*(point.x-history[0].x),z:point.z+2.5*(point.z-history[0].z)};
  pending.push({predicted:path[3],straight});
  if(pending.length>10){
    const before=pending.shift();
    scores.push({je:distance(before.predicted,point),baseline:distance(before.straight,point),
      predicted:before.predicted,observed:point});
    if(scores.length>60)scores.shift();
  }
  return {point,path,scores};
}
export function driver(){
  const read=odometer(),memory={edge:5,low:-22,high:-16,boxes:[],stations:[],slots:[],codes:new Map()};
  let history=[],helmets=new Map(),tick=0,blind=0,loss=0,stops=0,lastReason='',checks=0;
  const scores=[],queue=[],job=dispatchCargo(plan);
  let anchor,previousLeg=0,stuck=0,retreat=0,lastCommand=false;
  return packet=>{
    if(packet.forks.load==='return'&&memory.lastLoad!=='return')memory.boxes=[];
    memory.lastLoad=packet.forks.load;
    const view=read(packet),{points,ego}=view,map=updateMap(view,memory),b=points.ball,w=points.helmet;
    tick++;blind=w?0:blind+1;loss=b?0:loss+1;
    if(b&&history.length&&error(b,history.at(-1))>1.42){history=[];queue.length=0}
    history=b?[...history.slice(-2),b]:[];
    const tracks={};
    for(let i=0;i<5;i++){
      const point=points['helmet'+(i||'')];
      if(!point){helmets.delete(i);continue}
      if(!helmets.has(i))helmets.set(i,{history:[],pending:[],scores:[]});
      tracks[i]=watchHelmet(helmets.get(i),point);
    }
    const human=tracks[0]?.path??[];
    const measured=history.length===3;
    const path=measured?forecast(history,map):[];
    const base=forecast(history,map,true,boxes=>{
      for(const [i,box] of boxes.entries()){
        const now=map.boxes[i];
        if(now.tracked&&!now.age)now.shift=distance(now,box);
      }
    });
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
    // Keep measuring motion while the mast completes a recovery cycle.
    // A stopped truck is expected here, so leave the current job intact.
    const task=packet.forks.recovering?
      {mode:'recover',leg:previousLeg,reason:'Recovering load',phase:'carry',turn:0,speed:0,route:[],height:packet.forks.height}:
      job(view,packet.forks,map,settled?b:null,retreat);
    const {route,turn,leg}=task,rev=task.reverse?-1:1;
    previousLeg=leg;
    const heading=ego.yaw+turn;
    let drive=task.speed,reason=task.reason,conflict=null;
    const ahead=t=>({x:ego.x+Math.sin(heading)*rev*drive*t,z:ego.z+Math.cos(heading)*rev*drive*t});
    // Grip is independent of braking. A truck already yielding to a person
    // can still secure the load, including when the ball is stationary.
    const load=packet.forks.load&&!packet.forks.recovering?{
      x:ego.x+reach*Math.sin(ego.yaw),z:ego.z+reach*Math.cos(ego.yaw),
      y:packet.forks.height,height:packet.forks.parcel?.height}:null;
    const threat=threatToLoad(b,path,Object.values(tracks),load,t=>{
      const p=ahead(t);
      return {x:p.x+reach*Math.sin(heading),z:p.z+reach*Math.cos(heading)};
    });
    const overlap=(p,t,margin)=>distance(ahead(t),p)<margin;
    // A crossing ahead matters, a person walking away behind the truck does not.
    const along=p=>rev*((p.x-ego.x)*Math.sin(heading)+(p.z-ego.z)*Math.cos(heading));
    if(drive&&Object.values(tracks).some(({point,path})=>
        along(point)>0&&distance(ego,point)<(rev>0?2.23:1.66)||
        path.some(q=>along(q)>0&&overlap(q,q.lead,rev>0?1.93:1.55)))){

      drive=0;reason='Yielding to inspector';
    }else if(drive&&b&&!settled){
      // A high kick can cross the carried load well ahead of the chassis.
      // Compare continuing with braking at the observed fork height.
      const cargoRisk=packet.forks.load&&path.find(o=>{
        if(o.y+.31<packet.forks.height||o.y>packet.forks.height+.31+(packet.forks.parcel?.height??.70))return false;
        const p=ahead(o.lead),dx=o.x-reach*Math.sin(heading),dz=o.z-reach*Math.cos(heading);
        return Math.hypot(dx-p.x,dz-p.z)<.99&&Math.hypot(dx-ego.x,dz-ego.z)>1;
      });
      conflict=cargoRisk||path.find(o=>o.y<2.3&&along(o)>-.25&&overlap(o,o.lead,1.57));
      if(along(b)>0&&distance(b,ego)<1.66&&b.y<2.3||conflict){
        drive=conflict?.lead>1.3?Math.min(drive,.78):0;
        reason=cargoRisk?'Protecting the load':drive?'Slowing for ball':'Braking for ball';
      }
    }
    if(!Object.keys(tracks).length)drive=Math.min(.81,drive);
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
    return {task,forks:packet.forks,drive:drive*rev,turn,reason,path,base,history,route,view,checks,
      map,stops,scores,human,tracks,conflict,threat,settled,speed,leg,loss,blind};
  };
}

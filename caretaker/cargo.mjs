// One delivery uses a shelf slot, one recovery fills the vacancy. All targets
// below come from measured markers. The fork switch confirms each transfer.
import {distance,clamp} from './arena.mjs';
export const reach=1.45;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const bearing=(p,q)=>Math.atan2(q.x-p.x,q.z-p.z);
const offset=(p,yaw,d)=>({x:p.x-d*Math.sin(yaw),z:p.z-d*Math.cos(yaw)});
const bay=i=>'ABCD'[i-5];
const fromFloor=(r,yaw)=>({kind:'retrieve',i:r.i,yaw,point:r,origin:r,height:.102});
const fromRack=(r,kind)=>({kind,i:r.i,yaw:r.yaw+Math.PI,point:r,height:r.deck});
const toBelt=r=>({kind:'belt',i:4,yaw:0,point:r,height:.62});
const picking=t=>t.kind==='supply'||t.kind==='retrieve';
const approach=t=>offset(t.point,t.yaw,t.kind==='retrieve'?2.79:3.18);
const text=(t,mode)=>{
  if(mode==='transfer')return picking(t)?'Lifting carton':'Lowering carton';
  if(mode==='reverse')return t.kind==='belt'?'Sending to belt':t.kind==='store'?'Box shelved':'Backing out';
  if(mode==='insert')return 'Aligning forks';
  return {supply:'Pickup at '+bay(t.i),belt:'Taking load to belt',retrieve:'Collecting box '+(t.i+1),store:'Restocking '+bay(t.i)}[t.kind];
};
function score(p,route){
  let sum=0;
  for(const q of route){sum+=distance(p,q);p=q}
  return sum;
}
function choices(load,map,vacant,last){
  if(load==='supply')return map.belt?[toBelt(map.belt)]:[];
  if(load==='return')return map.racks.filter(r=>vacant.has(r.i)).map(r=>fromRack(r,'store'));
  if(vacant.size){
    const list=[];
    for(const b of map.boxes){
      if(b.age||Math.hypot(b.vx,b.vz)>.42)continue;
      for(let k=0;k<4;k++)list.push(fromFloor(b,b.yaw+k*Math.PI/2));
    }
    if(list.length)return list;
  }
  return map.racks.filter(r=>!vacant.has(r.i)).map(r=>({...fromRack(r,'supply'),penalty:r.i===last?4:0}));
}
export function dispatchCargo(plan){
  const vacant=new Set(),restored=new Set();
  let avoid,avoidUntil=0,t=null,mode='travel',ticks=0,age=0,leg=0,route=[],last;
  function go(next){mode=next;age=0;route=[]}
  return (view,forks,map,still,retreat)=>{
    const p=view.ego,h=forks.height,loaded=!!forks.load;
    ticks++;age++;
    const out={speed:0,turn:0,leg,route:[],height:loaded?.81:.29,phase:loaded?'carry':'drive',reason:'Aisle blocked'};
    if(retreat){
      if(retreat===12){
        avoid=offset(p,p.yaw,-1.8);avoidUntil=ticks+52;
        t=null;go('travel');
      }
      return {...out,speed:retreat>3?1.25:0,reverse:true,reason:'Making room to turn'};
    }
    if(avoid&&ticks<avoidUntil)still=avoid;
    if(!forks.load&&vacant.size+restored.size===4&&!map.boxes.length&&!t)return {...out,reason:'All boxes put away',phase:'ready'};
    if(t&&mode==='transfer'&&picking(t)===loaded){
      if(t.kind==='supply'){vacant.add(t.i);restored.delete(t.i);last=t.i}
      if(t.kind==='store'){vacant.delete(t.i);restored.add(t.i)}
      leg++;go('reverse');
    }
    // A moved or reoriented carton invalidates the old approach. Leave the
    // forks where they are until another path can be measured.
    if(t&&t.kind==='retrieve'&&mode!=='reverse'){
      const b=map.boxes.find(o=>o.i===t.i);
      if(!b||b.age>4||distance(b,t.origin)>.17||Math.abs(wrap(b.yaw-t.origin.yaw))>.21){
        t=null;go('travel');
      }
    }
    if(t&&mode==='travel'){
      const r=t.kind==='retrieve'?map.boxes.find(o=>o.i===t.i):t.kind==='belt'?map.belt:map.racks.find(o=>o.i===t.i);
      if(r)t.point=r;
      if(ticks%4===1||!route.length||distance(p,route[0])<.16){
        route=plan(p,approach(t),map,still);
        if(!route.length)t=null;
      }
    }
    if(!t){
      let best=Infinity;
      for(const q of choices(forks.load,map,vacant,last)){
        const stage=approach(q);
        if(Math.abs(stage.x)>map.edge-1.19||stage.z< -24.62||stage.z> -13.55)continue;
        const path=plan(p,stage,map,still);
        if(!path.length)continue;
        if(map.boxes.some(o=>(q.kind!=='retrieve'||o.i!==q.i)&&
          (distance(o,offset(q.point,q.yaw,1.6))<1.55||distance(o,stage)<(q.kind==='retrieve'?2.43:1.78))))continue;
        const cost=score(p,path)+(q.kind==='supply'&&restored.has(q.i)?12:0)+(q.penalty||0)+Math.abs(wrap(bearing(p,path[0])-p.yaw))*.12;
        if(cost<best){t=q;route=path;best=cost}
      }
      if(!t)return out;
      age=0;
    }
    const stage=approach(t),end=offset(t.point,t.yaw,reach);
    const d=distance(p,t.point),dist=distance(p,stage);
    const err=wrap(t.yaw-p.yaw);
    const ready=picking(t)?t.height:t.height+.14;
    const speed=Math.abs(p.speed);
    if(mode==='travel'&&dist<.16&&speed<.22)go('insert');
    if(mode==='insert'&&distance(p,end)<.12&&Math.abs(err)<.1&&speed<.12&&Math.abs(h-ready)<.017)go('transfer');
    if(mode==='reverse'&&d>distance(stage,t.point)-.14){
      t=null;go('travel');return {...out,reason:'Checking next pickup'};
    }
    out.kind=t.kind;out.i=t.i;out.mode=mode;
    out.contact=t.kind==='retrieve'?'crate'+t.i:'fixed';
    out.reason=text(t,mode);out.leg=leg;
    const steer=(a,v)=>{
      out.turn=clamp(a,-.21,.21);
      const delta=Math.abs(a-out.turn);
      out.speed=delta>.43?0:v*Math.cos(delta);
    };
    if(mode==='travel'){
      out.route=route;
      const q=route[0],gap=distance(p,q);
      steer(wrap(bearing(p,q)-p.yaw),Math.min(loaded?1.94:2.24,gap*3,Math.sqrt(3.12*gap)));
      if(gap<.105&&route.length===1)out.speed=0;
      if(dist<1.6)out.height=ready;
      return out;
    }
    out.insert=true;
    out.height=ready;
    out.route=[t.point];
    if(mode==='insert'){
      const facing=wrap(bearing(p,t.point)-p.yaw);
      out.phase=loaded?'carry':'insert';
      const remaining=d-reach;
      if(Math.abs(remaining)>.065){
        out.reverse=remaining<0;
        steer(facing,Math.min(1.34,Math.abs(remaining)*3.6,Math.sqrt(3*Math.abs(remaining))));
      }else out.turn=clamp(err,-.18,.18);
      if(age>55&&Math.abs(remaining)<.065&&distance(p,end)>=.12)go('reverse');
    }else if(mode==='transfer'){
      out.phase=picking(t)?'lift':'lower';
      out.transfer=true;out.height=t.height;
      if(age>20){go('reverse');out.transfer=false}
    }else{
      out.reverse=true;out.route=[stage];
      out.phase=loaded?'carry':t.kind==='belt'?'belt':'park';
      out.height=loaded?Math.max(.79,t.height+.19):t.height-.035;
      if(age>4&&(!loaded||h>t.height+.115)){
        steer(err,Math.min(1.44,Math.sqrt(3.25*dist)));
      }
    }
    return out;
  };
}

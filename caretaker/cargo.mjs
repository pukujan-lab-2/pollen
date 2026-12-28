// One delivery uses a shelf slot, one recovery fills the vacancy. All targets
// below come from measured markers. The fork switch confirms each transfer.
import {distance,clamp} from './arena.mjs';
import {reach,slotName,bayKey,side} from './slots.mjs';
import {chooseLift} from './fit.mjs';
export {reach};
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const bearing=(p,q)=>Math.atan2(q.x-p.x,q.z-p.z);
const offset=(p,yaw,d)=>({x:p.x-d*Math.sin(yaw),z:p.z-d*Math.cos(yaw)});
const bay=i=>bayKey(Math.floor((i-5)/6))+' '+slotName((i-5)%6);
const fromFloor=(r,yaw)=>({kind:'retrieve',i:r.i,yaw,point:r,origin:r,height:.102,scan:r.scan});
const fromRack=(r,kind,fit)=>({kind,i:r.i,yaw:r.yaw+Math.PI,point:r,height:r.deck,fit,bay:r.bay,slot:r.slot});
const toBelt=r=>({kind:'belt',i:4,yaw:0,point:r,height:.62});
const picking=t=>t.kind==='supply'||t.kind==='retrieve';
const approach=t=>offset(t.point,t.yaw,t.standoff??(t.kind==='retrieve'?2.79:3.18));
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
function choices(forks,map,last,restored){
  if(forks.load==='supply')return map.belt?[toBelt(map.belt)]:[];
  const open=map.slots.filter(r=>!r.full);
  const list=[];
  if(forks.load==='return'){
    for(const r of open){
      const parcel=forks.parcel;
      if(r.bay!==parcel?.bay)continue;
      const fit=chooseLift(parcel.height,r.space-parcel.height,side,true);
      if(!fit)continue;
      const q=fromRack(r,'store',fit);
      list.push(q,{...q,standoff:2.48,penalty:6});
    }
    return list;
  }
  const needed=new Set();
  for(const b of map.boxes){
    if(!b.scan)continue;
    const free=open.find(r=>r.bay===b.scan.bay&&r.space>b.scan.height+.12);
    if(!free){needed.add(b.scan.bay);continue}
    if(b.age||Math.hypot(b.vx,b.vz)>.42)continue;
    for(let k=0;k<4;k++)list.push(fromFloor(b,b.yaw+k*Math.PI/2));
  }
  // Find an oblique vantage point on the printed side of an unknown box.
  for(const b of map.boxes){
    if(b.scan||b.age||!b.normal)continue;
    const [nx,nz]=b.normal;
    if(Math.hypot(nx,nz)<.5)continue;
    for(const a of [0,-.58,.58]){
      const yaw=Math.atan2(nx,nz)+Math.PI+a;
      list.push({kind:'scan',i:b.i,yaw,point:b,standoff:3.23,penalty:list.some(t=>t.kind==='retrieve')?90:needed.size?50:0});
    }
  }
  for(const r of map.slots){
    if(!r.full||restored.has(r.i))continue;
    const fit=chooseLift(r.height,r.space,side,true);
    if(!fit)continue;
    const rank=needed.has(r.bay)?(list.some(t=>t.kind==='retrieve')?60:0):120;
    const q=fromRack(r,'supply',fit);
    // Upper and lower cells share an approach. Among nearby eligible
    // cartons, send a tall one first to free a little more working space.
    list.push({...q,penalty:rank+(r.i===last?4:0)+2*(1.07-r.height)});
  }
  return list;
}
export function dispatchCargo(plan){
  const restored=new Set();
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
    if(!forks.load&&!map.boxes.length&&leg>=4&&!t)return {...out,reason:'All boxes put away',phase:'ready'};
    if(t&&mode==='transfer'&&picking(t)===loaded){
      if(t.kind==='supply'){restored.delete(t.i);last=t.i}
      if(t.kind==='store')restored.add(t.i);
      leg++;go('reverse');
    }
    if(t?.kind==='scan'){
      const b=map.boxes.find(o=>o.i===t.i);
      if(!b||b.scan||age>68||distance(p,approach(t))<.23){t=null;go('travel')}
      else t.point=b;
    }
    if(t?.fit&&mode!=='reverse'){
      const latest=map.slots.find(r=>r.i===t.i);
      if(latest)t.point=latest;
    }
    if(t?.kind==='store'&&mode!=='reverse'&&map.slots.find(r=>r.i===t.i)?.full){t=null;go('travel')}
    // A moved or reoriented carton invalidates the old approach. Leave the
    // forks where they are until another path can be measured.
    if(t&&t.kind==='retrieve'&&mode!=='reverse'){
      const b=map.boxes.find(o=>o.i===t.i);
      if(!b||!b.scan||b.scan.id!==t.scan.id||b.age>4||distance(b,t.origin)>.17||Math.abs(wrap(b.yaw-t.origin.yaw))>.21){
        t=null;go('travel');
      }
    }
    if(t&&mode==='travel'){
      const r=['retrieve','scan'].includes(t.kind)?map.boxes.find(o=>o.i===t.i):t.kind==='belt'?map.belt:map.slots.find(o=>o.i===t.i);
      if(r)t.point=r;
      if(ticks%4===1||!route.length||distance(p,route[0])<.16){
        route=plan(p,approach(t),map,still);
        if(!route.length)t=null;
      }
    }
    if(!t){
      let best=Infinity,accessible;
      for(const q of choices(forks,map,last,restored)){
        if((q.penalty||0)>=best)continue;
        // A readable label alone cannot open a path through a wall of
        // cartons. Check for a way to the racks before chasing more QR codes.
        if(q.kind==='scan'&&map.boxes.length>=4&&map.racks.length){
          accessible??=map.racks.some(r=>plan(p,offset(r,r.yaw+Math.PI,3.18),map,still).length);
          if(!accessible)continue;
        }
        const stage=approach(q);
        if(Math.abs(stage.x)>map.edge-1.19||stage.z<(q.standoff?-24.85:-24.62)||stage.z> -13.55)continue;
        const path=plan(p,stage,map,still);
        if(!path.length)continue;
        if(map.boxes.some(o=>(!['retrieve','scan'].includes(q.kind)||o.i!==q.i)&&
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
    const ready=picking(t)?t.height:t.kind==='scan'?.29:t.height+(t.fit?.lift??.14);
    const speed=Math.abs(p.speed);
    if(mode==='travel'&&t.kind!=='scan'&&dist<.065&&speed<.15&&Math.abs(h-ready)<.02)go('insert');
    if(mode==='insert'&&distance(p,end)<.12&&Math.abs(err)<.1&&speed<.12&&Math.abs(h-ready)<.017)go('transfer');
    if(mode==='reverse'&&d>distance(stage,t.point)-.14){
      t=null;go('travel');return {...out,reason:'Checking next pickup'};
    }
    out.kind=t.kind;out.i=t.i;out.mode=mode;out.bay=t.bay;out.slot=t.slot;out.fit=t.fit;
    out.scan=t.kind==='store'?forks.parcel:t.scan??t.point.scan;
    out.contact=t.kind==='retrieve'?'crate'+t.i:'fixed';
    out.reason=t.kind==='scan'?'Finding the QR code':text(t,mode);out.leg=leg;
    const steer=(a,v)=>{
      out.turn=clamp(a,-.21,.21);
      const delta=Math.abs(a-out.turn);
      out.speed=delta>.43?0:v*Math.cos(delta);
    };
    if(mode==='travel'){
      out.route=route;
      const q=route[0],gap=distance(p,q);
      steer(wrap(bearing(p,q)-p.yaw),Math.min(loaded?1.94:2.24,gap*3,Math.sqrt(3.12*gap)));
      if(gap<.047&&route.length===1)out.speed=0;
      if(dist<2.3)out.height=ready;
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
      out.height=loaded?(t.kind==='retrieve'?.79:t.height+(t.fit?.lift??.17)):t.height-.025;
      if(age>4&&(!loaded||h>t.height+(t.fit?.lift??.17)-.015)){
        steer(err,Math.min(1.44,Math.sqrt(3.25*dist)));
      }
    }
    return out;
  };
}

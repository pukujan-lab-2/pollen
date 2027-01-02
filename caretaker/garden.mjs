// The garden owns shelf space and the outstanding order. Dropping the same
// ticket twice after a restart cannot credit a second box.
import {randomUUID} from 'node:crypto';
import {capacity,parts} from './grid.mjs';
import {validReceipt} from './world.mjs';

export function openGarden(s){
  if(s.garden)return;
  const g=s.garden={ticket:null,priority:[],stored:0,last:null};
  // Reuse the open order across the fleet upgrade. A box already on the old
  // belt, or in Pip's hands, still completes its original handoff.
  const lift=s.lift,dispatch=s.run?.dispatches.at(-1);
  if(lift?.order&&!lift.receipt&&lift.order===dispatch?.order&&!s.hand&&!s.move){
    const {order,part,started}=lift;
    g.ticket={order,part,started,phase:'queued'};
    s.lift=null;
    dispatch.automatic=true;
    dispatch.commands.push('Reassigned to garden drop box');
  }
}

function free(s,p){
  // A part on the workbench or in the backpack could still be returned.
  const bag=s.hand?.parts??[s.hand?.part];
  return capacity-s.stock[p]-s.bench.filter(x=>x===p).length-bag.filter(x=>x===p).length;
}

export function orderBox(s){
  const g=s.garden;
  if(!g||s.lift||s.hand?.box||g.ticket)return false;
  const wanted=parts.filter(p=>free(s,p)>0).sort((a,b)=>s.stock[a]-s.stock[b]);
  const part=[s.run?.restockPart,...wanted.filter(p=>s.stock[p]===0),...g.priority,...wanted].find(p=>wanted.includes(p));
  if(!part)return false;
  g.priority=g.priority.filter(p=>p!==part);
  g.ticket={order:randomUUID(),part,phase:'queued',started:s.now};
  return true;
}

function gardenReceipt(t,event){
  return validReceipt(t,event)&&event.truck===4&&event.qty===1&&Number.isInteger(event.slot)&&event.slot>=1&&event.slot<=8;
}

export function receiveBox(s,event){
  const g=s.garden,t=g?.ticket;
  if(!t||t.receipt)return false;
  const valid=event?.order===t.order&&event.part===t.part&&(
    ['queued','retry'].includes(event.phase)||
    event.truck===4&&event.pickup==='G01'&&event.drop==='P01'&&(
      ['assigned','carrying','unloading'].includes(event.phase)||gardenReceipt(t,event)));
  const phase=valid?event.phase:'offline';
  if(t.phase===phase&&t.attempts===(valid?event.attempts:null))return false;
  Object.assign(t,{phase,truck:valid?event.truck:null,bay:valid?event.pickup:null,drop:valid?event.drop:null,
    attempts:valid?event.attempts:null,problem:valid?event.problem:null});
  if(phase==='ready')Object.assign(t,{receipt:event,phase:'belt',arrived:s.now});
  return true;
}

export function storeBox(s){
  const g=s.garden,t=g?.ticket;
  if(!t?.receipt||!gardenReceipt(t,t.receipt)||!Number.isFinite(t.arrived)||s.now-t.arrived<1.6||free(s,t.part)<1)return false;
  const {order,part,receipt}=t;
  s.stock[part]++;
  g.last={part,order,at:s.now,shipment:receipt};
  g.ticket=null;
  g.stored++;
  if(s.run){
    s.run.deposits.push({part,at:s.now,order,automatic:true});
    const previous=s.run.dispatches.find(d=>d.order===order);
    const arrival={loaded:t.arrived,collected:s.now,shipment:receipt};
    if(previous){
      Object.assign(previous,arrival);
      previous.commands.push('Automatic storage');
    }else s.run.dispatches.push({order,part,automatic:true,at:t.started,...arrival,
      commands:['Garden drop box','Automatic storage'],trials:[]});
  }
  return true;
}

import {book,activeRun,layoutPeriod,testRoute} from './trials.mjs';
import {propose} from './dispatch.mjs';
import {startDemo,advanceMatch,handoff,demoTime} from './match.mjs';
import {liftPose} from './fulfillment.mjs';

// Curated examples for the blue room only. Prefer a real failed approach from
// this layout. When those are scarce, test alternative fork controls on a
// clear lane. Never relabel a result or put a stress case in Pip's route book.
export function exhibit(layout,index){
  const stress=index%3!==2;
  const bays=Array.from({length:4},(_,i)=>'ABCD'[(index+layout.epoch+i)%4]);
  let backup;
  for(const bay of bays){
    const page=book(layout,bay);
    const candidates=page.runs.filter(r=>stress?r.reason==='impact':r.trial.number===page.best);
    if(candidates.length)return {bay,trial:candidates[index%candidates.length].trial,stress};
    if(!page.best)continue;
    const trial=page.runs[page.best-1].trial;
    backup??={bay,trial,stress:false};
    const {options}=propose(layout,bay,trial.attempt);
    for(let i=0;i<options.length;i++){
      const {id,predicted,action}=options[(i+index*11)%options.length];
      const checked=testRoute(layout,bay,{...trial,id,predicted,action});
      if(checked.reason==='impact')return {bay,trial:checked.trial,stress};
    }
  }
  return backup;
}

function demoClock(){
  let row,driver,parkedAt,index=0,last;
  return (layout,wall)=>{
    if(!layout?.debris)return null;
    if(row){
      const {lift,p}=driver;
      // Don't make the first visitor simulate hours of an empty room.
      if(wall-last>4000)row={...row,start:row.start+(wall-last)};
      last=wall;
      advanceMatch(lift,p,demoTime(row,wall),row.layout);
      if(liftPose(lift,p.time).phase!=='ready')return row;
      parkedAt??=wall;
      if(wall-parkedAt<900)return row;
    }
    const next=exhibit(layout,index++);
    if(!next)return null;
    const anchor=row?.layout===layout?structuredClone(handoff(driver.p,0).field):null;
    row={...next,anchor,layout,start:wall};
    parkedAt=null;last=wall;
    driver=startDemo(row);
    return row;
  };
}
// The shared service computes a bounded batch per bay and layout, even if
// nobody is connected. Viewers receive the same immutable trials and clock.
export function warehouseClock(s,clock=Date.now){
  let last;
  const demo=demoClock();
  function scan(){
    if(last===s.layout)return;
    last=s.layout;
    if(last?.debris)for(const bay of 'ABCD')book(last,bay);
  }
  function frame(){
    const wall=clock();
    return {wall,simulation:demo(s.layout,wall)};
  }
  function page(params){
    let bay=params.get('bay');
    if(bay!=null&&!/^[ABCD]$/.test(bay))return null;
    scan();
    if(!last.debris)return {pending:true};
    const layout=last,now=clock(),active=activeRun(last,now);
    const selected=s.ticket??(s.lift?.trial?.number?{number:s.lift.trial.number,bay:s.lift.bay,epoch:s.lift.trial.epoch}:null);
    bay??=selected?.bay??active.bay;
    const key=[layout.epoch,bay].join('.');
    const status={now,key,bay,group:active.group,start:active.start,
      nextAt:(last.epoch+1)*layoutPeriod,selected,
      loaded:s.lastRoute?.epoch!==last.epoch?null:s.lastRoute};
    if(params.get('since')===key)return status;
    return {...status,layout,book:book(layout,bay)};
  }
  scan();
  return {frame,page,scan};
}

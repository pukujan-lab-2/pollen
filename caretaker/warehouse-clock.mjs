import {book,activeRun,layoutPeriod} from './trials.mjs';
// The shared service computes a bounded batch per bay and layout, even if
// nobody is connected. Viewers receive the same immutable trials and clock.
export function warehouseClock(s,clock=Date.now){
  let last;
  function scan(){
    if(last===s.layout)return;
    last=s.layout;
    if(last?.debris)for(const bay of 'ABCD')book(last,bay);
  }
  function frame(){
    const wall=clock();
    return {wall,simulation:activeRun(s.layout,wall)};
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

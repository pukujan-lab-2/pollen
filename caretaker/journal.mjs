// Every response is a small projection. Keep complete reports in the ledger.
const size=5;
function pageOf(rows,params){
  const total=rows.length,pages=Math.max(1,Math.ceil(total/size));
  const page=Math.max(1,Math.min(pages,Math.trunc(Number(params.get('page')))||1));
  return {page,pages,total,items:rows.slice(size*(page-1),size*page)};
}
const card=({id,hazard,automatic,ended,trips,attempts,seconds,low})=>({id,hazard,automatic,ended,trips,attempts,seconds,low});
function actions(r){
  const plans=(r.plans??[]).map(p=>({at:p.at,name:p.tool||'Workshop',commands:p.plan}));
  for(const d of r.dispatches??[])plans.push({at:d.at,name:'Forklift · '+d.part,commands:d.commands});
  return plans.sort((a,b)=>b.at-a.at);
}
export function journal(s,params){
  const tab=params.get('tab')||'activity';
  if(tab==='activity'){
    // Hold old pages at the same point in the stream while Pip keeps moving.
    const last=s.lineId??0;
    const until=params.has('until')?Math.min(last,Number(params.get('until'))):last;
    const offset=Number.isSafeInteger(until)?Math.max(0,last-until):0;
    const events=s.events.slice().reverse().slice(offset);
    const update=!offset&&s.run&&actions(s.run)[0];
    return {...pageOf(events,params),until:last-offset,update:update||undefined};
  }
  if(tab==='mail'){
    const result=pageOf(s.letters??[],params);
    return {...result,items:result.items.map(({id,subject,at})=>({id,subject,at})),next:s.nextMailAt||null};
  }
  if(tab==='letter'){
    const letter=s.letters?.find(l=>l.id===params.get('id'));
    return letter?{page:1,pages:1,letter}:null;
  }
  if(tab==='memory'){
    const notes=s.stockNote?[{hazard:'Supply notebook',note:s.stockNote},...s.notes]:s.notes;
    return pageOf(notes,params);
  }
  if(tab==='runs'){
    const until=Number(params.get('until'))||s.reports[0]?.ended||0;
    const result=pageOf(s.reports.filter(r=>r.ended<=until),params);
    return {...result,until,items:result.items.map(card)};
  }
  const r=s.reports.find(item=>item.id===params.get('id'));
  if(!r)return null;
  if(tab==='history')return pageOf((r.log??[]).slice().reverse(),params);
  if(tab==='programs')return pageOf(actions(r),params);
  if(tab!=='summary')return null;
  const {duration,returns,recovered,remedy,wrong,usage,blocks}=r;
  const crossings=(r.dispatches??[]).filter(d=>d.patrol?.checks).map(({number,part,patrol:p})=>({
    route:number,part,stops:p.stops,wait:p.yieldSeconds,checks:p.checks
  }));
  return {page:1,pages:1,report:{...card(r),crossings,duration,returns,recovered,remedy,wrong,usage,blocks,
    calls:usage?undefined:r.calls?.map(({tokens,model})=>({tokens,model})).slice(-60),
    collisions:r.collisions,deliveries:r.deposits?.length,supply:r.supplyPlan?.say,lines:r.log?.length??0,programs:actions(r).length}};
}

import {randomUUID} from 'node:crypto';
import {clean,modelForAttempt} from './mistral.mjs';
import {meterStart,meterResponse} from './world.mjs';

const interval=60*60*1000;
const count=list=>(list??[]).reduce((counts,p)=>({...counts,[p]:(counts[p]??0)+1}),{});
export function mailBrief(s){
  const reports=s.reports.slice(0,8).map(r=>({
    problem:r.hazard,solved:!!r.recovered,tool:r.remedy,attempts:r.attempts,
    seconds:r.seconds,lowestHealth:r.low,blocks:r.blocks,returned:r.returns,
    setup:r.dispatches?'warehouse':r.mining?'retired mine':'earlier prototype',
    plannedRefills:r.supplyPlan?.restock,shortages:count(r.shortages),stockEnd:r.stockEnd,
    forkliftTrips:r.dispatches?.length,requests:r.usage?.requests,tokensReported:r.usage?.tokens,
    pricedRequests:r.usage?.priced,partialUsd:r.usage?.priced?r.usage.cost:undefined
  }));
  return {
    currentLab:'Sealed warehouse. The mine and pickaxe were retired. One forklift trip per box. Four backpack slots. After recovery I can order up to four refills. Empty shelves force trips during a repair. The lab sleeps five real minutes between checks.',
    currentStock:{...s.stock},latestFirst:reports,
    previous:(s.letters??[]).slice(0,3).map(l=>l.body),
    power:'No energy meter. Travel, calls and idle time are proxies only. Some prices and token totals are incomplete.'
  };
}
export function mailbox(s,{ask,save,notify,clock=Date.now}){
  s.letters??=[];
  // First review is due once there is evidence. Reserve the next hour before
  // making a request so a restart cannot double-post or replay missed slots.
  s.nextMailAt??=0;
  let busy=false;
  async function poll(reviewing=false){
    const at=clock();
    if(busy||at<s.nextMailAt||reviewing||s.stage!=='idle'||s.run||s.job||!s.reports.length)return false;
    busy=true;s.nextMailAt=at+interval;
    const brief=mailBrief(s),review={at};
    s.lastReview=review;save();
    try{
      for(let i=1;i<=2;i++){
        const route=modelForAttempt(i);
        meterStart(review,route);
        try{
          const answer=await ask('letter',brief,(...usage)=>meterResponse(review,...usage),undefined,route);
          const a=answer.result;
          if(a?.skip===true){review.outcome='skipped';return false}
          if(typeof a?.body!=='string'||a.body.length>600||!a.body.trim()||typeof a.subject!=='string'||!a.subject.trim()||a.subject.length>58||/https?:|www\.|@/i.test(a.subject+a.body))throw Error('Invalid note');
          const subject=clean(a.subject,58),body=clean(a.body,600);
          if(!subject||!body)throw Error('Empty note');
          const letter={id:randomUUID(),at,subject,body,model:route,reportCount:brief.latestFirst.length,usage:review.usage};
          s.letters=[letter,...s.letters].slice(0,24);review.outcome='posted';
          return true;
        }catch{/* A malformed or unavailable model gets one backup attempt. */}
      }
      review.outcome='unavailable';return false;
    }finally{busy=false;save();notify()}
  }
  return {poll};
}

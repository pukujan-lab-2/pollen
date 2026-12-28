import {input,start,meterStart,meterResponse} from './world.mjs';
import {modelForAttempt} from './mistral.mjs';
const problem=(status,message)=>Object.assign(Error(message),{status});
const conflict=()=>problem(409,'An experiment is already running. Watch Pip finish this one.');
const blocked=()=>problem(422,'Try a family-friendly problem and tool. Leave out personal details and links.');
function label(text){
  if(typeof text!=='string'||text.length>85)throw blocked();
  const value=text.normalize('NFKC').trim().replace(/ +/g,' ');
  if(value.length<2||value.length>42||!/^[\p{L}][\p{L}\p{M}0-9 '-]*$/u.test(value)||/\d{5}|https?|www\b/iu.test(value))throw blocked();
  return value;
}

// A single shared reservation covers moderation as well as artwork, action
// and recovery. Unreviewed labels never enter a snapshot or checkpoint.
export function admission(state,{hosted,ask,notify=()=>{},clock=Date.now}){
  let pending=false;
  const attempts=[];
  return {
    get reviewing(){return pending},
    async submit(body){
      if(body?.action!=='start')throw problem(403,'Visitors can only start an experiment.');
      if(pending||state.run||state.job||state.stage!=='idle')throw conflict();
      if(!hosted){start(state,body);return}
      const options=input({hazard:label(body.hazard),remedy:label(body.remedy),custom:body.custom});
      const now=clock();
      while(attempts[0]<=now-60000)attempts.shift();
      if(attempts.length>=6)throw problem(429,'Too many submissions. Try again in a minute.');
      attempts.push(now);
      pending=true;
      try{
        notify();
        const usage={},check={hazard:options.hazard,remedy:options.remedy};
        let approved;
        for(let i=1;i<=2;i++){
          const route=modelForAttempt(i);
          meterStart(usage,route);
          try{
            const answer=await ask('review',check,(...data)=>meterResponse(usage,...data),undefined,route);
            if(typeof answer.result?.safe==='boolean'){approved=answer.result.safe;break}
          }catch{/* Try the backup for transport and format errors only. */}
        }
        if(approved===false)throw blocked();
        if(!approved)throw problem(503,'The safety check is unavailable. Please try later.');
        start(state,options);state.run.usage=usage.usage;
      }finally{pending=false;notify()}
    }
  };
}

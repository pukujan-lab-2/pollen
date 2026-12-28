import {randomUUID} from 'node:crypto';

const day=86400000;
const recent=(rows,now)=>rows.filter(r=>r.at>now-30*day).slice(-500);
export function submissionLog(saved=[],hosted=true){
  let rows=recent(saved,Date.now());
  return {
    snapshot(now=Date.now()){
      if(rows.length&&rows[0].at<=now-30*day)rows=recent(rows,now);
      return rows;
    },
    // Run only after the single experiment slot has been accepted. Cookies
    // have no authority and are scoped to the POST endpoint, never the feed.
    record(run,cookie='',now=Date.now()){
      const fields=new Map(cookie.split(';').map(c=>c.trim().split('=')));
      const last=rows.findLast(r=>r.client===fields.get('pip_browser')&&r.at>now-30*day);
      const client=last?.client??randomUUID();
      const session=last&&last.at>now-1800000&&last.session===fields.get('pip_session')?last.session:randomUUID();
      rows=recent([...rows,{run,client,session,at:now}],now);
      const flag='; Path=/control; HttpOnly; SameSite=Strict'+(hosted?'; Secure':'');
      return ['pip_browser='+client+'; Max-Age=2592000'+flag,'pip_session='+session+'; Max-Age=1800'+flag];
    }
  };
}

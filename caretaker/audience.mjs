// In-world audience for Pip. This never opens a connection, records a
// page view or feeds the real attendance count to the practice scheduler.
export function nextAudience(previous,random=Math.random,now=Date.now()){
  let viewers;
  if(!previous)viewers=265+Math.floor(random()*33);
  else{
    const step=3+Math.floor(random()*14);
    const direction=previous.viewers-step<265?1:previous.viewers+step>297?-1:random()<.5?-1:1;
    viewers=previous.viewers+direction*step;
  }
  return {viewers,at:now,nextAt:now+120000+Math.floor(random()*180001),synthetic:true};
}

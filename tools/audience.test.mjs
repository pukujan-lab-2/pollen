import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {nextAudience,audienceServer} from './audience-preview.mjs';
test('count changes by 3 to 16 every 2 to 5 minutes and includes the endpoints',()=>{
  const lo=nextAudience(null,()=>0,0),hi=nextAudience(null,()=>1-Number.EPSILON,0);
  assert.deepEqual([lo.viewers,lo.nextAt,hi.viewers,hi.nextAt],[265,120000,297,300000]);
  let last=lo;
  for(let i=0;i<5000;i++){
    const n=nextAudience(last);
    assert(n.synthetic&&n.viewers!==last.viewers&&n.viewers>=265&&n.viewers<=297);
    assert(n.nextAt-n.at>=120000&&n.nextAt-n.at<=300000);
    const step=Math.abs(n.viewers-last.viewers);
    assert(step>=3&&step<=16);
    last=n;
  }
});
test('simultaneous readers and event stream share a single sample',async()=>{
  const server=audienceServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  try{
    const [a,b,s]=await Promise.all(['/audience.json','/audience.json','/events'].map(p=>fetch(url+p)));
    const data=await a.json();assert.deepEqual(data,await b.json());
    const reader=s.body.getReader();
    assert.deepEqual(JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6)),data);
    await reader.cancel();
    assert.equal((await fetch(url+'/control',{method:'POST'})).status,405);
  }finally{server.closeAllConnections();server.close()}
});

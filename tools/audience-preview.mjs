// Backend test fixture. Runs separately from Pollen, binds only to loopback,
// creates no visitor sessions and never writes analytics or journal entries.
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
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
const preview=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Pollen | Audience preview</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{display:grid;place-items:center;margin:0;min-height:100dvh;background:#0b1529;color:#e7f4ff;font:600 15px system-ui}
output{display:flex;align-items:center;gap:8px;background:#172a43;border:1px solid #3a4e68;border-radius:16px;padding:12px 18px;font-variant-numeric:tabular-nums}
output:before{content:'';width:8px;height:8px;border-radius:50%;background:#68f9d1;box-shadow:0 0 10px #46ffcd88}</style>
<output aria-live="polite">Connecting…</output>
<script>const feed=new EventSource('/events'),out=document.querySelector('output');
feed.onmessage=e=>out.textContent=JSON.parse(e.data).viewers+' viewers';
feed.onerror=()=>out.textContent='Reconnecting…';</script></html>`;
export function audienceServer(){
  const clients=new Set();
  let current=nextAudience(),timer;
  const frame=()=>'data: '+JSON.stringify(current)+'\n\n';
  function schedule(){
    timer=setTimeout(()=>{
      current=nextAudience(current);
      for(const c of clients)c.write(frame());
      schedule();
    },Math.max(1,current.nextAt-Date.now()));
  }
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Robots-Tag','noindex');
    if(req.method!=='GET'){res.writeHead(405);return res.end()}
    if(req.url==='/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});
      clients.add(res);res.on('close',()=>clients.delete(res));return res.write(frame());
    }
    if(req.url==='/audience.json'){
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(current));
    }
    if(req.url==='/'){res.setHeader('Content-Type','text/html;charset=utf-8');return res.end(preview)}
    res.writeHead(404);res.end();
  });
  server.once('listening',schedule);server.once('close',()=>clearTimeout(timer));
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.env.AUDIENCE_PORT||18454);
  audienceServer().listen(port,'127.0.0.1',()=>console.log('Audience preview on http://127.0.0.1:'+port));
}

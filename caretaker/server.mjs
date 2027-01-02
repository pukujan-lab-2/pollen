import {pageHTML,robots,sitemap,previews} from './seo.mjs';
import {submissionLog} from './submissions.mjs';
import {nextAudience} from './audience.mjs';
import {openGarden} from './garden.mjs';
import {dispatcher,warehouseRequest} from './fleet.mjs';
import http from 'node:http';
import {admission} from './admission.mjs';
import {feed} from './stream.mjs';
import {journal} from './journal.mjs';
import {mailbox} from './mailbox.mjs';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {connectWarehouse,accept,initial,upgrade,meterStart,meterResponse,promptFor,publicState,practiceClock,tick,parts,tools} from './world.mjs';
import {ask,sceneSpec,modelForAttempt,fallback} from './mistral.mjs';
import {restore,publish} from './octo.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const hosted=!!process.env.POLLEN_PUBLIC_ORIGIN;
const port=Number(process.env.POLLEN_PORT||(hosted?8080:18442)),host=hosted?'0.0.0.0':'127.0.0.1';
const origin=hosted?process.env.POLLEN_PUBLIC_ORIGIN:`http://${host}:${port}`;
const allowedHost=new URL(origin).host;
if(hosted&&(!origin.startsWith('https://')||new URL(origin).origin!==origin))throw Error('Expected a public HTTPS origin');
const twin=process.env.POLLEN_TWIN_URL||'http://127.0.0.1:18455';
const offline=!hosted&&process.env.POLLEN_OFFLINE==='1';
const stateFile=hosted?'.state/public-lab.json':offline?'.state/offline-lab.json':'.state/lab.json';
fs.mkdirSync('.state',{recursive:true,mode:0o700});
const s=fs.existsSync(stateFile)?upgrade(JSON.parse(fs.readFileSync(stateFile,'utf8'))):initial();
const submissions=submissionLog(s.submissions,hosted);
delete s.submissions;
// A legacy checkpoint can contain a viewer pause, altered speed or a manual retry prompt.
s.paused=false;s.speed=1;connectWarehouse(s);openGarden(s);
if(s.job&&(!s.job.nextTry||!s.job.model)){
  s.job={type:s.job.type,attempt:0};
}
if(!hosted&&!s.lastScene?.id&&fs.existsSync('.state/preview.json')){
  try{
    const preview=JSON.parse(fs.readFileSync('.state/preview.json'));
    const hazard=preview.opts?.disruption??'Giant goldfish',remedy=preview.opts?.remedy??'Water blaster';
    s.lastScene={hazard,remedy,scene:sceneSpec(preview.result,{hazard})};
  }catch{}
}
function save(){
  fs.writeFileSync(stateFile+'.tmp',JSON.stringify({...s,submissions:submissions.snapshot()}),{mode:0o600});fs.renameSync(stateFile+'.tmp',stateFile);
}
let busy=false,syncing=false,retryAfter=0,dbReady=false;
async function sync(){
  // The prepared public instance owns its own volume. Never load private Mac
  // notebook history, account credentials or reports into a public lab.
  if(hosted||offline)return;
  if(syncing||Date.now()<retryAfter||dbReady&&!s.queue.length)return;
  syncing=true;
  try{
    if(!dbReady){
      const past=await restore();dbReady=true;
      if(!s.reports.length&&!s.run&&past.length){s.reports=past;s.notes=past[0].notes??[];s.stock=past[0].stockEnd??s.stock;s.stockNote=past[0].stockNote??null;save()}
    }
    while(s.queue.length){await publish(s.queue[0],save);s.queue.shift();save()}
  }catch(err){
    retryAfter=Date.now()+30000;
    console.log('Octo retry scheduled',s.queue[0]?.trace?'annotations':s.queue[0]?.db?'trace':'ledger',err.code??'unavailable');
  }finally{syncing=false}
}
let speaking=null;
async function think(){
  if(!s.job||busy||s.job.nextTry>Date.now())return;
  busy=true;const job=s.job;
  try{
    job.attempt++;job.model=modelForAttempt(job.attempt);
    delete job.nextTry;job.fault=null;
    const data=promptFor(s);
    if(job.attempt>1)data.retry='Return a valid object with all fields. '+(job.type==='scene'?'Use named ellipses only, with valid motion.':'Follow the given format exactly.');
    const run=s.run;meterStart(run,job.model);save();
    const t=Date.now();
    let nextUpdate=0;
    const onSpeech=job.attempt!==1?undefined:line=>{
      if(s.job!==job||Date.now()<nextUpdate)return;
      speaking={line,speaker:job.model===fallback?'Mistral':'DeepSeek'};
      nextUpdate=Date.now()+180;broadcast();
    };
    const answer=await ask(job.type,data,(...usage)=>meterResponse(run,...usage),undefined,job.model,{onSpeech});
    if(job!==s.job)return;
    accept(s,{...answer,ms:Date.now()-t});
    if(hosted&&job.type==='reflect')s.queue.length=0;
    console.log(job.model,job.type,Date.now()-t,'ms');
  }catch(e){
    if(job===s.job){
      if(job.attempt<3)job.nextTry=Date.now()+1000*job.attempt;
      else if(job.type==='scene'){
        // No incident or damage has begun. Free the slot if neither artist succeeded.
        s.lastFailedDrawing=s.run.id;s.job=null;s.run=null;s.stage='idle';
      }else{
        // A live incident belongs to the server. Back off without requiring a viewer to intervene.
        job.round=(job.round??0)+1;
        job.nextTry=Date.now()+Math.min(300000,60000*2**(job.round-1));
        job.attempt=0;job.fault='Pip will retry automatically.';
      }
      console.log('Model request failed',job.model,job.type,e.name);
    }
  }finally{speaking=null;busy=false;save();broadcast()}
}
const live=feed(snapshot),broadcast=live.publish;
const gate=admission(s,{hosted,ask,notify:broadcast});
const practice=practiceClock(s);
const pollSupply=dispatcher(twin,s,save,broadcast);
function updateAudience(){
  const now=Date.now();
  if(!s.labAudience||now>=s.labAudience.nextAt)s.labAudience=nextAudience(s.labAudience,Math.random,now);
}
updateAudience();
const mail=mailbox(s,{ask,save,notify:broadcast});
function snapshot(){return {...publicState(s),speaking,reviewing:gate.reviewing,hosted,dbReady}}
const fontPaths={Manrope:'@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',Space:'@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',Plex:'@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2'};
let js,buildTime=0,forkModel;
async function modelBundle(){
  if(hosted)return forkModel??=fs.readFileSync('../public/fork-model.js');
  const {build}=await import('esbuild');
  return (await build({absWorkingDir:process.cwd(),entryPoints:['fork-model.mjs'],bundle:true,format:'esm',
    minify:true,write:false,target:'es2021'})).outputFiles[0].contents;
}
async function script(){
  // Production has a prebuilt browser bundle. No compiler in the runtime image.
  if(hosted)return js??=fs.readFileSync('../public/app.js');
  const stamp=Math.max(...['hall.js','warehouse-floor.js','view.js','speech.mjs','motion.mjs','stream.mjs','workshop.js','app.js','art.js','grid.mjs','warehouse.js','parcel-view.js','qr.mjs','slots.mjs','play.mjs','match.mjs','crossing.mjs','inspector.mjs','walker-model.mjs','worker-weights.mjs','person.js','reroute.mjs','fulfillment.mjs','dialogue.js','journal.js','effects.mjs','acoustics.mjs','spatial.mjs','protection.mjs','impact-view.js','fork-view.js','ball-view.js','sensor-report.js','throw.mjs','arena.mjs','camera.js','suggestions.js','trial-report.js','floor-editor.js','truck-hud.js','traffic.js','tour.js','dynamics.mjs','optics.mjs'].map(f=>fs.statSync(f).mtimeMs));
  if(!js||stamp>buildTime){
    const {build}=await import('esbuild');
    js=(await build({absWorkingDir:process.cwd(),entryPoints:['app.js'],bundle:true,minify:true,format:'iife',write:false,target:'es2021'})).outputFiles[0].contents;
    buildTime=stamp;
  }
  return js;
}
const server=http.createServer(async(req,res)=>{
  const send=(status,type,content)=>{
    if(type==='application/json')res.setHeader('X-Robots-Tag','noindex, nosnippet');
    const cache=type.startsWith('image/')||type==='font/woff2'?'public, max-age=86400':hosted&&['text/javascript','text/css'].includes(type)?'public, max-age=60':'no-store';
    res.writeHead(status,{'Content-Type':type,'Cache-Control':cache});res.end(content);
  };
  const json=(value,code=200)=>send(code,'application/json',JSON.stringify(value));
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method==='GET'&&req.url==='/healthz')return json({ok:true});
  if(req.headers.host!==allowedHost||req.headers.origin&&req.headers.origin!==origin)return json({},403);
  try{
    const path=req.url.split('?')[0];
    if(warehouseRequest(twin,req,res,path))return;
    if(req.method==='POST'&&path==='/control'){
      if(hosted&&req.headers.origin!==origin)return json({},403);
      if(req.headers['content-type']!=='application/json'||req.headers['x-pollen']!=='lab')return json({},403);
      if(req.headers.referer&&req.headers['x-pollen-version']!=='2')return json({message:'Refresh this tab to use the five-room lab.'},409);
      let data='';for await (const chunk of req){data+=chunk;if(data.length>2048)return json({},413)}
      const body=JSON.parse(data);
      await gate.submit(body);
      const runId=s.run.id;
      res.setHeader('Set-Cookie',submissions.record(runId,req.headers.cookie));
      save();broadcast();return json({ok:true,runId});
    }
    // Only these exact, public routes support HEAD. Never subscribe a crawler to the feed.
    if(req.method==='GET'||req.method==='HEAD'){
      if(path==='/'||path==='/forklift'){
        const html=pageHTML(fs.readFileSync('index.html','utf8'),path,origin);
        return send(200,'text/html;charset=utf-8',path==='/'?html:html.replace('/app.js?', '/fleet.js?').replace('/style.css?', '/fleet.css?'));
      }
      if(path==='/forklift/'){
        res.writeHead(308,{Location:'/forklift'});return res.end();
      }
      if(path==='/robots.txt')return send(200,'text/plain;charset=utf-8',robots(origin));
      if(path==='/sitemap.xml')return send(200,'application/xml;charset=utf-8',sitemap(origin));
      if(path==='/pollen.svg')return send(200,'image/svg+xml',fs.readFileSync('previews/pollen.svg'));
      const image=previews.get(path);
      if(image)return send(200,'image/png',fs.readFileSync('previews/'+image));
    }
    if(req.method!=='GET')return json({},405);
    if(path==='/events'){
      if(hosted&&req.url!=='/events?v=4')return json({},400);
      res.writeHead(200,{'Content-Type':'text/event-stream','X-Robots-Tag':'noindex, nosnippet','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no','Connection':'keep-alive'});
      if(req.url==='/events'&&req.headers.referer){
        // A tab still running the four-room renderer cannot draw a fifth room.
        const hint=()=>res.write('data: '+JSON.stringify({...snapshot(),stage:'idle',room:4,move:null,run:null,speech:'Refresh to see the new warehouse.'})+'\n\n');
        hint();const keep=setInterval(hint,10000);res.on('close',()=>clearInterval(keep));return;
      }
      practice.reset();
      live.join(res,req.url==='/events?v=4');
      res.on('close',()=>{if(!live.viewers)practice.reset()});return;
    }
    if(path==='/state')return json(snapshot());
    if(path==='/log'){
      const params=new URL(req.url,origin).searchParams;
      const result=journal(s,params);
      if(!result)return json({message:'That report is no longer in the local journal.'},404);
      if(!params.has('tab'))return json({...result,events:[...result.items].reverse(),reports:[],notes:s.notes.slice(0,5),programs:s.run?.plans?.slice(-1)??[]});
      return json(result);
    }
    if(path==='/setup')return json({model:modelForAttempt(1),fallback,parts,tools,preview:s.lastScene});
    if(path==='/warehouse'||path==='/forklift.json'){
      return json({warehouse:'/forklift',snapshot:'/api/snapshot',shipment:s.lift??s.garden?.ticket??null});
    }
    if(path==='/fork-model.js')return send(200,'text/javascript',await modelBundle());
    if(path==='/app.js')return send(200,'text/javascript',await script());
    if(path==='/style.css')return send(200,'text/css',fs.readFileSync('../src/style.css','utf8').split('#dock{')[0]+fs.readFileSync('style.css','utf8'));
    if(Object.hasOwn(fontPaths,path.slice(1)))return send(200,'font/woff2',fs.readFileSync(hosted?'../public'+path:'../node_modules/'+fontPaths[path.slice(1)]));
    return json({},404);
  }catch(e){if(req.method==='POST'){
      const known=[403,409,422,429,503].includes(e.status);
      return json({message:known||!hosted&&!(e instanceof SyntaxError)?e.message:'Please check the form.'},known?e.status:400);
    }
    console.error('Asset error',e.message.slice(0,150));return json({},500)}
});
server.listen(port,host,()=>{
  console.log('Pollen Caretaker',origin);sync();
  let last=performance.now(),checkpoint=0,lastFrame=0;
  setInterval(()=>{
    const now=performance.now(),delta=Math.min(30,(now-last)/1000);last=now;
    const phase=s.lift?.phase,reason=s.lift?.pilot?.reason,said=s.lineId;
    const was=s.stage,walking=s.move,hand=s.hand,gear=s.gear,job=s.job;tick(s,delta);void pollSupply();
    updateAudience();
    if(!offline)practice.poll(live.viewers,gate.reviewing);
    if(!offline)void mail.poll(gate.reviewing);
    if(s.stage!==was||phase!==s.lift?.phase||now-checkpoint>(s.run?1000:15000)){save();checkpoint=now}
    if(!offline)think();sync();
    // A route, pickup, tool change, lift, decision or arrival is immediate.
    // Between events each client walks the route from its last clock sample.
    if(reason!==s.lift?.pilot?.reason||phase!==s.lift?.phase||said!==s.lineId||was!==s.stage||walking!==s.move||hand!==s.hand||gear!==s.gear||job!==s.job||now-lastFrame>=990){
      broadcast();lastFrame=now;
    }
  },100);
});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{save();process.exit(0)});

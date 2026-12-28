// Smoke-test the files in the runtime image. Bind only to loopback, replace
// all provider traffic with fixtures, never import a private checkpoint.
import {strict as assert} from 'node:assert';
import {spawn} from 'node:child_process';
import {copyFile,cp,mkdir,mkdtemp,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import {once} from 'node:events';
const source=fileURLToPath(new URL('../',import.meta.url));
const dir=await mkdtemp(join(tmpdir(),'pollen-release-'));
const origin='https://pollen.design-bakery.com';
let child;
try{
  for(const folder of ['src','caretaker'])await mkdir(join(dir,folder));
  await cp(join(source,'public'),join(dir,'public'),{recursive:true});
  await copyFile(join(source,'src/style.css'),join(dir,'src/style.css'));
  for(const f of await readdir(join(source,'caretaker'))){
    if(f.endsWith('.mjs')||['index.html','style.css'].includes(f))await copyFile(join(source,'caretaker',f),join(dir,'caretaker',f));
  }
  await writeFile(join(dir,'offline.mjs'),`
    import {Server} from 'node:http';
    import {setTimeout as wait} from 'node:timers/promises';
    const listen=Server.prototype.listen;
    Server.prototype.listen=function(port,host,done){
      return listen.call(this,0,'127.0.0.1',()=>{process.send(this.address().port);done()})
    };
    globalThis.fetch=async(url,init)=>{
      const body=JSON.parse(init.body);
      if(!body.messages[0].content.includes('moderate'))await wait(30000);
      await wait(110);
      const data=JSON.parse(body.messages[1].content);
      const safe=data.remedy==='bird';
      return Response.json({choices:[{message:{content:JSON.stringify({safe})}}]})
    };
  `);
  child=spawn(process.execPath,['--import','./offline.mjs','caretaker/server.mjs'],{
    env:{POLLEN_PUBLIC_ORIGIN:origin,INFERHUB_API_KEY:'fake-only'},cwd:dir,stdio:['ignore','ignore','inherit','ipc']
  });
  const [port]=await once(child,'message',{signal:AbortSignal.timeout(12000)});
  const get=(path,data)=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path,method:data?'POST':'GET',headers:{
      host:new URL(origin).host,origin,'Content-Type':'application/json','X-Pollen':'lab','X-Pollen-Version':'2'
    }},res=>{
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,body}));
    });
    req.on('error',reject);req.end(data?JSON.stringify(data):undefined);
  });
  for(const path of ['/','/forklift','/forklift.json','/app.js','/style.css','/Space','/Manrope','/Plex','/state','/setup','/healthz','/log']){
    const r=await get(path);assert.equal(r.status,200,path);assert(!r.body.includes('fake-only'));assert(r.body.length>4);
  }
  for(const path of ['/.env','/.state/public-lab.json','/server.mjs','/fork-weights.mjs','/effects.mp3','/voice/hello'])assert.equal((await get(path)).status,404);
  for(const action of ['pause','speed','cancel','retry'])assert.equal((await get('/control',{action})).status,403);
  const start={action:'start',hazard:'Water leak',remedy:'bird'};
  assert.equal((await get('/control',{...start,remedy:'blocked'})).status,422);
  assert(!(await get('/state')).body.includes('blocked'));
  const results=await Promise.all(Array.from({length:10},()=>get('/control',start)));
  assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(results.filter(r=>r.status===409).length,9);
  assert.equal(JSON.parse((await get('/state')).body).run.remedy,'bird');
  console.log('Public runtime smoke test passed. One approved start, nine conflicts, no external calls.');
}finally{
  if(child&&child.exitCode==null){child.kill('SIGTERM');await once(child,'exit')}
  await rm(dir,{recursive:true,force:true});
}

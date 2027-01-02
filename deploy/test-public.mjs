// Smoke-test the files in the runtime image. Bind only to loopback, replace
// all provider traffic with fixtures, never import a private checkpoint.
import {strict as assert} from 'node:assert';
import {spawn} from 'node:child_process';
import {copyFile,cp,mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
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
  await cp(join(source,'caretaker/previews'),join(dir,'caretaker/previews'),{recursive:true});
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
  const get=(path,data,method)=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path,method:method??(data?'POST':'GET'),headers:{
      host:new URL(origin).host,origin,'Content-Type':'application/json','X-Pollen':'lab','X-Pollen-Version':'2'
    }},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>{
        const bytes=Buffer.concat(chunks);
        resolve({status:res.statusCode,headers:res.headers,body:bytes.toString(),bytes});
      });
    });
    req.on('error',reject);req.end(data?JSON.stringify(data):undefined);
  });
  for(const path of ['/','/forklift','/forklift.json','/warehouse','/fork-model.js','/app.js','/style.css','/Space','/Manrope','/Plex','/state','/setup','/healthz','/log']){
    const r=await get(path);assert.equal(r.status,200,path);assert(!r.body.includes('fake-only'));assert(r.body.length>4);
  }
  for(const path of ['/audience.json','/tools/audience-preview.mjs','/.env','/.state/public-lab.json','/server.mjs','/fork-weights.mjs','/effects.mp3','/voice/hello'])assert.equal((await get(path)).status,404);
  const initial=JSON.parse((await get('/state')).body);
  assert.equal(initial.viewers,undefined);
  assert(initial.labAudience.synthetic&&initial.labAudience.viewers>=265&&initial.labAudience.viewers<=297);
  assert.equal(initial.labAudience.viewers,JSON.parse((await get('/state')).body).labAudience.viewers);
  assert.equal(initial.fleet,true);
  assert.equal(JSON.parse((await get('/warehouse')).body).snapshot,'/api/snapshot');
  assert.match((await get('/forklift')).body,/src="\/fleet\.js/);
  assert.match((await get('/')).body,/src="\/app\.js/);
  assert.equal((await get('/internal/supply')).status,404);
  assert.equal((await get('/internal/supply',{order:'test',part:'Copper'})).status,405);
  assert.equal((await get('/previews/forklift.png')).status,200);
  const pages=['/','/forklift'];
  const robots=await get('/robots.txt'),map=await get('/sitemap.xml');
  assert(robots.body.includes('Sitemap: '+origin+'/sitemap.xml'));
  assert.deepEqual([...map.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]),pages.map(p=>origin+p));
  const titles=new Set(),descriptions=new Set(),images=new Set();
  for(const path of pages){
    const {body}=await get(path+'?source=tracking-test');
    assert.equal((body.match(/<h1>/g)||[]).length,1);
    const title=body.match(/<title>([^<]+)<\/title>/)[1];
    const description=body.match(/<meta name="description" content="([^"]+)"/)[1];
    const schema=JSON.parse(body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    const page=schema['@graph'].find(p=>p['@type']==='WebPage');
    assert.equal(page.name,title);assert.equal(page.description,description);
    assert.equal(page.url,origin+path);assert.equal(page.mainEntity.url,page.url);
    assert(body.includes('<link rel="canonical" href="'+page.url+'">'));
    assert(body.includes('property="og:url" content="'+page.url+'"'));
    assert(!body.includes('tracking-test'));
    assert(body.includes('href="'+pages.find(p=>p!==path)+'"'));
    const image=page.primaryImageOfPage.url;
    assert(body.includes('property="og:image" content="'+image+'"'));
    assert(body.includes('name="twitter:image" content="'+image+'"'));
    assert.equal(new URL(image).origin,origin);
    const file=await get(new URL(image).pathname);
    assert.equal(file.headers['content-type'],'image/png');
    assert.equal(file.bytes.readUInt32BE(16),1200);
    assert.equal(file.bytes.readUInt32BE(20),630);
    titles.add(title);descriptions.add(description);images.add(image);
    for(const resource of [path,new URL(image).pathname,'/pollen.svg','/sitemap.xml','/robots.txt']){
      const head=await get(resource,null,'HEAD');
      assert.equal(head.status,200);assert(!head.body);
    }
  }
  for(const set of [titles,descriptions,images])assert.equal(set.size,2);
  for(const path of ['/state','/log','/setup','/forklift.json','/warehouse','/healthz']){
    assert.match((await get(path)).headers['x-robots-tag'],/noindex/);
  }
  assert.equal((await get('/forklift/')).headers.location,'/forklift');
  assert.equal((await get('/previews/../server.mjs')).status,404);
  console.log('Both canonical pages, social previews, JSON-LD, robots, sitemap and dynamic exclusions passed.');
  for(const action of ['pause','speed','cancel','retry'])assert.equal((await get('/control',{action})).status,403);
  const start={action:'start',hazard:'Water leak',remedy:'bird'};
  assert.equal((await get('/control',{...start,remedy:'rejected canary'})).status,422);
  assert(!(await get('/state')).body.includes('rejected canary'));
  const results=await Promise.all(Array.from({length:10},()=>get('/control',start)));
  assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(results.filter(r=>r.status===409).length,9);
  const accepted=results.find(r=>r.status===200);
  const cookies=accepted.headers['set-cookie'];
  assert.equal(cookies.length,2);
  for(const cookie of cookies)assert(cookie.includes('HttpOnly; SameSite=Strict; Secure'));
  assert(results.filter(r=>r.status===409).every(r=>!r.headers['set-cookie']));
  const view=await get('/state');
  const record=JSON.parse(await readFile(join(dir,'caretaker/.state/public-lab.json'),'utf8'));
  assert.equal(record.submissions.length,1);
  assert.equal(record.submissions[0].run,JSON.parse(accepted.body).runId);
  assert.equal(JSON.parse(view.body).run.remedy,'bird');
  for(const value of [record.submissions[0].client,record.submissions[0].session]){
    assert(!view.body.includes(value));
    assert(!(await get('/log?tab=runs')).body.includes(value));
  }
  console.log('Public runtime smoke test passed. One approved start, nine conflicts, no external calls.');
}finally{
  if(child&&child.exitCode==null){child.kill('SIGTERM');await once(child,'exit')}
  await rm(dir,{recursive:true,force:true});
}

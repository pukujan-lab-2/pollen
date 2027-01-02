import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {homedir,tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const exec=promisify(execFile);
// Share the warehouse's configured workspace. Keep historical ledgers in
// place and never attempt to open the owner's files in the hosted service.
function workspace(){
  let id=process.env.POLLEN_OCTO_WORKSPACE;
  if(!id){
    try{id=readFileSync(join(homedir(),'.config/octo/pollen-workspace'),'utf8').trim()}
    catch(e){if(e.code!=='ENOENT')throw e}
  }
  if(id==null)return '7e41e334-28ab-410a-b7da-88c13524df5b';
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))throw Error('Invalid Pollen workspace');
  return id;
}
async function post(path,body){
  if(process.env.POLLEN_PUBLIC_ORIGIN)throw Error('Private ledger disabled on public service');
  const root='https://octodb.design-bakery.com/api/workspaces/'+workspace();
  const dir=await mkdtemp(join(tmpdir(),'pollen-'));
  try{
    const file=join(dir,'payload');
    await writeFile(file,Buffer.isBuffer(body)?body:JSON.stringify(body),{mode:0o600});
    const {stdout}=await exec(join(homedir(),'.local/bin/octo-vault'),
      ['proxy','octodb_my_account_key','POST',root+path,'--data-file',file,'--header',
        'Content-Type: '+(Buffer.isBuffer(body)?'application/x-protobuf':'application/json')],
      {timeout:22000,maxBuffer:4*1024*1024});
    if(path==='/query')return JSON.parse(stdout);
  }finally{await rm(dir,{recursive:true,force:true})}
}
const sql=(sql,params=[])=>post('/query',{sql,params,rowLimit:40});
export async function restore(){
  await sql('CREATE TABLE IF NOT EXISTS pollen_runs (id uuid PRIMARY KEY, ended bigint NOT NULL, report jsonb NOT NULL)');
  const {rows}=await sql('SELECT report FROM pollen_runs ORDER BY ended DESC LIMIT 40');
  return rows.map(x=>typeof x.report==='string'?JSON.parse(x.report):x.report);
}
// OTLP wire fields used by the existing Octo / Phoenix ingestion route.
const cat=(...values)=>Buffer.concat(values);
function vint(n){
  const a=[];do{a.push((n&127)|(n>=128?128:0));n>>>=7}while(n);return Buffer.from(a);
}
function bytes(field,x){
  const b=Buffer.from(x);return cat(vint(field*8+2),vint(b.length),b);
}
function time(field,ms){
  const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(ms)*1000000n);
  return cat(vint(field*8+1),b);
}
const kv=(k,v)=>cat(bytes(1,k),bytes(2,bytes(1,String(v))));
export function trace(r){
  const id=Buffer.from(r.id.replaceAll('-',''),'hex');
  const span=cat(bytes(1,id),bytes(2,id.subarray(0,8)),bytes(5,'pollen.caretaker'),Buffer.from([48,1]),
    time(7,r.started),time(8,r.ended),bytes(9,kv('openinference.span.kind','AGENT')),
    bytes(9,kv('pollen.run',r.id)),bytes(9,kv('pollen.trips',r.trips)),
    bytes(9,kv('llm.model_name',[...new Set(r.calls.map(c=>c.model))].join(', '))),bytes(15,Buffer.from([24,1])));
  return bytes(1,cat(bytes(1,bytes(1,kv('service.name','pollen-caretaker'))),
    bytes(2,cat(bytes(1,bytes(1,'pollen')),bytes(2,span)))));
}
export async function publish(q,save){
  const r=q.report;
  if(!q.db){
    await sql('INSERT INTO pollen_runs (id,ended,report) VALUES ($1::uuid,$2::bigint,$3::jsonb) ON CONFLICT (id) DO NOTHING',[r.id,r.ended,JSON.stringify(r)]);
    q.db=true;save();
  }
  if(!q.trace){
    await post('/otel/v1/traces',trace(r));q.trace=true;save();
    await new Promise(resolve=>setTimeout(resolve,1500));
  }
  const data=[
    ['Recovered',r.recovered?1:0,'Five healthy minutes followed by a return to dock'],
    ['First tool correct',r.attempts===1?1:0,'First choice resolved the incident'],
    ['Active seconds',r.seconds,'Wall time excluding generation of art, explicit pauses and notebook review'],
    ...(r.blasts?[
      ['Mine blasts',r.blasts.length,'Mine contacts on actual traversed blocks'],
    ]:[]),
    ...(r.dispatches?.length&&Number.isFinite(r.collisions)?[
      ['Shelf impacts',r.collisions,'Simulated collisions before pickup'],
      ['Collision free',Number(r.collisions===0),'No shelf collisions in this run']
    ]:[]),
    ...(r.dispatches?[['Forklift cycles',r.dispatches.filter(d=>d.collected!=null).length,'Confirmed boxes collected at the hatch or stored by the drop box']]:[]),
    ...(r.deposits?[
      ['Resupply trips',r.deposits.length,'Boxes delivered to the supply room'],
      ['Shortages',r.shortages.length,'Fetches blocked by a depleted box'],
      ['Blocks walked',r.blocks,'Traversed tiles, excluding emergency recall']
    ]:[]),
    ['Returned parts',r.returns,'Parts physically carried back to storage']
  ].map(([name,score,explanation])=>({name,span_id:r.id.replaceAll('-','').slice(0,16),annotator_kind:'CODE',
    result:{label:String(score),score,explanation},metadata:{run:r.id}}));
  await post('/otel/v1/span_annotations',{data});
}

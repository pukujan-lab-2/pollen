// A single local command starts the greenhouse and its shared warehouse.
// A separately managed warehouse can be used via POLLEN_TWIN_URL.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const cwd=fileURLToPath(new URL('../',import.meta.url));
const children=new Set();
let stopping=false;
function stop(code){
  if(stopping)return;
  stopping=true;
  process.exitCode=code;
  for(const proc of children)proc.kill('SIGTERM');
}
function start(command,args,env=process.env){
  const proc=spawn(command,args,{cwd,env,stdio:'inherit'});
  children.add(proc);
  proc.on('error',e=>{console.error(e.message);stop(1)});
  proc.on('exit',code=>{children.delete(proc);stop(code??1)});
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop(0));
if(!process.env.POLLEN_TWIN_URL){
  const python=cwd+'robotics/.venv/bin/python';
  if(!existsSync(python))throw Error('Install the Python warehouse runtime first. See Run locally in README.md.');
  const port=process.env.POLLEN_TWIN_PORT||'18455';
  start(python,['-m','robotics.viewer.server'],{
    ...process.env,POLLEN_TWIN_HOST:'127.0.0.1',POLLEN_TWIN_PORT:port,
    ...(process.env.POLLEN_OFFLINE==='1'?{POLLEN_RECORD:'0'}:{})
  });
  process.env.POLLEN_TWIN_URL='http://127.0.0.1:'+port;
  const deadline=Date.now()+30000;
  while(!stopping){
    try{
      const response=await fetch(process.env.POLLEN_TWIN_URL+'/api/snapshot',{signal:AbortSignal.timeout(2000)});
      const {meta}=await response.json();
      if(meta.trucks.length===3&&meta.trucks.every(truck=>truck.ready))break;
      console.error('Warehouse models unavailable. Check the six ONNX files in the checkpoints directory.');
      stop(1);
    }catch{
      if(Date.now()>=deadline){console.error('Warehouse did not start.');stop(1)}
      else await delay(200);
    }
  }
}
if(!stopping)start(process.execPath,['caretaker/server.mjs']);

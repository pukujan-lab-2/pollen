// A disconnect normally retries in place. A gateway error during a restart
// can instead leave EventSource permanently CLOSED, with the old shift visible.
export function subscribe(url,{snapshot,message,offline},Source=EventSource){
  let source,retry,delay=1000;
  function connect(){
    source=new Source(url);
    if(snapshot)source.addEventListener('snapshot',snapshot);
    source.onmessage=message;
    source.onopen=()=>{delay=1000};
    source.onerror=()=>{
      offline();
      if(source.readyState!==Source.CLOSED)return;
      source.onerror=null;
      retry=setTimeout(connect,delay);
      delay=Math.min(15000,delay*2);
    };
  }
  connect();
  return ()=>{
    clearTimeout(retry);
    source.onerror=null;
    source.close();
  };
}

// Compare immutable wire snapshots. Arrays (paths, recipes, artwork) are
// replaced as units. A null clears an optional field that disappeared.
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export function changes(before,after){
  if(before===after)return;
  if(Array.isArray(after)&&JSON.stringify(before)===JSON.stringify(after))return;
  if(!record(before)||!record(after))return after;
  const patch={};
  for(const key of Object.keys(after)){
    const d=changes(before[key],after[key]);
    if(d!==undefined)patch[key]=d;
  }
  for(const key of Object.keys(before))if(!Object.hasOwn(after,key))patch[key]=null;
  if(Object.keys(patch).length)return patch;
}
// Copy changed branches so frames already in the animation buffer stay intact.
export function mergeFrame(base,patch){
  if(!record(base)||!record(patch))return patch;
  const next={...base};
  for(const [key,value] of Object.entries(patch))next[key]=mergeFrame(base[key],value);
  return next;
}
// Retired 3D clients assume eight obstacles. Keep them out of view until reload.
const legacyFrame=state=>event({...state,traps:Array(8).fill([0,-300]),cooldown:0,
  stage:['printing','collecting','discard'].includes(state.stage)?'work':state.stage,
  sleeping:false,speech:'Refresh to see the new warehouse and chat bubbles.'});
const event=value=>'data: '+JSON.stringify(value)+'\n\n';
export function feed(snapshot){
  const clients=new Set();
  let last,full,legacy,serial=0;
  function publish(){
    if(!clients.size)return;
    // Detach nested state from the mutable simulator exactly once per update.
    const state={...snapshot(),frame:++serial};
    const current=JSON.parse(JSON.stringify({...state,move:compressMove(state.move)}));
    const delta=last?event({delta:changes(last,current)}):null;
    full=event(current);last=current;legacy=null;
    for(const c of clients){
      if(c.res.writableLength>64000){c.reset=true;continue}
      if(!c.compact){
        if(!c.warned||serial%15===0)c.res.write(legacy??=legacyFrame(state));
        c.warned=true;
      }
      else c.res.write(c.reset||!delta?full:delta);
      c.reset=false;
    }
  }
  function join(res,compact){
    const c={res,compact};clients.add(c);
    res.on('close',()=>{clients.delete(c);if(!clients.size)last=full=null});
    // A new viewer never triggers writes to existing viewers.
    if(!full)publish();
    else if(compact)res.write(full);
    else {res.write(legacy??=legacyFrame({...snapshot(),frame:serial}));c.warned=true}
  }
  return {publish,join,get viewers(){return clients.size}};
}

// The server still steps on every tile. Only send straight-line endpoints
// and turns. Index and spent are authoritative progress at the last heartbeat.
export function compressMove(m){
  if(!m)return m;
  const {path,...move}=m;
  const turns=path.filter(([x,z],i)=>!i||i===path.length-1||
    x*2!==path[i-1][0]+path[i+1][0]||z*2!==path[i-1][1]+path[i+1][1]);
  return {...move,turns};
}

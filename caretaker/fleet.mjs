import http from 'node:http';
import {orderBox,receiveBox,storeBox} from './garden.mjs';
import {updateShipment} from './world.mjs';

// Only the greenhouse server can submit orders. A disconnected viewer or
// restarted process can poll the same ticket without creating a second box.
export function dispatcher(origin,s,save,broadcast){
  let pending=false,next=0;
  return async function poll(){
    if(pending)return;
    if(storeBox(s)||orderBox(s)){save();broadcast()}
    const lift=s.lift??s.garden?.ticket;
    if(!lift?.order||lift.receipt||Date.now()<next)return;
    pending=true;
    const {order,part}=lift;
    let shipment;
    try{
      const result=await fetch(new URL('/internal/supply',origin),{
        method:'POST',headers:{'Content-Type':'application/json','X-Pollen':'supply'},
        body:JSON.stringify({order,part}),signal:AbortSignal.timeout(4000),redirect:'error'
      });
      if(result.ok)shipment=await result.json();
    }catch{/* Keep the ticket and retry, never synthesize a receipt. */}
    finally{pending=false;next=Date.now()+(shipment?500:2000)}
    if(s.lift===lift?updateShipment(s,shipment):s.garden?.ticket===lift&&receiveBox(s,shipment)){
      save();broadcast();
    }
  };
}

// Do not forward browser credentials, arbitrary paths or the order endpoint.
const visible=new Map([
  ['/fleet.js','/app.js'],['/fleet.css','/style.css'],
  ...['events','floor','snapshot','rotations','failures','comparison','recording'].map(name=>['/api/'+name,'/api/'+name])
]);
export function warehouseRequest(origin,req,res,path){
  const kick=req.method==='POST'&&path==='/api/disturbance';
  const route=kick?path:req.method==='GET'&&visible.get(path);
  if(!route)return false;
  if(kick&&(req.headers['content-type']!=='application/json'||!(Number(req.headers['content-length'])<=4096))){
    res.writeHead(400);res.end();return true;
  }
  const headers=kick?{'Content-Type':'application/json','Content-Length':req.headers['content-length']}:
    {'Accept-Encoding':req.headers['accept-encoding']??'identity'};
  const upstream=http.request(new URL(route,origin),{method:req.method,headers},reply=>{
    const out={'Cache-Control':'no-store','X-Accel-Buffering':'no'};
    for(const key of ['content-type','content-encoding','vary'])if(reply.headers[key])out[key]=reply.headers[key];
    res.writeHead(reply.statusCode,out);res.flushHeaders();
    reply.on('error',()=>res.destroy());
    reply.pipe(res);
  });
  res.on('close',()=>upstream.destroy());
  upstream.setTimeout(15000,()=>upstream.destroy());
  upstream.on('error',()=>{
    if(res.headersSent)return res.destroy();
    res.writeHead(503,{'Content-Type':'text/plain','Cache-Control':'no-store'});
    res.end('Warehouse offline. Pip will keep waiting for a confirmed delivery.');
  });
  if(kick)req.pipe(upstream);else upstream.end();
  return true;
}

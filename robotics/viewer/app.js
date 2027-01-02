// This entry mounts the observer on the same Pollen /forklift markup.
// It has no private game loop, scenario selection or drive commands.
import {T,V,pi} from '../../src/kit.js';
import {mountIcons,icon} from '../../caretaker/icons.js';
import {tour} from '../../caretaker/tour.js';
import {effects} from '../../caretaker/effects.mjs';
import {gestures} from '../../caretaker/camera.js';
import {subscribe} from '../../caretaker/stream.mjs';
import {hall,fleetColors,observerFrame,interpolate} from '../../caretaker/hall.js';
import {parts} from '../../caretaker/grid.mjs';
import {sensorCharts} from './charts.js';
import {comparison} from './comparison.js';
import report from './report.html';

const $=id=>document.getElementById(id);
const write=(el,s)=>{if(el.textContent!==s)el.textContent=s};
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
const clock=s=>[Math.floor(s/60),Math.floor(s%60)].map(n=>String(n).padStart(2,'0')).join(':');
const pressed=(el,on)=>el.setAttribute('aria-pressed',on);
const grid=$('roomsGrid'),stage=$('stage'),summary=$('trialSummary');
const directions=[...document.querySelectorAll('[data-direction]')];
const focusNames={truck:'Forklift',flag:'Flagger',sweep:'Sweeper',orb:'Ball',all:'Whole floor'};
let followSupply=location.hash==='#pip';
let selected=0,focus='truck',cab=false,direction=0,labels=false;
let previous,current,arrived=0,live=false,noticeTimeout;
let charts,compare;
let yaw,tilt,zoom,panX,panZ;
let cameraCenter=null,rect;
const mobile=matchMedia('(max-width:760px)');
function notice(s){
  clearTimeout(noticeTimeout);
  write($('notice'),s);
  noticeTimeout=setTimeout(()=>write($('notice'),''),3000);
}
function showReport(open){
  summary.hidden=!open;
  $('replay').classList.toggle('reading',open);
  $('reportToggle').setAttribute('aria-expanded',open);
  if(open&&current){charts.paint(current.meta,selected);compare(current.meta,selected)}
}
function syncCamera(){
  pressed($('forkCam'),cab);
  $('objectBoxes').classList.toggle('overhead',!cab);
  write($('forkCam').querySelector('span'),cab?'Overhead':'Fork view');
  directions.forEach(b=>pressed(b,cab&&+b.dataset.direction===direction));
  for(const b of $('followList').children)pressed(b,!cab&&focus===b.dataset.focus);
  write($('cameraName'),cab?directions.find(b=>+b.dataset.direction===direction).textContent:
    focus==='all'?'Overview':'Overhead');
  write($('cameraTarget'),cab||focus==='truck'||focus==='all'?'':focusNames[focus]);
  for(const [i,b] of [...$('truckSelect').querySelectorAll('button')].entries())pressed(b,i===selected);
  $('truckName').style.color=fleetColors[selected];
  pressed($('trackObjects'),labels);
}
function recenter(target){
  focus=target;cab=false;
  panX=panZ=0;
  yaw=focus==='all'?0:mobile.matches?-1.09:focus==='sweep'?-1.02:-.64;
  tilt=focus==='all'?1.51:mobile.matches?.8:.68;
  zoom=1;cameraCenter=null;
  syncCamera();
}
function mount(){
  document.body.classList.add('forkReplay');
  // The standalone observer has no greenhouse route.
  const lab=document.querySelector('#aboutPollen a[href="/"]');
  $('backToLab').hidden=!lab;
  $('aboutToggle').remove();$('aboutPollen').remove();$('levels').remove();
  $('actions').insertBefore($('sound'),$('tourButton'));
  $('replay').hidden=$('truckHUD').hidden=$('forkCam').hidden=false;
  $('walkStatus').hidden=$('pathKey').hidden=$('gripIcon').hidden=true;
  const home=document.querySelector('.brand');
  home.title='Center on the forklift';home.setAttribute('aria-label','Pollen · Center on the forklift');
  home.onclick=()=>recenter('truck');
  grid.classList.add('single');
  grid.setAttribute('aria-label','Warehouse camera');
  grid.append(stage);
  stage.setAttribute('aria-label','Live warehouse. Drag to orbit, pinch to zoom or swipe to pan.');
  grid.insertAdjacentHTML('beforeend','<div class="simPane" data-outcome="best">'+
    '<div class="cameraTitle"><strong id="cameraTarget"></strong><b id="cameraName"></b></div>'+
    '<div class="routeRead"><span id="speed"></span><span id="load"></span></div></div>');
  const fleet=document.createElement('div');
  fleet.id='truckSelect';fleet.setAttribute('role','group');fleet.setAttribute('aria-label','Select forklift');
  fleet.innerHTML='<span>Truck</span>';
  fleetColors.forEach((color,i)=>{
    const button=document.createElement('button');
    button.textContent=String(i+1);button.dataset.truck=i+1;
    button.style.setProperty('--paint',color);
    button.title='Follow truck '+(i+1)+' · '+['Receiving','Putaway','Dispatch','Garden'][i];button.setAttribute('aria-label',button.title);
    button.onclick=()=>{
      followSupply=false;selected=i;
      if(!cab)recenter('truck');
      else{focus='truck';cameraCenter=null;panX=panZ=0;syncCamera()}
      if(current)reportFrame(current);
    };
    fleet.append(button);
  });
  $('cameraStrip').before(fleet);
  $('trialRows').remove();$('ballReport').remove();$('sensorTabs').remove();
  $('reading').innerHTML=report;
  charts=sensorCharts();
  compare=comparison();
  $('simStatus').insertAdjacentHTML('beforeend','<span id="contactCount" role="status" title="People in contact with a forklift or its load this shift"></span>');
  const title='Sensor report';
  summary.setAttribute('aria-label',title);
  write(summary.querySelector('h2'),title);
  $('dismissReport').setAttribute('aria-label','Close sensor report');
  $('reportToggle').title=title;
  write($('reportToggle').querySelector('span'),title);
  $('reportToggle').onclick=()=>{
    showReport(summary.hidden);
    if(!summary.hidden&&current?.meta.failures.count)summary.scrollTop=0;
  };
  $('dismissReport').onclick=()=>{showReport(false);$('reportToggle').focus({preventScroll:true})};
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!summary.hidden&&!document.querySelector(':popover-open,dialog[open]')){
      $('dismissReport').click();
    }
  });
  showReport(!mobile.matches);
  mobile.addEventListener('change',()=>showReport(!mobile.matches));

  $('allTrials').remove();$('changeLayout').remove();$('editFloor').remove();
  const follow=document.createElement('button'),list=document.createElement('div');
  follow.id='followCamera';follow.title='Choose what to follow';
  follow.innerHTML='<i data-icon="center"></i><span>Follow</span>';
  list.id='followList';list.className='glass';list.popover='auto';
  list.setAttribute('role','group');list.setAttribute('aria-label','Follow with overhead camera');
  $('dropBall').before(follow);$('lab').append(list);
  follow.popoverTargetElement=list;
  for(const [key,label] of Object.entries(focusNames)){
    const b=document.createElement('button');b.dataset.focus=key;b.textContent=label;
    b.onclick=()=>{recenter(key);list.hidePopover()};
    list.append(b);
  }
  list.addEventListener('beforetoggle',e=>{
    if(e.newState==='open'){
      const box=follow.getBoundingClientRect();
      list.style.bottom=(innerHeight-box.top+13)+'px';
      list.style.left=clamp(box.x+box.width/2-75,12,innerWidth-170)+'px';
    }
  });
  $('forkCam').onclick=()=>{cab=!cab;syncCamera()};
  directions.forEach(b=>b.onclick=()=>{direction=+b.dataset.direction;cab=true;syncCamera()});
  const map=$('miniMap');
  map.setAttribute('role','button');map.tabIndex=0;
  map.setAttribute('aria-label','Enlarge warehouse map');
  map.setAttribute('aria-expanded','false');
  map.onclick=()=>{
    const enlarged=map.getAttribute('aria-expanded')!=='true';
    map.setAttribute('aria-expanded',enlarged);
    map.setAttribute('aria-label',enlarged?'Shrink warehouse map':'Enlarge warehouse map');
  };
  map.onkeydown=e=>{
    if(['Enter',' '].includes(e.key)||e.key==='Escape'&&map.getAttribute('aria-expanded')==='true'){
      e.preventDefault();map.click();
    }
  };
  $('trackObjects').querySelector('[data-icon]').dataset.icon='tag';
  $('trackObjects').title='Show the planned route, object names and distances';
  $('trackObjects').onclick=()=>{labels=!labels;syncCamera()};
  const flick=$('dropBall');
  flick.removeAttribute('aria-pressed');flick.title='Flick the ball in the shared warehouse';
  write(flick.querySelector('span'),'Flick ball');
  flick.disabled=true;
  flick.onclick=()=>disturb(flick,'ball_flick');
  $('pushCarton').onclick=()=>disturb($('pushCarton'),'carton_push');
  tour(true,null,[
    ['One warehouse','Four trucks handle receiving, storage, shipping and garden deliveries. Pick a truck to see its work order and sensors.','route'],
    ['Ride along','Pick a direction to look out from the cab. Follow lets you watch the flagger, sweeper or ball without changing the run.'],
    ['Watch the gap','See how the truck checks clearance on all sides. The JEPA trucks compare three actions for the next two seconds. A separate guard can brake any truck.']
  ]);
  mountIcons();
  recenter('truck');
  write($('taskLine'),'Connecting to the warehouse…');
  $('lab').classList.add('loaded');
}

async function disturb(button,kind){
  if(!live||!current)return;
  button.disabled=true;
  const [x,y]=current.positions.ball;
  const impulse=kind==='ball_flick'?
    {target_handle:'ball-1',direction:[x<22?.48:-.48,y>0?-1:1,.26],impulse_ns:2.4}:
    {target_handle:current.meta.trucks[selected].cargo,direction:[0,1,0],force_n:40,duration_s:.2};
  try{
    const response=await fetch('/api/disturbance',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({version:'v1',type:'DisturbanceRequestV1',kind,...impulse,epoch:current.epoch,
        nonce:crypto.randomUUID(),expiry_ns:current.ns+2e9})});
    const receipt=await response.json();
    if(!response.ok||receipt.status!=='accepted')notice(receipt.reason||'That push did not go through.');
    else notice(kind==='ball_flick'?'Ball flicked.':'Carton pushed.');
  }catch{notice('Connection lost. The push was not confirmed.')}
  finally{setTimeout(()=>button.disabled=!live,300)}
}

function reportContacts({count,latest:hit,write_failed},t){
  const label=count===1?'1 contact':count+' contacts';
  write($('contactCount'),label);
  $('contactReport').hidden=!hit;
  $('reportToggle').toggleAttribute('data-contact',!!hit);
  $('contactCount').toggleAttribute('data-contact',!!hit);
  if(!hit)return '';
  const at=hit.sim_ns/1e9,truck='Truck '+hit.truck;
  const range=x=>x==null?'unavailable':x.toFixed(1)+' m';
  const brake=hit.brake_demand>0?'Brakes on':'Brakes off';
  const side=hit.side[0].toUpperCase()+hit.side.slice(1);
  const part=hit.carried_load?'Load ('+hit.side+')':hit.side==='rear'||hit.side==='front'?
    side+' LiDAR '+range(hit[hit.side+'_m']):side+' of truck';
  write($('lastContact'),truck+' · '+hit.role+' contact');
  const movement=hit.point_speed_mps==null?'':(hit.carried_load?'Load':'Truck')+(hit.point_speed_mps>=.05?
    ' moving at '+hit.point_speed_mps.toFixed(2)+' m/s':' stationary');
  write($('contactInfo'),[clock(at),hit.controller,movement,part,brake].filter(Boolean).join(' · '));
  $('saveWarning').hidden=!write_failed;
  const sideGap=hit.surround;
  write($('contactScan'),(sideGap?.gap_m!=null?'360° gap '+range(sideGap.gap_m)+' · '+sideGap.nearest_bearing+'. ':'')+
    'Last scan · front '+range(hit.front_m)+' / rear '+range(hit.rear_m));
  const predictions=Object.entries(hit.forecast_front_m).map(([name,x])=>name+' — '+range(x));
  write($('contactForecast'),predictions.length?'Front forecasts 1 s earlier\n'+predictions.join('   ·   '):'No matching forecast yet.');
  write($('downloadContacts'),count>50?'Save last 50':'Save log');
  return t-at<5?truck+' made contact with a person.':'';
}

const rackCode=slot=>(slot<=4?'A':'B')+'0'+(1+(slot-1)%4);
let inventoryStamp;
function workOrders(ops){
  const ledger=$('stockLedger');
  ledger.hidden=!ops;
  if(!ops)return;
  const {tasks,inbound,racks,moves,totals}=ops,task=tasks[selected],job=task.job;
  const cargo=job?job.qty+' × '+job.part+(job.slot?' · '+rackCode(job.slot):''):'';
  write($('workOrder'),ops.error?'Waiting to save inventory':job?
    task.state+' · '+cargo+' · Lot '+job.batch:task.state);
  if(!ledger.open)return;
  const stamp=JSON.stringify([tasks,totals,ops.error]);
  if(stamp===inventoryStamp)return;
  inventoryStamp=stamp;
  write($('stockSummary'),racks.length+' / '+ops.slots+' slots · '+totals[2]+' shipped · '+totals[3]+' to garden');
  const count=(rows,p)=>rows.reduce((sum,b)=>sum+(b?.part===p?b.qty:0),0);
  const reserved=tasks.slice(2).map(t=>t.job);
  $('materialCounts').replaceChildren(...parts.map(p=>{
    const tr=document.createElement('tr');
    for(const value of [p,count(inbound,p),count(racks,p),count(reserved,p)]){
      const td=document.createElement('td');td.textContent=value;tr.append(td);
    }
    return tr;
  }));
  write($('stockNote'),'Reserved boxes count toward rack stock until unloading finishes.');
  const line=(title,detail)=>{
    const li=document.createElement('li'),label=document.createElement('strong');
    label.textContent=title;li.append(label,document.createTextNode(detail));return li;
  };
  $('assignments').replaceChildren(...tasks.map(({role,state,job},i)=>
    line((i+1)+' · '+role,job?job.part+' · '+state:state)));
  $('posted').replaceChildren(...(moves.length?moves.slice(0,6).map(m=>line(m.role+' · Lot '+m.batch,
    m.qty+' × '+m.part+(m.slot?' · '+rackCode(m.slot):''))):[line('No transfers yet','')]));
}
function reportFrame(frame){
  const {meta,t}=frame,m={...meta,...meta.trucks[selected]};
  const recent=m.incidents[0],front=m.forecasts;
  const route=m.returning?m.drop+' → '+m.pickup:m.pickup+' → '+m.drop;
  const alert=reportContacts(m.failures,t);
  const job=meta.shipment,task=meta.operations?.tasks[selected];
  workOrders(meta.operations);
  const delivery=job&&job.phase!=='ready'&&job.truck===selected+1?
    'Pip · '+job.part+(job.truck?' · Truck '+job.truck+' · '+job.phase:' · Waiting for pickup'):'';
  write($('taskLine'),alert||delivery||(recent&&t-recent.at<4.5?recent.text:m.summary));
  write($('simClock'),'Live · '+clock(t));
  write($('bayLabel'),route);
  write($('truckName'),'Truck '+(selected+1)+' · '+(task?task.role+' · ':'')+route);
  if(!summary.hidden){charts.paint(meta,selected);compare(meta,selected)}
  write($('ultrasound'),m.ultrasound_m.toFixed(2)+' m');
  write($('detours'),String(m.detours));
  write($('lightReading'),Math.round(m.brightness)+' / 255');
  write($('scanner'),m.scan_code??'—');
  write($('fleetCount'),String(m.fleet_deliveries));
  write($('picked'),String(m.floor_pickups));
  const speed=Math.abs(m.speed_mps);
  write($('speed'),(speed<.04?0:speed).toFixed(1)+' m/s');
  write($('load'),task?task.role+' · '+(task.job?task.job.part:task.state):m.forklift_carrying?'Pallet on forks':'Empty forks');
  write($('reason'),m.summary);
  write($('height'),m.fork_height.toFixed(2)+' m');
  const state=m.guard==='latched_fault'?'Stopped':m.guard==='routine_yield'?(speed<.04?'Brake held':'Braking'):m.waiting?'Waiting':'Clear';
  write($('guardState'),state);$('guardState').toggleAttribute('data-hold',m.guard!=='clear'||m.waiting);
  write($('delivered'),String(m.deliveries));
  write($('armState'),Math.max(0,m.barrier_m).toFixed(2)+' m');
  write($('brushState'),m.brush_gap_m==null?'Patrol':m.brush_gap_m<1.1?'Sweeping':m.brush_gap_m.toFixed(1)+' m to glass');
  write($('flagState'),{red:'Red',amber:'Amber',off:'Off'}[m.flagger_beacon]);
  $('predictions').hidden=!Object.keys(front).length;
  for(const [id,model] of [['dots','JEPA Dots 2'],['hierarchy','H-JEPA']]){
    $(id).parentElement.hidden=front[model]==null;
    if(front[model]!=null){
      write($(id),front[model].toFixed(1)+' m');
      $(id).toggleAttribute('data-near',front[model]<2.23);
      const score=m.forecast_errors[model],error=$(id+'Error');
      write(error,score?'Avg. error '+score.mae_m.toFixed(1)+' m':'Waiting for scan');
      error.title=score?'Mean absolute error over '+score.n+' forecasts this shift':'';
    }
  }
  write($('hazardArea'),m.hazard_area_m2.toFixed(2)+' m²');
  write($('clearedArea'),m.hazard_cleared_m2.toFixed(2)+' m²');
  const log=$('incidents'),stamp=String(recent?.at);
  if(log.dataset.last!==stamp){
    log.dataset.last=stamp;
    log.replaceChildren(...m.incidents.map(item=>{
      const li=document.createElement('li'),time=document.createElement('time');
      time.textContent=clock(item.at);li.append(time,item.text);return li;
    }));
  }
}

function connected(on){
  if(live===on&&$('simClock').textContent)return;
  live=on;
  $('simClock').toggleAttribute('data-offline',!on);
  $('dropBall').disabled=$('pushCarton').disabled=!on;
  if(!on){
    write($('taskLine'),'Reconnecting to the warehouse…');
    write($('simClock'),'Offline');
  }
}
function receive({observer:o,meta,history}){
  const snapshot=o.type==='ViewSnapshotV1';
  if(!snapshot&&current&&o.sim_ns<=current.ns)return;
  const garden=meta.operations?3:(meta.shipment?.truck??1)-1;
  if(followSupply&&selected!==garden){
    selected=garden;
    recenter('truck');
  }
  charts.receive({meta,history});
  previous=snapshot?null:current;
  current=observerFrame({observer:o,meta});
  arrived=performance.now();
  connected(true);
  reportFrame(current);
}
function start(){
  mount();
  const sound=effects($('sound'),icon,notice);
  const gl=new T.WebGLRenderer({canvas:stage,antialias:true,alpha:true});
  const scene=new T.Scene(),sun=new T.DirectionalLight(0xfff8e4,2.38);
  const sky=new T.HemisphereLight(0xcee6ff,0x697ca1,1.68);
  gl.shadowMap.enabled=true;
  gl.shadowMap.type=T.PCFShadowMap;
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-14,right:14,top:14,bottom:-14,near:1,far:50});
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.normalBias=.027;sun.shadow.bias=-.0004;
  const lights=new T.SpotLight(0xffe9ba,24,14,.67,.52);
  scene.add(sun,sun.target,sky,lights,lights.target);
  scene.fog=new T.FogExp2(0x637f92,0);
  let world;
  const overhead=new T.PerspectiveCamera(42,1,.08,400),seat=new T.PerspectiveCamera(77,1,.04,90);
  function resize(){
    const {clientWidth:w,clientHeight:h}=grid;
    rect={width:Math.max(w,1),height:Math.max(h,1)};
    gl.setPixelRatio(Math.min(1.7,devicePixelRatio,Math.sqrt(1900000/(rect.width*rect.height))));
    gl.setSize(rect.width,rect.height,false);
  }
  new ResizeObserver(resize).observe(grid);resize();
  gestures(grid,{
    slide(dx,dy){
      if(cab)return;
      const scale=(rect.worldHeight??12)/rect.height;
      const a=Math.cos(yaw),b=Math.sin(yaw),depth=-dy/Math.sin(tilt);
      panX=clamp(panX+(-a*dx+b*depth)*scale,-60,60);
      panZ=clamp(panZ+(b*dx+a*depth)*scale,-22,22);
    },
    orbit(dx,dy){if(!cab){yaw-=dx*.007;tilt=clamp(tilt+dy*.007,.32,1.54)}},
    scale(r){if(!cab)zoom=clamp(zoom*r,.35,3.6)}
  });
  function cameraFor(){
    const aspect=rect.width/rect.height,p=world.pose;
    if(cab){
      seat.aspect=aspect;seat.fov=aspect<1?89:77;seat.updateProjectionMatrix();
      const a=Math.sin(p.yaw+direction*pi/2),b=Math.cos(p.yaw+direction*pi/2);
      seat.position.set(p.x+a*.24,2.53+p.heave,p.z+b*.24);
      seat.lookAt(p.x+a*3.8,.84-p.pitch*3+(direction===0?Math.max(0,p.h-1)*.72:0),p.z+b*3.8);seat.updateMatrixWorld();return seat;
    }
    const wide=focus==='all',portrait=aspect<.9;
    const v=(wide?Math.max(46,67/aspect):Math.max(portrait?14:10.6,(portrait?8:14)/aspect))/(zoom*(wide||focus==='truck'?1:1.28));
    rect.worldHeight=v;
    const distance=v/(2*Math.tan(overhead.fov*pi/360));
    overhead.aspect=aspect;overhead.updateProjectionMatrix();
    const look=p.speed<-.08?-.55:(portrait?.8:1.38);
    const target=wide?V(28,.5,0):focus==='truck'?
      V(p.x+look*Math.sin(p.yaw),.82+Math.max(0,p.h-.62)*.52,p.z+look*Math.cos(p.yaw)):
      world[focus].position.clone();
    target.x=clamp(target.x+panX,0,56);target.z=clamp(target.z+panZ,-18,18);
    cameraCenter??=target.clone();
    cameraCenter.lerp(target,.12);
    overhead.position.setFromSphericalCoords(distance,pi/2-tilt,yaw).add(cameraCenter);
    overhead.lookAt(cameraCenter);overhead.updateMatrixWorld();return overhead;
  }
  subscribe('/api/events',{
    snapshot(event){
      const snapshot=JSON.parse(event.data);
      world??=hall(scene,snapshot.layout);
      receive(snapshot);
    },
    message(event){if(world)receive(JSON.parse(event.data))},
    offline(){connected(false)}
  });
  function animate(now){
    requestAnimationFrame(animate);
    if(!current)return;
    if(live&&now-arrived>3000)connected(false);
    const frame=interpolate(now,previous,current,arrived),m=frame.meta;
    world.paint(frame,labels,selected);
    const camera=cameraFor(),p=world.pose;
    const x=Math.sin(p.yaw),z=Math.cos(p.yaw);
    const center=cab?V(p.x,0,p.z):cameraCenter;
    sun.target.position.copy(center);
    sun.position.set(center.x-9,18,center.z+6);
    lights.position.set(p.x+1.99*x,1.28,p.z+1.99*z);
    lights.target.position.set(p.x+5*x,0,p.z+5*z);
    lights.intensity=2+(1-m.light_level)*44;
    sun.intensity=.25+2.13*m.light_level;sky.intensity=.31+1.37*m.light_level;
    scene.fog.density=m.smoke_density*(cab?.14:focus==='all'?.003:.037);
    world.cutaway(camera,cab||focus==='all'?null:cameraCenter,cab);
    gl.render(scene,camera);
    world.hud(camera,rect,world.pose,{},cab?direction:null,labels&&(cab||focus!=='all'));
    sound(now,camera,live?[{id:'warehouse',pose:world.pose,seat:cab}]:[]);
  }
  requestAnimationFrame(animate);
}
try{start()}catch(error){
  console.error(error);
  $('offline').hidden=false;
  write($('offline'),'The warehouse could not open. Check WebGL and reload.');
}

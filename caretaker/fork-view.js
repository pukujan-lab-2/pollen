import {truckHUD} from './truck-hud.js';
import {T,V,pi,group} from '../src/kit.js';
import {depot} from './warehouse.js';
import {playback,bays,trialSeconds,visibleRoutes} from './fulfillment.mjs';
import {gestures} from './camera.js';
import {floorEditor} from './floor-editor.js';
import {report,track,verdict,cm} from './trial-report.js';
const $=id=>document.getElementById(id);
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const write=(el,s)=>{if(el.textContent!==s)el.textContent=s};
const clock=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
const period=trialSeconds*1000;
const modelURL='/fork-model.js?v=aisle1';
const rowsFor=book=>book.runs.map(row=>({...row,bay:book.bay}));
function tile(grid,click){
  const el=document.createElement('button');
  el.className='simPane';el.innerHTML='<span class="cameraTitle"><strong></strong><b></b></span>'+
    '<span class="routeRead"><span></span><span></span></span><i></i>';
  el.onclick=click;
  grid.append(el);
  return {el,label:el.querySelector('strong'),status:el.querySelector('b'),
    read:el.querySelector('.routeRead').children,progress:el.querySelector('i')};
}
function message(page,editing){
  if(editing)return 'Drag the orange boxes across the striped aisle. The dashed line marks the old route.';
  const {book,comparison,loaded,selected,bay}=page;
  const best=book.best;
  if(comparison){
    const before=comparison.gap<0?'is blocked':comparison.gap<.16?'is too tight':'still fits';
    return 'Old path '+before+'. '+(best?'Route '+best+' now clears by '+cm(page.rows[best-1].trial.gap)+'.':'No safe route this time.');
  }
  if(loaded?.bay===bay)return 'Pip loaded route '+loaded.number+' into the warehouse forklift.';
  if(selected?.bay===bay)return 'Pip is taking route '+selected.number+' to the forklift.';
  return book.passed+' of 10 routes passed. '+(best?'Route '+best+' is fastest. Tap a room to follow it.':'The truck stays parked.');
}
// One scene, one renderer, four independently timed camera panels. The
// geometry, measurements and pickup motion are shared with the live lab.
export async function showReplay(){
  const grid=$('roomsGrid'),canvas=$('stage'),summary=$('trialSummary');
  $('replay').hidden=$('backToLab').hidden=false;
  document.querySelector('.brand').onclick=()=>location.assign('/');
  canvas.setAttribute('aria-label','JEPA warehouse trials. Choose a room to follow its forklift.');
  const gl=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  gl.setClearColor(0,0);gl.autoClear=false;
  const scene=new T.Scene(),sun=new T.DirectionalLight(0xfff8e4,2.38);
  sun.position.set(-4,11,5);
  scene.add(sun,new T.HemisphereLight(0xcee6ff,0x697ca1,1.68));
  const objects=[],draw=depot(group(scene),true,objects),hud=truckHUD(objects),overhead=new T.OrthographicCamera(-1,1,1,-1,.08,90);
  const cab=new T.PerspectiveCamera(72,1,.04,65),center=V(0,.9,-19.56);
  let direction=0,labels=true;
  let current,live,local,focus=0,inside=false,draft,estimate,origin,held,selectedAt=0;
  let yaw=.105,angle=.87,zoom=1,dim=true,skew=0,previous=0,readAt=0;
  const now=()=>performance.now()+skew;
  const panes=Array.from({length:4},(_,i)=>tile(grid,()=>{if(!focus&&panes[i].row)select(panes[i].row.trial.number)}));
  const editor=floorEditor(grid,scene);
  function resize(){
    const {clientWidth:w,clientHeight:h}=canvas;
    gl.setPixelRatio(Math.min(1.6,devicePixelRatio,Math.sqrt(1750000/(w*h))));gl.setSize(w,h,false);
    dim=true;
  }
  addEventListener('resize',resize);
  new ResizeObserver(()=>dim=true).observe(grid);resize();
  function reset(){
    yaw=.105;angle=.87;zoom=1;center.set(0,.9,-19.56);inside=false;
  }
  const movable=()=>focus&&!draft&&!inside;
  gestures(grid,{
    slide(dx,dy){
      if(!movable())return;
      const scale=(overhead.right-overhead.left)/grid.clientWidth;
      const a=Math.cos(yaw),b=Math.sin(yaw),depth=-dy/Math.sin(angle);
      center.x=clamp(center.x+(-a*dx+b*depth)*scale,-8,8);
      center.z=clamp(center.z+(b*dx+a*depth)*scale,-26,-12);
    },
    orbit(x,y){if(movable()){yaw-=.008*x;angle=clamp(angle+.007*y,.22,1.55)}},
    scale(r){if(movable())zoom=clamp(zoom*r,.72,3.5)}
  });
  function sync(){
    const editing=!!draft;
    $('truckHUD').hidden=$('allTrials').hidden=$('forkCam').hidden=!focus||editing;
    for(const btn of document.querySelectorAll('[data-direction]'))btn.setAttribute('aria-pressed',inside&&+btn.dataset.direction===direction);
    $('trackObjects').setAttribute('aria-pressed',labels);
    $('forkCam').setAttribute('aria-pressed',inside);
    $('forkCam').querySelector('span').textContent=inside?'Overhead':'Fork view';
    for(const id of ['changeLayout','editFloor','reportToggle'])$(id).hidden=editing;
    for(const id of ['blockRoute','cancelEdit','applyMove'])$(id).hidden=!editing;
    $('restoreLive').hidden=!local||editing;
    $('reportToggle').setAttribute('aria-expanded',!summary.hidden);
    grid.classList.toggle('single',!!focus);
    grid.classList.toggle('editing',editing);
    $('replay').classList.toggle('reading',!summary.hidden);
    $('replay').classList.toggle('private',!!local||editing);
    panes.forEach(({el},i)=>{
      el.hidden=!!focus&&i>0;el.tabIndex=focus?-1:0;
      el.style.pointerEvents=focus?'none':'';
    });
    dim=true;
    if(!current)return;
    if(!summary.hidden)report(current,focus,select);
    const part=bays.find(b=>b.bay===current.bay).part;
    write($('bayLabel'),part+' · Bay '+current.bay+' · '+current.rows[0].trial.height+' cm');
    write($('taskLine'),focus&&!draft&&!current.comparison&&!current.selected&&!current.loaded?
      'Route '+focus+' · '+verdict[current.rows[focus-1].reason]+'. Choose a camera to watch the replay.':message(current,draft));
    write($('blockRoute'),'Block route '+(current.book.best??focus));
  }
  function select(n){
    if(!current||draft)return;
    if(!focus){held=current;reset()}
    focus=n;selectedAt=now();sync();
  }
  function all(){
    summary.hidden=true;focus=0;held=null;reset();current=local??live;sync();
  }
  $('allTrials').onclick=all;
  $('forkCam').onclick=()=>{inside=!inside;direction=0;sync()};
  for(const btn of document.querySelectorAll('[data-direction]'))btn.onclick=()=>{
    inside=true;direction=+btn.dataset.direction;sync();
  };
  $('trackObjects').onclick=()=>{
    labels=!labels;$('trackObjects').setAttribute('aria-pressed',labels);
  };
  $('reportToggle').onclick=()=>{
    if(!current)return;
    summary.hidden=!summary.hidden;
    if(!focus)select(current.book.best??1);else sync();
    if(!summary.hidden)summary.scrollTop=0;
  };
  $('dismissReport').onclick=()=>{summary.hidden=true;sync();$('reportToggle').focus()};
  $('restoreLive').onclick=()=>{local=null;editor.finish();all();poll()};
  async function predict(layout,previous){
    const bay=current.bay;
    const engine=await import(modelURL);
    const book=engine.batch(layout,bay);
    const comparison=previous?{...engine.clearance(layout,previous.lane),previous}:null;
    const start=now()+(previous?0:4750);
    local={layout,book,bay,rows:rowsFor(book),start,comparison};
    editor.finish(previous?.lane);
    draft=null;all();
  }
  async function run(change){
    const button=change?$('changeLayout'):$('applyMove');
    button.disabled=true;
    try{
      if(change){
        const engine=await import(modelURL);
        await predict(engine.shiftFor(current.layout.epoch+1));
      }else await predict(draft,estimate);
    }catch(e){console.error(e);write($('taskLine'),'Couldn’t load the model. Try again.')}
    finally{button.disabled=false}
  }
  $('changeLayout').onclick=()=>{if(current)run(true)};
  $('editFloor').onclick=()=>{
    if(!current)return;
    origin=focus;summary.hidden=true;reset();
    select(current.book.best??1);
    estimate=current.rows[focus-1].trial;
    draft=editor.start(current.layout,estimate.lane);sync();
  };
  $('blockRoute').onclick=()=>editor.block(estimate.lane);
  $('applyMove').onclick=()=>run(false);
  function cancel(){
    editor.finish(local?.comparison?.previous.lane);draft=null;
    if(origin)select(origin);else all();
  }
  $('cancelEdit').onclick=cancel;
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||!$('introTour').hidden)return;
    if(draft)cancel();
    else if(!summary.hidden)$('dismissReport').click();
    else if(focus)all();
    else if(local)$('restoreLive').click();
  });
  let fetching=false,nextPoll;
  async function poll(){
    if(fetching)return;
    clearTimeout(nextPoll);
    fetching=true;
    try{
      if((document.hidden||local)&&live)return;
      const res=await fetch('/warehouse?since='+(live?.key??''),{signal:AbortSignal.timeout(6000)});
      if(!res.ok)throw Error('Warehouse unavailable');
      const data=await res.json();
      if(data.pending){write($('taskLine'),'Waiting for the forklift to park.');return}
      skew=data.now-performance.now();
      live=data.book?{...data,rows:rowsFor(data.book)}:{...live,...data};
      if(!local&&!held){
        const before=current;current=live;
        if(before?.key!==current.key||before?.selected?.number!==live.selected?.number||before?.loaded?.number!==live.loaded?.number)sync();
      }
      $('offline').hidden=true;
    }catch{$('offline').hidden=false}
    finally{
      fetching=false;
      const boundary=live?.start+period-now();
      const delay=boundary>0&&!local&&!document.hidden?clamp(boundary+40,150,3000):live?3000:1000;
      nextPoll=setTimeout(poll,delay);
    }
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
  function cameraFor(rect,pose){
    const aspect=rect.width/rect.height;
    if(inside){
      cab.aspect=aspect;cab.fov=aspect<1?89:77;cab.updateProjectionMatrix();
      const a=Math.sin(pose.yaw+direction*pi/2),b=Math.cos(pose.yaw+direction*pi/2);
      // Rigid mount just above the overhead guard. Keep the horizon steady
      // as the forks move, with the loaded carton below the line of sight.
      cab.position.set(pose.x+a*.24,2.53,pose.z+b*.24);
      cab.lookAt(pose.x+a*2.95,.43,pose.z+b*2.95);return cab;
    }
    const tilt=draft?1.3:angle,heading=draft?0:yaw;
    const phoneHUD=focus&&!draft&&rect.width<640;
    const v=Math.max(phoneHUD?22:17.7,(draft?18.6:20.2)/aspect)/(draft?1:zoom);
    const rise=phoneHUD?v*17/rect.height:0;
    overhead.top=v/2+rise;overhead.bottom=-v/2+rise;overhead.left=-aspect*v/2;overhead.right=aspect*v/2;
    overhead.updateProjectionMatrix();
    overhead.position.setFromSphericalCoords(36,pi/2-tilt,heading).add(center);
    overhead.lookAt(center);overhead.updateMatrixWorld();
    return overhead;
  }
  function render(t){
    requestAnimationFrame(render);
    if(document.hidden||!current||t<previous+32)return;
    previous=t;
    const wall=now(),page=current;
    if(dim){
      for(const pane of panes)pane.bounds=pane.el.getBoundingClientRect();
      dim=false;
    }
    const delta=wall-page.start;
    const loop=local?Math.floor(Math.max(0,delta)/period):0;
    const elapsed=draft?8:local&&!page.comparison?(delta+4750)/1000:local?8:(wall-(page.layout.changed??0))/1000;
    const step=draft?0:focus?(wall-selectedAt)%period:local&&delta>=0?delta%period:clamp(delta,0,period);
    const base=local?1+(loop%3)*4:page.group;
    const order=visibleRoutes(page.book.best,base,page.comparison?.previous.number);
    const remaining=Math.max(0,Math.ceil((page.nextAt-wall)/1000)*1000);
    const status=draft?'Your copy · Place boxes':local?'Your copy · 10 trials':held?'Replay · Route '+focus:
      elapsed<4.6?'Restocking…':remaining?'New layout in '+clock(remaining):'Waiting for the truck';
    write($('simClock'),status);
    gl.setScissorTest(false);gl.clear();gl.setScissorTest(true);
    for(let i=0;i<(focus?1:4);i++){
      const pane=panes[i],rect=pane.bounds;
      if(!rect.width||!rect.height)continue;
      const n=focus||order[i],row=page.rows[n-1],q=row.trial;
      pane.row=row;
      const {lift,time,pose}=playback(row,Math.max(0,step)/1000);
      draw(draft??page.layout,lift,time,pose,elapsed,inside);
      const camera=cameraFor(rect,pose);
      if(draft)editor.draw(camera,rect);
      const bottom=canvas.clientHeight-rect.bottom;
      gl.setViewport(rect.left,bottom,rect.width,rect.height);
      gl.setScissor(rect.left,bottom,rect.width,rect.height);gl.render(scene,camera);
      if(focus&&!draft)hud(camera,rect,pose,row,inside?direction:null,labels);
      const best=page.book.best===n;
      const label=draft?'Move boxes':inside?['Right','Front','Left','Rear'][direction+1]:best?'Fastest safe':verdict[row.reason];
      write(pane.label,'Route '+n);
      write(pane.status,elapsed<4.6?'Restocking':draft?label:best&&page.loaded?.bay===page.bay?'Pip loaded':label);
      const look=draft?'edit':best?'best':row.safe?'safe':'fail';
      if(pane.el.dataset.outcome!==look)pane.el.dataset.outcome=look;
      write(pane.read[0],draft?'Drag a ring to move a box':'JEPA · '+(q.predictedGap<0?'Collision':cm(q.predictedGap)+' gap'));
      write(pane.read[1],draft?'':'Check · '+(q.gap<0?'Blocked':cm(q.gap)+' gap'));
      pane.progress.style.transform='scaleX('+clamp(step/period,0,1)+')';
      if(!summary.hidden&&t-readAt>100){track(pose);readAt=t}
    }
  }
  sync();requestAnimationFrame(render);await poll();
}

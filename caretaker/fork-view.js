import {viewerCard,parcelTaps} from './parcel-view.js';
import {ballView,surfaceName} from './ball-view.js';
import {truckHUD} from './truck-hud.js';
import {T,V,pi,group} from '../src/kit.js';
import {depot} from './warehouse.js';
import {launchTrial,canPlace,privateDrive} from './reroute.mjs';
import {bays,trialSeconds,visibleRoutes} from './fulfillment.mjs';
import {gestures} from './camera.js';
import {floorEditor} from './floor-editor.js';
import {report,track,verdict,cm} from './trial-report.js';
const $=id=>document.getElementById(id);
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const write=(el,s)=>{if(el.textContent!==s)el.textContent=s};
const clock=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
const period=trialSeconds*1000;
const modelURL='/fork-model.js?v=sensors1';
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
function message(page){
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
export async function showReplay(sound){
  $('actions').insertBefore($('sound'),$('tourButton'));
  const grid=$('roomsGrid'),canvas=$('stage'),summary=$('trialSummary');
  $('replay').hidden=$('backToLab').hidden=false;
  document.querySelector('.brand').onclick=()=>location.assign('/');
  const gl=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  gl.setClearColor(0,0);gl.autoClear=false;
  const scene=new T.Scene(),sun=new T.DirectionalLight(0xfff8e4,2.38);
  sun.position.set(-4,11,5);
  scene.add(sun,new T.HemisphereLight(0xcee6ff,0x697ca1,1.68));
  const objects=[],draw=depot(group(scene),true,objects),orb=ballView(scene,objects,grid),hud=truckHUD(objects),overhead=new T.OrthographicCamera(-1,1,1,-1,.08,90);
  const cab=new T.PerspectiveCamera(72,1,.04,65),center=V(0,.9,-20.55);
  orb.stop();
  const title=document.querySelector('#mission h2');
  let game,air,practice,undo,initialCrates,editId;
  let direction=0,labels=true;
  let current,live,local,focus=0,inside=false,held,selectedAt=0;
  let engine,loading,editing=false,drive,frame,pending,deferred,lastChange=0,latest,cycle;
  let yaw=.105,angle=.87,zoom=1,dim=true,skew=0,previous=0,readAt=0;
  const now=()=>performance.now()+skew;
  const panes=Array.from({length:4},(_,i)=>tile(grid,()=>{if(!focus&&panes[i].row)select(panes[i].row.trial.number)}));
  const inspect=viewerCard();
  const editor=floorEditor(grid,scene,layout=>{
    if(!editor.gesture||editId!==editor.gesture){
      initialCrates=structuredClone((game?practice:current.layout).debris);editId=editor.gesture;
    }
    if(game){
      if(!game.edit(layout.debris)){
        write($('taskLine'),'Occupied. Move the box away from the truck, ball or inspector.');
        return false;
      }
      write($('taskLine'),'Boxes change the route and deflect the ball.');
      undo=initialCrates;$('undoCrate').hidden=false;
      return true;
    }
    if(!canPlace(frame,layout.debris)){
      pending=null;
      deferred=layout;
      write($('taskLine'),'Space occupied. The box will move once it clears.');
      return false;
    }
    deferred=null;
    undo=initialCrates;$('undoCrate').hidden=false;
    pending=layout;
    loadModel();
    return true;
  },(parcel,i)=>inspect(parcel,!!air?.signal.map.boxes.find(b=>b.i===i&&b.scan?.id===parcel.id)));
  function loadModel(){
    loading??=import(modelURL).then(m=>engine=m).catch(()=>{
      write($('taskLine'),'The model didn’t load. Tap Drop ball to retry.');loading=null;
    });
    return loading;
  }
  function resize(){
    const {clientWidth:w,clientHeight:h}=canvas;
    gl.setPixelRatio(Math.min(1.6,devicePixelRatio,Math.sqrt(1750000/(w*h))));gl.setSize(w,h,false);
    dim=true;
  }
  addEventListener('resize',resize);
  new ResizeObserver(()=>dim=true).observe(grid);resize();
  function reset(){
    yaw=.105;angle=.87;zoom=1;center.set(0,.9,-20.55);inside=false;
  }
  const movable=()=>focus&&!inside;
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
    $('truckHUD').hidden=$('allTrials').hidden=$('forkCam').hidden=!focus;
    $('floorTools').hidden=!focus||inside||!editing;
    $('editFloor').setAttribute('aria-expanded',!$('floorTools').hidden);
    if(!focus||inside)editor.hide();
    else if(current)editor.start(practice??pending??current.layout);
    $('undoCrate').hidden=!focus||inside||!undo;
    $('ballReport').hidden=$('sensorTabs').hidden=!game;
    $('reading').hidden=$('trialRows').hidden=!!game;
    canvas.setAttribute('aria-label',game?'Warehouse sensor run. Flick the ball to throw it.':'JEPA warehouse trials. Choose a room to follow its forklift.');
    $('dropBall').setAttribute('aria-pressed',!!game);
    $('dropBall').querySelector('span').textContent=game?'Drop again':'Drop ball';
    $('dropBall').title=game?'Drop the ball again near the inspector':'Start a private run with the ball';
    const label=game?'Sensor report':'Trial report';
    $('dismissReport').setAttribute('aria-label','Close '+label.toLowerCase());
    $('trialSummary').setAttribute('aria-label',label);
    $('trialSummary').querySelector('h2').textContent=label;
    $('reportToggle').querySelector('span').textContent=game?'Sensor report':'Trial report';
    $('reportToggle').title=game?'Sensor report':'Trial report';
    title.textContent=game?'Can the truck keep its load?':'JEPA simulation';
    $('pathKey').firstElementChild.textContent=game?'Ball in 3 s':'Inspector in 1 s';
    $('replay').classList.toggle('ballTest',!!game);
    for(const btn of document.querySelectorAll('[data-direction]'))btn.setAttribute('aria-pressed',inside&&+btn.dataset.direction===direction);
    $('trackObjects').setAttribute('aria-pressed',labels);
    $('forkCam').setAttribute('aria-pressed',inside);
    $('forkCam').querySelector('span').textContent=inside?'Overhead':'Fork view';
    $('restoreLive').hidden=!local&&!game;
    $('priorKey').hidden=!!game||!current?.comparison;
    $('reportToggle').setAttribute('aria-expanded',!summary.hidden);
    grid.classList.toggle('single',!!focus);
    grid.classList.toggle('editing',editing);
    $('replay').classList.toggle('reading',!summary.hidden);
    $('replay').classList.toggle('private',!!local||!!game);
    panes.forEach(({el},i)=>{
      el.hidden=!!focus&&i>0;el.tabIndex=focus?-1:0;
      el.style.pointerEvents=focus?'none':'';
    });
    dim=true;
    if(!current)return;
    if(game){
      write($('taskLine'),inside?'Yellow dots show the predicted bounce. Switch to Overhead to drop the ball.':
        editing?'Drag a box anywhere on the open floor. Even the inspector can change the route.':
        'Flick the ball to test the truck. Tap a box to see its QR code.');
      write($('bayLabel'),'Private run');
      return;
    }
    if(!summary.hidden)report(current,focus,select);
    const part=bays.find(b=>b.bay===current.bay).part;
    write($('bayLabel'),part+' · Bay '+current.bay+' · '+current.rows[0].trial.height+' cm');
    write($('taskLine'),editing&&!current.comparison?'Drag a box anywhere on the open floor. Changes stay in your browser.':
      focus&&!current.comparison&&!current.selected&&!current.loaded?
      'Route '+focus+' · '+verdict[current.rows[focus-1].reason]+'. '+(inside?'Choose a camera to look around.':'Drag a box to reroute. Pink ring = inspector in 1 s.'):message(current));
  }
  function start(){
    selectedAt=now();latest=performance.now();cycle=null;pending=deferred=null;
    drive=privateDrive(launchTrial(current,current.rows[focus-1],0));
    frame=drive.frame;
  }
  function select(n){
    if(!current)return;
    undo=null;
    if(!focus){held=current;reset()}
    focus=n;start();sync();loadModel();
  }
  function endTest(){
    game=air=practice=undo=editId=null;orb.stop();editor.previous(null);
  }
  function all(){
    endTest();
    summary.hidden=true;focus=0;held=null;drive=frame=pending=deferred=null;
    editing=false;reset();current=local??live;sync();
  }
  $('allTrials').onclick=all;
  async function startBall(){
    const btn=$('dropBall');
    if(!current||game||btn.disabled)return;
    btn.disabled=true;
    try{
      if(!await loadModel())return;
      const layout=pending??current.layout;
      held=current;drive=frame=pending=deferred=cycle=null;
      summary.hidden=true;editing=false;undo=null;reset();
      focus=current.book.best??1;editor.previous(null);
      game=engine.ballGame(layout,Math.floor(Math.random()*2147483647));
      air=game.frame();practice={...layout,debris:air.boxes};latest=performance.now();
      orb.start(game);sync();
    }finally{btn.disabled=false}
  }
  $('dropBall').onclick=()=>game?game.drop():startBall();
  $('undoCrate').onclick=()=>{
    if(!undo||!current)return;
    const next={...(game?practice:current.layout),debris:structuredClone(undo)};
    if(game){
      if(!game.edit(next.debris)){write($('taskLine'),'Space occupied. Try again once it clears.');return}
    }else{
      pending=deferred=null;
      if(canPlace(frame,next.debris))pending=next;
      else deferred=next;
      editor.start(next);loadModel();
    }
    undo=null;$('undoCrate').hidden=true;
  };
  $('forkCam').onclick=()=>{inside=!inside;direction=0;editing=false;sync()};
  for(const btn of document.querySelectorAll('[data-direction]'))btn.onclick=()=>{
    inside=true;direction=+btn.dataset.direction;editing=false;sync();
  };
  $('trackObjects').onclick=()=>{
    labels=!labels;$('trackObjects').setAttribute('aria-pressed',labels);
  };
  $('reportToggle').onclick=()=>{
    if(!current)return;
    summary.hidden=!summary.hidden;editing=false;
    if(!focus)select(current.book.best??1);else sync();
    if(!summary.hidden)summary.scrollTop=0;
  };
  $('dismissReport').onclick=()=>{summary.hidden=true;sync();$('reportToggle').focus()};
  $('impactDetails').addEventListener('toggle',({target})=>{
    if(target.open&&target.getBoundingClientRect().bottom>summary.getBoundingClientRect().bottom)
      target.scrollIntoView({block:'start'});
  });
  $('restoreLive').onclick=()=>{local=null;editor.previous(null);all();poll()};
  let gesture,original;
  function predict(layout){
    const bay=current.bay;
    if(!gesture||gesture!==editor.gesture)original=current.rows[focus-1].trial;
    gesture=editor.gesture;
    const previous=original;
    const book=engine.batch(layout,bay);
    const comparison={...engine.clearance(layout,previous.lane,previous.bend,previous),previous};
    local=current={layout,book,bay,rows:rowsFor(book),start:now(),comparison};
    editor.previous(previous);
    drive.change(book.best?current.rows[book.best-1]:null,layout.debris);
    frame=drive.frame;focus=book.best??focus;cycle=null;
    sync();
  }
  $('changeLayout').onclick=async()=>{
    if(!current)return;
    const btn=$('changeLayout');
    btn.disabled=true;
    try{
      if(!await loadModel())return;
      const bay=current.bay,layout=engine.shiftFor(current.layout.epoch+1),book=engine.batch(layout,bay);
      local={layout,book,bay,rows:rowsFor(book),start:now()+4750};
      const keepBall=!!game;
      all();
      if(keepBall)await startBall();
    }finally{btn.disabled=false}
  };
  $('editFloor').onclick=()=>{
    if(!current)return;
    editing=!editing||inside;summary.hidden=true;
    if(!focus)select(current.book.best??1);
    if(editing)reset();
    sync();
  };
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||$('parcelCard').matches(':popover-open')||!$('introTour').hidden||$('aboutPollen').classList.contains('open'))return;
    if(editing){editing=false;sync()}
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
        // Start on the first usable layout, including after a pending response.
        // Polling must never pull someone out of a replay they selected.
        if(!before&&location.hash!=='#trials')await startBall();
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
      cab.lookAt(pose.x+a*2.95,.43,pose.z+b*2.95);cab.updateMatrixWorld();return cab;
    }
    const tilt=angle,heading=yaw;
    const phoneHUD=focus&&rect.width<640;
    const v=Math.max(phoneHUD?23.2:19.3,20.2/aspect)/zoom;
    const rise=phoneHUD?v*17/rect.height:0;
    overhead.top=v/2+rise;overhead.bottom=-v/2+rise;overhead.left=-aspect*v/2;overhead.right=aspect*v/2;
    overhead.updateProjectionMatrix();
    overhead.position.setFromSphericalCoords(36,pi/2-tilt,heading).add(center);
    overhead.lookAt(center);overhead.updateMatrixWorld();
    return overhead;
  }
  parcelTaps(grid,objects,()=>focus&&panes[0].bounds&&{
    camera:inside?cab:overhead,rect:panes[0].bounds
  },(parcel,kind,warning)=>inspect(parcel,!!game&&(kind==='load'||!!air?.signal.map.boxes.find(b=>b.scan?.id===parcel.id)),warning),
    ()=>orb.skipDrop());
  function render(t){
    requestAnimationFrame(render);
    if(document.hidden||!current||t<previous+32)return;
    previous=t;
    const wall=now();
    if(game){
      const before=air.picked;
      air=game.step(Math.max(0,t-latest)/1000);latest=t;
      if(before!==air.picked){
        undo=initialCrates=null;$('undoCrate').hidden=true;
        editor.inventoryChanged();
      }
      air.pose.signal=air.signal;
      if(!inside&&!editor.gesture)editor.start(practice);
      write($('walkStatus'),air.signal.reason);
      const surface=surfaceName(air.grip);
      if($('gripLabel').textContent!==surface){
        write($('gripLabel'),surface);
        $('gripIcon').dataset.surface=surface;
      }
      $('walkStatus').classList.toggle('yielding',air.signal.drive===0);
    }
    if(drive){
      // Only the focused camera advances this private clock.
      if(cycle&&t>cycle&&!pending&&!deferred)start();
      frame=drive.step(clamp((t-latest)/1000,0,.2));latest=t;
      if(deferred&&canPlace(frame,deferred.debris)){pending=deferred;deferred=null}
      if(pending&&!canPlace(frame,pending.debris)){deferred=pending;pending=null}
      if(pending&&engine&&t-lastChange>90){
        const next=pending;pending=null;lastChange=t;predict(next);
      }
      const p=frame.pose;
      if(['ready','blocked','short','impact','retry'].includes(p.phase)&&!frame.p.hold&&!cycle)cycle=t+2500;
      if(deferred)write($('taskLine'),'Space occupied. The box will move once it clears.');
      else if(frame.p.hold)write($('taskLine'),'Aisle blocked. Move a box or undo your last change.');
      else if(frame.pending)write($('taskLine'),'New route checked. The truck will switch lanes on the next clear turn.');
      else if(!deferred&&current.comparison&&$('taskLine').textContent.startsWith('New route'))write($('taskLine'),message(current));
      if(editor.gesture&&!deferred){
        const o=(pending??current.layout).debris[editor.pick];
        if(o)write($('taskLine'),'Box '+(editor.pick+1)+' · X '+o.x.toFixed(1)+' m · Z '+o.z.toFixed(1)+' m · '+current.book.passed+'/10 clear');
      }else if($('taskLine').textContent.startsWith('Box '))write($('taskLine'),message(current));
      const walk=p.walk;
      const note=walk.reason==='guard'?'Safety stop':walk.rate===0?'Waiting for inspector':walk.rate<1?'Slowing for inspector':
        walk.worker.paused?'Inspector stopped':'Inspector walking';
      write($('walkStatus'),frame.p.hold?'Waiting for a gap':note+' · '+walk.distance.toFixed(1)+' m');
      $('walkStatus').classList.toggle('yielding',walk.rate<1);
    }
    const page=current;
    if(dim){
      for(const pane of panes)pane.bounds=pane.el.getBoundingClientRect();
      dim=false;
    }
    const delta=wall-page.start;
    const loop=local?Math.floor(Math.max(0,delta)/period):0;
    const elapsed=focus?8:local&&!page.comparison?(delta+4750)/1000:local?8:(wall-(page.layout.changed??0))/1000;
    const step=focus?wall-selectedAt:local&&delta>=0?delta%period:clamp(delta,0,period);
    const base=local?1+(loop%3)*4:page.group;
    const order=visibleRoutes(page.book.best,base,page.comparison?.previous.number);
    const remaining=Math.max(0,Math.ceil((page.nextAt-wall)/1000)*1000);
    const status=game?air.delivered+' delivered · '+air.returned+' shelved · '+air.spills+' spill'+(air.spills===1?'':'s'):local?'Your copy · '+page.book.passed+'/10 clear':held?'Route '+focus+' · '+frame.pose.walk.stops+' stops':
      elapsed<4.6?'Restocking…':remaining?'New layout in '+clock(remaining):'Waiting for the truck';
    write($('simClock'),status);
    const sources=[];
    gl.setScissorTest(false);gl.clear();gl.setScissorTest(true);
    for(let i=0;i<(focus?1:4);i++){
      const pane=panes[i],rect=pane.bounds;
      if(!rect.width||!rect.height)continue;
      const n=focus||order[i],row=page.rows[n-1],q=row.trial;
      pane.row=row;
      const {lift,time,pose}=game?air:focus?frame:launchTrial(page,row,Math.max(0,step)*.00155,page.layout.epoch);
      const cart=draw(practice??pending??page.layout,lift,time,pose,game?10:elapsed,inside);
      const camera=cameraFor(rect,pose);
      if(focus&&!inside)editor.draw(camera,rect);
      if(game)orb.draw(air,camera,rect,!summary.hidden,t);
      const viewport=focus?null:{center:(rect.left+rect.right)/canvas.clientWidth-1,width:rect.width/canvas.clientWidth,volume:.32};
      sources.push({id:game?'sensor':'route'+n,pose,viewport,seat:inside,cart});
      const bottom=canvas.clientHeight-rect.bottom;
      gl.setViewport(rect.left,bottom,rect.width,rect.height);
      gl.setScissor(rect.left,bottom,rect.width,rect.height);gl.render(scene,camera);
      if(focus)hud(camera,rect,pose,row,inside?direction:null,labels,editor.pick);
      if(game){
        write(pane.label,'Sensor run');
        write(pane.status,orb.caption(air));
        pane.el.dataset.outcome='best';
        const q=air.signal,n=q.path[9];
        write(pane.read[0],n?'In 1 s · '+n.y.toFixed(2)+' m high':q.loss?'No ball reading':'Measuring…');
        write(pane.read[1],q.path.length?'Ball · '+q.speed.toFixed(1)+' m/s':'');
        pane.progress.style.transform='scaleX('+Math.min(1,air.quiet/60)+')';
        continue;
      }
      const best=page.book.best===n;
      const label=!page.book.best?'Aisle blocked':inside?['Right','Front','Left','Rear'][direction+1]:best?'Fastest safe':verdict[row.reason];
      write(pane.label,frame?.pending?'Changing route':'Route '+n);
      write(pane.status,elapsed<4.6?'Restocking':best&&page.loaded?.bay===page.bay?'Pip loaded':label);
      const look=best?'best':row.safe?'safe':'fail';
      if(pane.el.dataset.outcome!==look)pane.el.dataset.outcome=look;
      write(pane.read[0],'JEPA · '+(q.predictedGap<0?'Collision':cm(q.predictedGap)+' gap'));
      write(pane.read[1],'Check · '+(q.gap<0?'Blocked':cm(q.gap)+' gap'));
      pane.progress.style.transform='scaleX('+clamp(focus?time/row.seconds:step/period,0,1)+')';
      if(!summary.hidden&&t-readAt>100){track(pose);readAt=t}
    }
    sound?.(t,inside?cab:overhead,sources);
  }
  if(location.hash!=='#trials')loadModel();
  sync();requestAnimationFrame(render);await poll();
  addEventListener('hashchange',()=>{
    if(location.hash==='#trials')all();
    else if(location.hash==='#ball')startBall();
  });
}

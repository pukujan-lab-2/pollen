import {suggestions} from "./suggestions.js";
import {createElement,CircleDot,Undo2,Shuffle,Eye,Video,LayoutGrid,RotateCcw,Move,Compass,ScanLine,Play,Map as MapIcon,Bot,NotebookTabs,CircleHelp,Focus,Plus,Minus,Boxes,ArrowRight,X,ArrowUpRight,Moon,FileChartColumn,Sprout,LoaderCircle,ChevronUp,Menu,Wrench,Volume2,VolumeX} from 'lucide';
import {tour} from './tour.js';
import {showReplay} from './fork-view.js';
import {view} from './view.js';
import {mergeFrame} from './stream.mjs';
import {motionBuffer} from './motion.mjs';
import {animate,draw} from './art.js';
const $=id=>document.getElementById(id);
const icons={shuffle:Shuffle,ball:CircleDot,undo:Undo2,eye:Eye,video:Video,grid:LayoutGrid,reset:RotateCcw,move:Move,tour:Compass,optics:ScanLine,play:Play,map:MapIcon,bot:Bot,notebook:NotebookTabs,help:CircleHelp,center:Focus,plus:Plus,minus:Minus,parts:Boxes,start:ArrowRight,arrow:ArrowUpRight,x:X,moon:Moon,report:FileChartColumn,plant:Sprout,loading:LoaderCircle,up:ChevronUp,menu:Menu,wrench:Wrench,volume:Volume2,muted:VolumeX};
const icon=(name,size=18)=>createElement(icons[name],{width:size,height:size,'stroke-width':1.9,'aria-hidden':'true'});
document.querySelectorAll('[data-icon]').forEach(e=>e.replaceWith(icon(e.dataset.icon)));
$('mark').innerHTML=Array.from({length:6},(_,i)=>`<path transform="rotate(${i*60},25,25)" fill="${['#85ffe0','#48eeb8','#56ffdb','#3cdbbf','#53edcc','#bcffdf'][i]}" d="M24 18C20 16 16 12 17 7Q18 2 24 2C30 2 33 8 29 14L26 18Q25 19 24 18Z"/>`).join('')+'<circle cx="25" cy="25" r="4" fill="white"/>';
const safe=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const txt=(id,t)=>{if($(id).textContent!==t)$(id).textContent=t};
const html=(id,t)=>{if($(id).cache!==t){$(id).cache=t;$(id).innerHTML=t}};
const clock=n=>[Math.floor(n/60)%24,Math.floor(n)%60].map(v=>String(v).padStart(2,'0')).join(':');
import {parts,colors,tools,rooms,formula,coord} from './grid.mjs';
import {labels} from './fulfillment.mjs';
import {dialogue} from './dialogue.js';
import {effects} from './effects.mjs';
import {journalUI} from './journal.js';
const sound=effects($('sound'),icon,notice);
const chosen=new Set();
const motion=motionBuffer();
let s,preview,camera,station=0,noticeTimer,showFix=true,submitting=false;
function notice(message){
  clearTimeout(noticeTimer);txt('notice',message);
  noticeTimer=setTimeout(()=>txt('notice',''),4200);
}
let dismissChoices=()=>{};
async function setup(){
  const info=await (await fetch('/setup')).json();preview=info.preview;
  const challenges=['Giant goldfish','Water leak','Escaped fireflies','Arctic wind','Hungry raccoon','Midnight blackout','Scorching sun'];
  const closeLists=[suggestions($('hazard'),challenges),suggestions($('remedy'),info.tools)];
  dismissChoices=()=>closeLists.forEach(close=>close());
  for(const p of info.parts){
    const el=document.createElement('button');el.type='button';el.textContent=p;
    el.setAttribute('aria-pressed','false');$('parts').append(el);
    el.onclick=()=>{
      if(chosen.has(p))chosen.delete(p);else if(chosen.size<4)chosen.add(p);
      el.setAttribute('aria-pressed',chosen.has(p));
      txt('choice',chosen.size?`${chosen.size} fixed part${chosen.size>1?'s':''}`:'Changes hourly');
      for(const b of $('parts').children)b.disabled=chosen.size===4&&!chosen.has(b.textContent);
    };
  }
  if(preview){$('hazard').value=preview.hazard;$('remedy').value=preview.remedy}
  const events=new EventSource('/events?v=4');
  events.onmessage=e=>{
    const previous=s;
    const packet=JSON.parse(e.data);
    s=packet.delta?mergeFrame(previous,packet.delta):packet;
    s.received=performance.now();$('offline').hidden=true;
    if(s.labAudience){
      txt('audienceCount',String(s.labAudience.viewers));
      $('labAudience').hidden=false;
    }
    motion.push(s);
    if(s.run?.scene)preview=s.run;
    if(previous?.run?.id!==s.run?.id){
      showFix=true;
      if($('tank').matches(':popover-open'))$('tank').hidePopover();
      if(!station)closeDock();
      if(previous?.run&&s.report?.id===previous.run.id)notice('Greenhouse safe');
      if(previous?.run&&s.lastFailedDrawing===previous.run.id)notice('The drawing failed. The lab is free again.');
    }
    if(s.job?.fault&&!previous?.job?.fault)notice(s.job.fault);
    render();refreshJournal();
  };
  events.onerror=()=>{$('offline').hidden=false;$('again').disabled=$('start').disabled=true};
}
function showError(e){
  if(e&&$('dock').hidden){notice(e);return}
  txt('error',e);$('error').hidden=!e;
}
$('setup').onsubmit=async e=>{
  e.preventDefault();
  if(submitting||!s||!$('offline').hidden)return;
  if(s.reviewing||s.run||s.stage!=='idle'){notice('An experiment is already running.');return}
  submitting=true;$('start').disabled=true;showError('');
  try{
    const body={action:'start',hazard:$('hazard').value,remedy:$('remedy').value,custom:chosen.size?[...chosen]:null};
    const res=await fetch('/control',{method:'POST',headers:{'Content-Type':'application/json','X-Pollen':'lab','X-Pollen-Version':'2'},body:JSON.stringify(body)});
    if(res.status===409){closeDock();notice('Someone else just started an experiment.')}
    else if(!res.ok)showError((await res.json()).message||'Please try again.');
    else{
      const {runId}=await res.json();
      try{
        const mine=JSON.parse(localStorage.getItem('pollen.runs')||'[]');
        if(runId)localStorage.setItem('pollen.runs',JSON.stringify([runId,...mine].slice(0,40)));
      }catch{}
    }
  }catch{showError('Lost the connection to the lab.')}
  finally{submitting=false;$('start').disabled=s.reviewing||!!s.run||!$('offline').hidden}
};
$('again').onclick=$('menu').onclick=()=>{
  if(!$('dock').hidden&&!station)closeDock();
  else openDock(0);
};
$('liveToggle').onclick=()=>{
  showFix=$('fix').hidden;
  closeDock();closeTools();syncDock();
};
$('closeDock').onclick=()=>closeDock(true);
$('toolsToggle').onclick=()=>{
  closeDock();
  const active=$('tools').classList.toggle('expanded');
  $('toolsToggle').setAttribute('aria-expanded',active);
  syncDock();
};
function closeTools(){
  $('tools').classList.remove('expanded');$('toolsToggle').setAttribute('aria-expanded',false);
  syncDock();
}
$('stage').addEventListener('pointerdown',()=>{closeTools();closeDock()});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('panel').open&&!$('tank').matches(':popover-open')){closeTools();closeDock(true)}
});
$('close').onclick=()=>$('panel').close();
for(const el of document.querySelectorAll('[data-camera]'))el.onclick=()=>showCamera(el.dataset.camera);
let opener;
function syncDock(){
  const visible=!$('dock').hidden&&!station;
  $('again').setAttribute('aria-expanded',visible&&!s?.run);
  $('menu').setAttribute('aria-expanded',visible&&!!s?.run);
  $('fix').hidden=!showFix||!s?.run||!$('dock').hidden||$('tools').classList.contains('expanded');
  $('liveToggle').setAttribute('aria-expanded',!$('fix').hidden);
}
function openDock(id){
  closeTools();
  if($('dock').hidden||!$('dock').contains(document.activeElement))opener=document.activeElement;
  station=id;
  $('station').hidden=!station;$('experiment').hidden=!!station;
  $('dock').hidden=false;$('dock').scrollTop=0;
  if(station&&s)roomInfo();
  syncDock();
  if(opener?.matches(':focus-visible'))$('closeDock').focus({preventScroll:true});
}
function closeDock(restore=false){
  dismissChoices();
  if($('dock').hidden)return;
  $('dock').hidden=true;station=0;syncDock();showError('');
  if(restore)(opener?.offsetWidth?opener:$('map')).focus({preventScroll:true});
}
function showCamera(value){
  const mode=Number(value);
  if(Number.isFinite(mode)){
    closeTools();
    if([1,2,5,6].includes(mode))openDock(mode);
    else closeDock();
  }
  camera?.(value);
}
const modelLabel=name=>name?.includes('deepseek')?'DeepSeek':name?.includes('mistral')?'Mistral':'';
function usageLine(u,calls=[]){
  if(!u)return calls.length?`${calls.length} accepted replies · ${calls.reduce((n,c)=>n+c.tokens,0).toLocaleString()} recorded tokens`:'Waiting for the first request';
  const labels=new Set([...Object.keys(u.models??{}),...calls.map(c=>c.model)].map(modelLabel).filter(Boolean));
  const routes=labels.size?[...labels].join(' + ')+' · ':'';
  const cost=u.priced?' · $'+u.cost.toFixed(6)+(u.priced<u.requests?' reported':''):'';
  const thinking=u.thinkingMeasured?' · '+u.thinking.toLocaleString()+(u.thinkingMeasured<u.requests?'+':'')+' thinking tokens':'';
  const split=u.split===u.requests?' · '+u.input.toLocaleString()+' in / '+u.output.toLocaleString()+' out':'';
  return `${routes}${u.requests} request${u.requests===1?'':'s'} · ${u.tokens.toLocaleString()}${u.measured<u.requests?'+':''} tokens${split}${thinking}${cost}`;
}
function inventory(){
  return parts.map((part,i)=>`<div style="--shade:${colors[i]}"><span><i></i>${part}</span><b>${s.stock[part]}<small> / 10</small></b><div><i style="width:${s.stock[part]*10}%"></i></div></div>`).join('');
}
function roomInfo(){
  txt('stationName',station===6?'Central lobby':'Room '+station);
  const data={
    1:['Workshop','Pip prints tools from up to four parts. Failed tools stay in the Recycle bin. They don’t refill the shelves.'],
    2:['Supply room','Pip can take up to four parts to the workshop in one backpack. The warehouse supplies one replacement at a time.'],
    5:['Warehouse','The restock cart drops orange boxes around the warehouse. Blue tests ten routes. Yellow takes a checked route for Pip. Tap a box to scan its QR code.'],
    6:['Backpack rack','Pip leaves the empty backpack here before operating the forklift or carrying a printed tool.']
  }[station];
  txt('stationTitle',data[0]);txt('stationCopy',data[1]);
  for(const btn of document.querySelectorAll('.locations button'))btn.setAttribute('aria-pressed',String(station)===btn.dataset.camera);
  $('binGrid').hidden=station!==2;
  html('binGrid',inventory());
  let detail='';
  if(station===1){
    const count=Object.values(s.bin??{}).reduce((sum,n)=>sum+n,0);
    const catalog=s.run?[...new Set([...tools,s.run.remedy])]:tools;
    detail=`<h3>Recycle bin · Stored tools <small>${count}</small></h3><div class="formulas">${catalog.map(tool=>`<div><b>${safe(tool)}</b><span>${(s.run?.custom??formula(tool,s.now)).join(' · ')}</span></div>`).join('')}</div>`;
  }else if(station===2){
    detail='<h3>Current stock <small>'+Object.values(s.stock).reduce((v,n)=>v+n,0)+' / 40</small></h3>';
  }else if(station===6){
    detail=`<div class="formulas"><div>Backpack<b>${s.gear==='bag'?'With Pip':'On rack'}</b></div><div>Parts inside<b>${s.gear==='bag'&&s.hand?.part?s.hand.parts?.length??1:0} / 4</b></div></div>`;
  }else if(station===5){
    const lift=s.lift;
    const hatch=lift?.phase==='ready'?'Open':lift?'Locked':'Empty';
    detail=`<div class="formulas"><div>Forklift<b>${lift?labels[lift.phase]:'Parked'}</b></div>
      <div>Shipment<b>${lift?lift.part+' · Bay '+lift.bay:s.hand?.box?s.hand.part+' with Pip':'None'}</b></div>
      <div>Pickup hatch<b>${hatch}</b></div>
      <div>Floor grip<b>${s.layout?.grip<.87?'Slippery':s.layout?.grip>1.1?'Grippy':'Normal'}</b></div></div>
      <p>Grip and shelves change every five minutes between runs.</p><a class="forkLink" href="/forklift#trials">Watch JEPA trials ↗</a>`;
  }
  html('detail',detail);
  txt('tracking','Pip at '+coord(s.pos)+' · '+(s.gear?'Backpack':'No backpack')+' · '+(s.hand?.part??s.hand?.tool??'No cargo'));
}

const details={
  restock:['Checking supplies','Pip decides whether another trip is worth it.'],

  preparing:['Drawing the scene','The plants stay safe until the animation is ready.'],
  printing:['Printing the tool','The parts come together on the workbench.'],
  collecting:['Print complete','Pip returns the empty backpack to the lobby before collecting the tool.'],
  discard:['That didn’t work','Pip stores the failed tool in the Recycle bin before trying again.'],
  waiting:['Checking the plants','Pip can spot the problem once it reaches the greenhouse.'],
  diagnosing:['What could help?','Pip is checking the plants and looking for a clue.'],
  work:['Building a fix','Pip can pack four parts and unloads them at the workbench.'],
  healing:['Plants recovering','The tool worked. Pip stays with the plants until they’re healthy again.'],
  watching:['Keeping watch','Pip stays for five healthy lab minutes.'],
  home:['Heading home','Pip confirmed the plants are healthy and is returning to the dock.'],
  review:['Back at the dock','Pip is deciding what to remember for next time.']
};
function stats(r){return `<div class="stats"><div><b>${r.seconds}s</b>Active time</div><div><b>${r.trips}</b>Trips</div><div><b>${r.attempts}</b>Tools tried</div></div>`}
const duration=n=>[Math.floor(n/60),n%60].map(v=>String(v).padStart(2,'0')).join(':');
// The visitor sees the required recipe. Pip still gets only the in-room clue.
function renderFix(r,drawing,fault){
  const fixed=r.healed!=null, built=s.hand?.tool===r.remedy;
  const required=s.print?r.recipe:r.custom??formula(r.remedy,s.now);
  const count=required.filter(name=>s.bench.includes(name)).length;
  txt('needed',fault?'Waiting for the next attempt':drawing?'Drawing '+r.hazard:fixed?(s.health===100?'Greenhouse safe':'Plants recovering'):'Needs '+r.remedy);
  txt('ready',fault?'':drawing?'':fixed?'Fixed':built?'Tool ready':count+' / '+required.length+' ready');
  const hint=drawing?'Needs '+r.remedy:fixed||built?r.hazard+' · '+r.remedy:'';
  html('checklist',fault?safe(fault):hint?safe(hint):required.map(part=>{
    const ready=s.bench.includes(part),carried=!ready&&s.gear==='bag'&&(s.hand?.part===part||s.hand?.parts?.includes(part))&&!s.hand.back;
    const n=s.stock[part],state=(ready?'On bench':carried?'In transit':'Needed')+' · '+n+' of 10 in storage';
    return `<span class="${ready?'ready':carried?'carried':''}" style="--shade:${colors[parts.indexOf(part)]}" aria-label="${part} · ${state}" title="${state}">${safe(part)}<b class="${n?'':'empty'}">${n}</b></span>`;
  }).join(''));
  if(s.print||s.stage==='discard'||s.hand?.tool){
    const dropping=s.hand?.dropAt!=null,failed=s.stage==='discard',printing=s.stage==='printing';
    txt('needed',printing?'Printing '+r.tool:failed?r.tool+' failed':s.print?r.tool+' ready':'Carrying '+r.tool);
    txt('ready',printing?'Workshop':failed?'Try again':s.print?'On bench':'Testing');
    if(!printing)html('checklist',safe(failed?(dropping?'Storing it in the Recycle bin':'Taking it to the Recycle bin'):s.print?(s.gear?'Returning the empty backpack':'Collecting the finished tool'):'On the way to the greenhouse'));
  }
  if(r.restockPart&&!fault){
    txt('needed','Restocking '+r.restockPart);txt('ready',s.lift?'Bay '+s.lift.bay:'1 box');
    html('checklist',shipment());
  }
  txt('tankName',fixed?(s.health===100?'Healthy':'Recovering'):r.hazard);
  $('fix').disabled=!r.scene;
  $('tankToggle').classList.toggle('healthy',fixed);
  $('tankToggle').title=fixed?'Watch the greenhouse':r.hazard+' · Watch the greenhouse';
  $('tankToggle').setAttribute('aria-label',$('tankToggle').title);
}
function shipment(){
  if(s.hand?.box)return 'Carrying the box to storage';
  if(s.lift)return labels[s.lift.phase];
  if(s.gear)return 'Returning the backpack to the lobby';
  return s.job?.type==='dispatch'?'Selecting a bay at the computer':'Heading to the control booth';
}
function render(){
  const r=s.run,st=s.stage,drawing=st==='preparing',fault=s.job?.fault;
  txt('stockCount',Object.values(s.stock).reduce((v,n)=>v+n,0)+' / 40');
  if(station)roomInfo();
  if($('dock').dataset.phase!==st){$('dock').dataset.phase=st;if(!station)$('dock').scrollTop=0}
  $('start').disabled=$('again').disabled=submitting||s.reviewing||!!r||st!=='idle';
  txt('submitLabel',s.reviewing?'Checking submission…':'Start experiment');
  $('reviewStatus').hidden=!s.reviewing||!$('dock').hidden;
  $('report').hidden=!!r||!s.report;$('again').hidden=!!r;$('liveToggle').hidden=$('menu').hidden=!r;
  syncDock();
  txt('time',clock(s.now));
  if(s.sleeping){
    txt('countdown',duration(Math.ceil(s.patrolRemaining-.00001)));
  }
  dialogue(s,drawing&&!s.move&&s.room===4);
  $('setup').hidden=!!r;$('live').hidden=!r;$('intro').hidden=!r;
  const [title,intro]=r?details[st]:['New experiment',''];
  txt('title',st==='work'&&s.hand?.tool?'Testing the fix':title);
  txt('intro',st==='work'&&r?.intent?'Pip says “'+r.intent+'”':intro);
  if(r){
    if(r.restockPart){
      txt('title','Restocking '+r.restockPart);
      txt('intro',s.hand?.box?'The new box counts once Pip reaches the shelf.':'Pip uses the warehouse computer without a backpack. The hatch unlocks after the forklift parks.');
    }else if(st==='restock'&&r.decision)txt('intro','Pip says “'+r.decision.say+'”');
    if(s.job?.type==='reserves')txt('intro','The plants are stable. Pip is deciding whether to restock for next time.');
  }
  txt('eyebrow',r?(r.automatic?'Practice · ':'')+r.hazard:'Caretaker lab');
  const elapsed=duration(Math.floor(drawing?r.drawingSeconds||0:r?.elapsed||0));
  txt('meta',r?elapsed:'');
  $('scene').hidden=!!r||!preview?.scene;
  if(r){
    renderFix(r,drawing,fault);
    txt('percent',s.health.toFixed(1).replace(/\.0$/,'')+'%');$('bar').style.width=s.health+'%';$('bar').style.background=s.health<30?'#ff916f':s.health<65?'#ffd479':'';
    const btn=$('liveToggle');
    btn.classList.toggle('drawing',drawing&&!fault);btn.classList.toggle('fault',!!fault);
    const state=fault?'Waiting':drawing?elapsed:$('percent').textContent;
    txt('liveState',state);btn.title=r.hazard+' · '+(drawing?'Drawing ':'Plant health ')+state+' · Toggle repair details';
    btn.setAttribute('aria-label',btn.title);
    const task=r.restockPart?shipment():st==='restock'?'Planned deliveries left · '+r.orders.length:s.job?.type==='program'?'Writing a repair program at the workshop…':drawing?'Drawing attempt '+Math.max(1,s.job?.attempt||0)+' of 3':st==='waiting'?'Heading to the greenhouse':st==='watching'?`${Math.floor(r.stable)} of 5 healthy minutes`:r.tool?`Pip chose <strong>${safe(r.tool)}</strong>`:'Looking at the plants…';
    html('task',fault?safe(fault):(s.job?.model?modelLabel(s.job.model)+' · ':'')+task);
    txt('hand',(s.gear==='bag'?'Backpack':s.hand?.box?'Box':s.hand?.tool?'Tool':s.lift?'At console':'Hands free')+(s.hand?' · '+(s.hand.tool??s.hand.parts?.join(', ')??s.hand.part):''));
    txt('meter',usageLine(r.usage));
    txt('place',(s.move?'→ '+rooms[s.move.to]:rooms[s.room])+' '+coord(s.pos));
    $('workbench').hidden=st!=='work'||!r.recipe||!!s.hand?.tool;
    if(r.recipe){
      txt('count',s.bench.length+' / 4 slots');
      const slots=[...s.bench,...r.recipe.filter(p=>!s.bench.includes(p))];
      html('slots',Array.from({length:4},(_,i)=>{
        const part=slots[i],filled=s.bench.includes(part);
        return `<span class="${filled?r.recipe.includes(part)?'here':'back':''}">${safe(part||'·')}</span>`;
      }).join(''));
    }
  }
  $('openLog').hidden=drawing;
}
let last=0;
function paint(now){
  requestAnimationFrame(paint);
  if(now-last<45||!s||document.hidden)return;
  last=now;
  const elapsed=Math.min(1.25,Math.max(0,now-s.received)/1000);
  const phase=s.now+(!s.job||s.job.type==='scene'?elapsed*s.speed:0);
  if(s.run?.scene&&!$('tankToggle').hidden&&s.run.healed==null){
    const ctx=$('hazardIcon').getContext('2d'),t=now*.0038;
    ctx.clearRect(0,0,128,128);
    draw(ctx,s.run.scene.hazard,64,64+3*Math.sin(t),112,t*1.8,Math.sin(t)*.055);
    if(s.run.scene.flow){
      const f=s.run.scene.flow;
      ctx.fillStyle=f.tint;ctx.beginPath();
      ctx.ellipse(64+(f.outlet[0]-50)*1.12,97+21*(t%1),5,7,0,0,Math.PI*2);ctx.fill();
    }
  }
  if(s.run?.scene&&$('tank').matches(':popover-open'))animate($('tankArt'),s.run.scene,phase,s.run.healed==null?null:s.run.healed+phase-s.now,s.health);
  if(!$('dock').hidden&&!station&&!$('scene').hidden){
    const match=preview&&$('hazard').value.trim().toLowerCase()===preview.hazard.toLowerCase()&&$('remedy').value.trim().toLowerCase()===preview.remedy.toLowerCase();
    animate($('animation'),match?preview.scene:null,phase,null,s.health);
    txt('camera',match?'Scene preview':'New art on start');
  }
  const recap=$('recap');
  if($('panel').open&&recap?.offsetWidth&&recap.dataset.run===preview?.id)animate(recap,preview.scene,phase,5,100);
}
const how=`<button class="forkLink" id="reopenTour">Take the tour</button> <a class="forkLink" href="/forklift">Try the forklift ↗</a><h3>One shared lab</h3><p>Everyone watches the same experiment. When the lab is free, one visitor can start the next one. After 15 minutes without viewers, Pip can practice an existing scenario. Busy intervals are skipped. Your camera moves independently.</p>
<h3>Look around</h3><p>Swipe to move. Use two fingers to turn or pinch to zoom. With a mouse, drag to turn or Shift-drag to move. Tap Follow Pip to return. Tap the speaker in camera controls to mute Pip’s beeps, wheels and workshop. Your browser makes the sounds just for you. Tap the greenhouse icon to open a small live view. Drag it anywhere or use the arrow keys. Tap outside to close it. Numbers on the boxes and beside the parts show what’s left in storage.</p>
<h3>Behind the glass</h3><p>Pip can carry four parts in the backpack. If a shelf is empty, Pip returns the bag, walks to the warehouse computer and sends a forklift to the right bay. The belt brings one box through the wall. The pickup hatch unlocks once the forklift is parked. Pip carries the box to storage.</p>
<h3>One problem at a time</h3><p>Choose a disruption and what stops it. DeepSeek draws the scene and makes decisions. Mistral steps in if a request fails. Pip’s language model gets a clue on arrival. The correct tool stays hidden.</p>
<h3>What Pip can do</h3><p>At the greenhouse, Pip selects a tool. At the workshop, Pip writes a short program to fetch, return, assemble and use parts. The simulator moves Pip, checks the rules and runs scheduled visits, including when this tab closes.</p>
<h3>How time works</h3><p>Pip sleeps for five real minutes between patrols. Starting an experiment wakes Pip once the scene is ready. One second is one lab minute. Drawing happens in the background. The lab clock pauses during decisions. Distressed plants lose half a percentage point per lab minute. A plus in the usage meter means some token counts are missing.</p>
<h3>What you can read</h3><p>A model name marks Pip’s own comments. The journal has the full comment along with movement, sensor readings and tool use. The journal names the model or sensor that provided each update. Only you see the scores. Pip can keep, replace or forget a note at the dock.</p>`;
const refreshJournal=journalUI({safe,clock,usageLine,stats,modelLabel,how,state:()=>s,preview:()=>preview});
const replay=location.pathname==='/forklift';
async function launch(){
  if(replay){
    document.body.classList.add('forkReplay');
    await showReplay(sound);
  }else{
    setup().catch(()=>{$('offline').hidden=false});
    requestAnimationFrame(paint);
    camera=view(motion,sound);
    if(matchMedia('(max-width: 760px)').matches)camera('-1');
  }
  $('lab').classList.add('loaded');
  const about=$('aboutPollen'),toggle=$('aboutToggle');
  const explain=open=>{
    about.classList.toggle('open',open);
    about.inert=!open;
    toggle.setAttribute('aria-expanded',open);
  };
  toggle.onclick=()=>explain(!about.classList.contains('open'));
  explain(location.hash==='#aboutPollen');
  document.addEventListener('pointerdown',e=>{
    if(!about.contains(e.target)&&!toggle.contains(e.target))explain(false);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&about.classList.contains('open')){explain(false);toggle.focus()}
  });
  const openTour=tour(replay,value=>{closeDock();camera?.(value)});
  document.addEventListener('click',e=>{
    if(e.target.id==='reopenTour'){$('panel').close();openTour()}
  });
}
launch().catch(e=>{
  console.error(e);
  const message='The 3D view couldn’t load. Check that WebGL is enabled and reload the page.';
  document.querySelector('#aboutPollen .requirement').textContent=message;
  showError(message);
});

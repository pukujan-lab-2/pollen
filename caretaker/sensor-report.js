import {impactReport,hats} from './impact-view.js';
import {hatColors} from './person.js';
import {codeName,slotName,bayKey} from './slots.mjs';

const $=id=>document.getElementById(id);
function write(id,s){const node=$(id);if(node.textContent!==s)node.textContent=s}
const cm=v=>Math.round(100*v)+' cm';
const gap=v=>v.toFixed(1)+' cm';
const xz=p=>p?[p.x,p.z].map(v=>v.toFixed(2)).join(' / '):'Pending';

function chart(rows){
  const c=$('orbGraph'),ctx=c.getContext('2d'),w=c.width,h=c.height;
  ctx.clearRect(0,0,w,h);
  const max=Math.max(.1,...rows.flatMap(r=>[r.je,r.baseline]));
  ctx.fillStyle='#b4c9e7';ctx.font='20px monospace';
  ctx.fillText(cm(max),4,20);ctx.fillText('0',4,h-5);
  ctx.fillStyle='#48627d';
  for(const f of [0,.5,1])ctx.fillRect(96,14+f*(h-24),w-99,1);
  for(const [key,color] of [['baseline','#ffb464'],['je','#59f1ca']]){
    ctx.fillStyle=ctx.strokeStyle=color;ctx.lineWidth=3;ctx.beginPath();
    ctx.setLineDash(key==='baseline'?[9,5]:[]);
    rows.forEach((p,i)=>{
      const x=100+i*(w-108)/Math.max(12,rows.length-1),y=14+(h-24)*(1-p[key]/max);
      ctx.lineTo(x,y);
      if(i===rows.length-1)ctx.fillRect(x-4,y-4,8,8);
    });ctx.stroke();
    write(key==='je'?'orbJEPA':'orbPhysics',rows.length?cm(rows.reduce((sum,p)=>sum+p[key],0)/rows.length):'…');
  }
  write('orbCount',rows.length?rows.length+' check'+(rows.length===1?'':'s'):'Waiting');
  c.hidden=rows.length<3;
  $('chartStart').hidden=!c.hidden;
  if(c.hidden)write('chartStart',rows.length?'First readings below. The trend starts at three checks.':'Waiting for enough sightings to check a forecast.');
}

function motion(f,id){
  const q=f.signal,inspector=id!=null,track=q.tracks[id];
  const rows=inspector?track?.scores??[]:q.scores;
  chart(rows);
  write('baselineName',inspector?'Straight':'Physics');
  if(inspector){
    const last=rows.at(-1);
    write('orbExplain',!track?'Out of sight. Checks restart when the helmet comes back into view.':
      !last?'Tracking this helmet for a full second before scoring.':'Lower is better. Each check compares a forecast with the position seen one second later.');
    write('helmetTitle',hats[id]+' helmet · #'+(id+1));
    write('helmetPredicted',xz(last?.predicted));
    write('helmetSeen',xz(last?.observed));
    write('helmetError',last?cm(last.je):'Pending');
    write('helmetNext',xz(track?.path[3]));
  }else{
    const b=q.view.points.ball,n=q.path[9];
    write('orbExplain',rows.length?'Lower is better. Both use the same ball readings. Yellow dots trace the next 3 seconds.':
      'Waiting for a second of visible ball motion. Yellow dots trace the next 3 seconds.');
    write('orbMotion',b?b.y.toFixed(2)+' m · '+(n?q.speed.toFixed(2)+' m/s':'…'):'Unknown');
    write('orbNext',n?[n.x,n.y,n.z].map(x=>x.toFixed(1)).join(' / '):'No track');
    write('orbTrack',f.hold?'In your hand':!b?'Out of sight':!n?'Acquiring':q.settled?'At rest':'Visible');
  }
}

// Keep each table bounded by the actual number of tracks or candidate lifts.
function rows(id,list,values){
  const body=$(id);
  while(body.rows.length>list.length)body.deleteRow(-1);
  list.forEach((item,i)=>{
    const row=body.rows[i]??body.insertRow();
    const [state,...labels]=values(item);
    if(row.className!==state)row.className=state;
    labels.forEach((s,j)=>{
      const cell=row.cells[j]??row.insertCell();
      if(cell.textContent!==s)cell.textContent=s;
    });
  });
}

function boxes(q){
  const {load,parcel}=q.forks;
  const blocked=q.reason==='Aisle blocked';
  const why=load==='return'&&parcel?'The forks hold '+codeName(parcel)+'. No route to an open slot in Bay '+bayKey(parcel.bay)+'.':
    load==='supply'?'The forks are full. No route to the conveyor.':'No reachable pickup or scan position.';
  write('boxStatus',blocked?'Aisle blocked. '+why:q.map.boxes.length?q.reason:'No floor boxes tracked.');
  $('boxStatus').classList.toggle('blocked',blocked);
  rows('boxRows',q.map.boxes,b=>{
    const {scan,age,tracked,shift}=b;
    return [age?'stale':'',scan?codeName(scan):'?? #'+(b.i+1),scan?cm(scan.height):'??',
      age?'Hidden':tracked?Math.hypot(b.vx,b.vz).toFixed(1)+' m/s':'…',
      !age&&shift!=null?cm(shift):'…'];
  });
}

function shelf(check,task){
  const aim=task.fit?task:check,fit=aim?.fit;
  $('liftTable').hidden=!fit?.options;
  if(!fit){
    write('fitTitle','Checking the shelf');
    write('fitCaption','Waiting for a shelf target.');
    write('fitRead','??');
    for(const id of ['fitChecked','fitVacant','fitPredicted'])write(id,'Pending');
    return;
  }
  // A bay and slot can be reused for a different parcel during the same run.
  const checked=check?.fit===fit;
  const scan=aim.scan??(checked?check.scan:null);
  write('fitTitle',(checked?'Last check':'Target')+' · Bay '+bayKey(aim.bay)+' · '+slotName(aim.slot));
  write('fitCaption',cm(fit.height)+' box · '+cm(fit.space)+' above it before lifting');
  write('fitRead',scan?codeName(scan):'??');
  write('fitPredicted',gap(fit.cm));
  write('fitChecked',checked?gap(check.checked):'Pending');
  write('fitVacant',checked&&!check.ok?'Fit failed':aim.kind==='store'?(checked?'Stored':'Empty'):(checked&&scan?'Collected':'Occupied'));
  rows('liftRows',fit.options,o=>{
    const chosen=o.lift===fit.lift,tight=o.cm<fit.minClearance;
    return [chosen?'chosen':tight?'tight':'',cm(o.lift),gap(o.cm),chosen?'Chosen':o.cm<0?'Would hit':tight?'Too tight':'Fits'];
  });
}

export function sensorReport(surfaceName){
  let tab='ball',helmet=0,frame;
  const tabs=$('sensorTabs'),helmets=$('helmetTabs');
  function refresh(){
    if(!frame)return;
    const q=frame.signal;
    if(tab==='fit')return shelf(frame.fitCheck,q.task);
    if(tab==='boxes')return boxes(q);
    if(tab==='inspectors'){
      const count=frame.pose.walk.people.length;
      if(helmet>=count)helmet=0;
      for(const [i,button] of [...helmets.children].entries()){
        button.hidden=i>=count;
        button.setAttribute('aria-pressed',i===helmet);
        button.classList.toggle('unseen',!q.tracks[i]);
      }
    }
    motion(frame,tab==='inspectors'?helmet:null);
  }
  for(const [i,name] of hats.entries()){
    const button=document.createElement('button');
    button.textContent=String(i+1);button.style.setProperty('--hat',hatColors[i]);
    button.title=name+' helmet';button.setAttribute('aria-label','Inspector '+(i+1)+', '+name+' helmet');
    button.onclick=()=>{helmet=i;refresh()};
    helmets.append(button);
  }
  for(const btn of tabs.children)btn.onclick=()=>{
    tab=btn.dataset.sensor;
    for(const b of tabs.children)b.setAttribute('aria-pressed',b===btn);
    $('motionReadout').hidden=tab!=='ball'&&tab!=='inspectors';
    $('helmetData').hidden=$('helmetHint').hidden=helmets.hidden=tab!=='inspectors';
    $('ballData').hidden=tab!=='ball';
    $('boxData').hidden=tab!=='boxes';
    $('fitDetails').hidden=tab!=='fit';
    refresh();
    $('trialSummary').scrollTop=0;
  };
  return f=>{
    frame=f;refresh();
    const q=f.signal;
    write('orbDecision',q.reason);
    write('orbSensors',q.view.beams.length?Object.keys(q.view.points).length+' · 72':'Waiting');
    write('orbOdo',q.view.ego.speed.toFixed(1)+' m/s · '+q.view.imu.acceleration.toFixed(1)+' m/s²');
    write('orbChecks',String(q.checks));
    write('orbJobs',f.delivered+' · '+f.returned);
    write('orbKicks',f.kicks+' · '+f.bumps);
    write('orbLoads',f.clean+' of '+f.delivered);
    write('orbStrikes',String(f.strikes));
    write('orbSpills',f.saves+' · '+f.spills);
    impactReport(f,write);
    write('orbWait',(f.waited||0).toFixed(1)+' s');
    write('orbSurface',surfaceName(f.grip)+' · '+Math.ceil(60-f.time%60)+' s');
  };
}

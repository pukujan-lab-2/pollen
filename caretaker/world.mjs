import {randomUUID} from 'node:crypto';
import {clean,sceneSpec,model} from './mistral.mjs';
import {rooms,parts,tools,capacity,doors,travel,hallway,formula,blocks,equal,distance,stepDuration} from './grid.mjs';
import {choices,lock,measure,record} from './dispatch.mjs';
import {authorize,optionsFor} from './trials.mjs';
import {layoutFor} from './dynamics.mjs';
import {advancePilot} from './crossing.mjs';
import {advanceMatch,deliveryPilot,handoff} from './match.mjs';
import {bays,liftPose,pickup} from './fulfillment.mjs';
export {rooms,parts,tools,travel};
const patrolSeconds=5*60, hold=5, eps=.00001;
const name=s=>clean(s,42).replace(/[^ \p{L}\p{N}'-]/gu,'').trim();
export function input(data){
  const hazard=name(data?.hazard),remedy=name(data?.remedy),custom=data?.custom??null;
  if(hazard.length<2||remedy.length<2) throw Error('Give the problem and its fix a name.');
  if(custom!==null&&(!Array.isArray(custom)||custom.length<1||custom.length>4||new Set(custom).size!==custom.length||!custom.every(p=>parts.includes(p))))throw Error('Choose one to four different parts.');
  return {hazard,remedy,custom};
}
export function initial(){
  return upgrade({fleet:true,now:480,speed:1,paused:false,room:4,move:null,wait:0,health:100,hand:null,bench:[],stage:'idle',
    speech:'I’m charging between greenhouse checks.',speaker:'Dock',run:null,job:null,notes:[],reports:[],events:[],queue:[],lastScene:null});
}
export function upgrade(s){
  s.layout??=layoutFor(3);s.bin??={};s.print??=null;
  // Retire the old lab-minute deadline, including on five-room checkpoints.
  delete s.next;
  s.patrolRemaining??=s.stage==='waiting'?0:patrolSeconds;
  if(s.gridVersion===2)return s;
  if(s.gridVersion===1){
    // A saved trip in the retired room resumes at its replacement console.
    // Preserve already-collected material and all historical run records.
    if(s.room===5||s.move?.to===5){
      s.room=5;s.pos=doors[5];s.move=null;s.wait=0;
    }
    if(s.gear==='pickaxe')s.gear=null;
    if(s.hand?.mined)s.hand={part:s.hand.part,box:true};
    if(s.job?.type==='mine')s.job=null;
    if(s.run){
      s.run.restockPart=s.run.minePart??null;s.run.dispatches=[];
      delete s.run.minePart;
    }
    for(const key of ['seed','epoch','traps','blast','cooldown'])delete s[key];
  }else{
    if(s.run)throw Error('Finish the current four-room experiment before upgrading.');
    Object.assign(s,{pos:doors[s.room],move:null,stock:Object.fromEntries(parts.map(p=>[p,capacity])),
      gear:null,stockNote:null,blockCount:0});
  }
  s.gridVersion=2;s.lift=null;
  return s;
}
export function recipe(s){
  if(!s.run?.tool)return [];
  return s.run.custom?[...s.run.custom]:formula(s.run.tool,s.now);
}
function sentence(text){
  return text.charAt(0).toUpperCase()+text.slice(1)+(/[.!?]$/.test(text)?'':'.');
}
export function publicComment(value){
  const line=clean(value,512);
  if(!line||/<\/?(?:think|analysis|reasoning)\b/i.test(value))return '';
  const words=line.split(' ');
  if(words.length<=30&&line.length<=220)return line;
  const trimmed=words.slice(0,30).join(' ').slice(0,220);
  const end=Math.max(...['.','!','?'].map(c=>trimmed.lastIndexOf(c)));
  if(end>=24)return trimmed.slice(0,end+1);
  return (trimmed.length===220?trimmed.replace(/\s?\S+$/,''):trimmed).trim()+'…';
}
function say(s,line,speaker='Routine',face='calm'){
  s.speech=clean(line,221);s.speaker=speaker;
  s.lineId=(s.lineId??0)+1;
  const event={at:s.now,room:s.room,block:s.pos,speaker,line:s.speech,face,id:s.lineId};
  s.events.push(event);s.events=s.events.slice(-50);
  if(s.run?.started){s.run.log.push(event);s.run.log=s.run.log.slice(-240)}
}
function request(s,type){
  s.job={type,attempt:0,fault:null};
}
function observed(s){
  const r=s.run;
  return s.notes.find(n=>n.hazard.toLowerCase()===r.hazard.toLowerCase())?.note||null;
}
// A positive allowlist per physical station. Never serialize the simulator to a model.
export function promptFor(s){
  const r=s.run;
  switch(s.job?.type){
    case 'scene': return {disruption:r.hazard,remedy:r.remedy};
    case 'inspect':
      if(s.room!==3||s.move||!r.seen)break;
      return {observed:r.hazard,evidence:r.scene.clue,available:[...new Set([...tools,r.remedy])].filter(t=>!r.failed.includes(t)).sort(),
        tried:r.failed,notebook:observed(s)};
    case 'program':
      if(s.room!==1||s.move||s.hand)break;
      return {tool:r.tool,recipe:recipe(s),bench:s.bench,priorProgram:r.program??null,allowedParts:parts};
    case 'reserves':
      if(s.room!==3||s.move||!r.verified)break;
      return {lastObservedBoxes:r.seenStock,capacity,shortages:r.shortages,previousNote:s.stockNote};
    case 'dispatch':
      if(s.fleet||!at(s,5)||s.gear||s.hand||s.lift||!parts.includes(r.restockPart)||s.stock[r.restockPart]>=capacity)break;
      return {target:r.restockPart,bays:bays.map(({bay,part})=>({bay,part})),forklift:'parked',belt:'clear',
        forecasts:(s.layout.debris?optionsFor:choices)(s.layout,bays.find(b=>b.part===r.restockPart).bay)};
    case 'reflect':
      if(s.room!==4||s.move||!r.verified)break;
      return {event:r.hazard,worked:r.tool,ineffective:r.failed,observation:r.scene.fixed,previousNote:observed(s),suppliesDelivered:r.deposits};
  }
  throw Error('Wrong station');
}
export function start(s,data){
  if(s.run||s.job||s.stage!=='idle')throw Object.assign(Error('An experiment is already running. Watch Pip finish this one.'),{status:409});
  if(s.paused)throw Error('Resume the lab to start.');
  const options=input(data);
  s.run={...options,id:randomUUID(),created:Date.now(),log:[],steps:0,blocks:0,dispatches:[],shortages:[],deposits:[],startingStock:{...s.stock},failed:[],returns:0,checks:[],plans:[],calls:[],minHealth:100,elapsed:0};
  s.stage='preparing';request(s,'scene');
}
export function validateProgram(program,inventory,target){
  if(!Array.isArray(program)||program.length>10||program.length<2||program.at(-2)!=='build'||program.at(-1)!=='apply')throw Error('Missing final instructions');
  const sim=[...inventory];
  for(const cmd of program.slice(0,-2)){
    if(typeof cmd!=='string')throw Error('Unknown instruction');
    const [verb,p,...extra]=cmd.split(' ');
    if(!parts.includes(p)||extra.length)throw Error('Invalid part');
    if(verb==='return'&&sim.includes(p)&&!target.includes(p))sim.splice(sim.indexOf(p),1);
    else if(verb==='fetch'&&target.includes(p)&&!sim.includes(p)&&sim.length<4)sim.push(p);
    else throw Error('Illegal instruction');
  }
  if(sim.length!==target.length||!target.every(p=>sim.includes(p)))throw Error('Incomplete plan');
  return [...program];
}
// Fixed pairs use existing examples and existing tools. Submitted names do
// not get promoted to the unattended rotation or to Pip's permanent toolkit.
const practice=[
  ['Giant goldfish','Water blaster'],['Water leak','Water pump'],
  ['Escaped fireflies','Catch net'],['Arctic wind','Root brace'],
  ['Hungry raccoon','Water blaster'],['Midnight blackout','Grow lamp'],
  ['Scorching sun','Shade canopy']
];
function beginScene(s,scene){
  const r=s.run;
  r.scene=scene;r.speeds=[{at:s.now,speed:s.speed}];r.start=s.now;r.started=Date.now();s.stage='waiting';
  s.patrolRemaining=0;s.wait=0;
  s.lastScene={id:r.id,hazard:r.hazard,remedy:r.remedy,scene};
  const i=practice.findIndex(([h,t])=>h===r.hazard&&t===r.remedy);
  if(i>=0)(s.practiceArt??={})[i]=scene;
}
export function practiceClock(s,clock=()=>performance.now(),random=Math.random){
  const interval=15*60*1000;
  let due=clock()+interval;
  return {
    reset(){due=clock()+interval},
    poll(viewers,reviewing=false){
      const now=clock();
      if(viewers){due=now+interval;return false}
      if(now<due)return false;
      due=now+interval;
      if(reviewing||s.run||s.job||s.stage!=='idle'||s.paused)return false;
      const choices=practice.filter(([hazard])=>hazard!==s.lastScene?.hazard);
      const pair=choices[Math.floor(random()*choices.length)];
      const [hazard,remedy]=pair;
      start(s,{hazard,remedy});s.run.automatic=true;
      const cached=s.practiceArt?.[practice.indexOf(pair)];
      if(cached){
        s.job=null;s.run.reusedArt=true;beginScene(s,cached);
      }
      return true;
    }
  };
}
export function accept(s,answer){
  const r=s.run,type=s.job.type,a=answer.result,requestData=promptFor(s);
  const actual=answer.model??s.job.model??model,who=actual===model?'DeepSeek':'Mistral';
  const line=publicComment(a?.say);
  if(type!=='scene'&&!line)throw Error('No public update');
  if(type==='scene'){
    beginScene(s,sceneSpec(a,r));
  }else if(type==='inspect'){
    if(!requestData.available.includes(a.tool))throw Error('Unavailable tool');
    r.tool=a.tool;r.intent=line;s.stage='work';say(s,line,who,'thinking');s.wait=2.25;
  }else if(type==='program'){
    const plan=validateProgram(a.program,s.bench,recipe(s));
    r.program=plan;r.plans.push({at:s.now,plan,tool:r.tool,recipe:recipe(s)});r.instructions=[...plan];r.order=recipe(s);
    say(s,line,who);s.wait=1.5;
  }else if(type==='reserves'){
    const list=a.restock,note=clean(a.note,120);
    if(!Array.isArray(list)||list.length>4||!note)throw Error('Invalid supply decision');
    const after={...r.seenStock};
    for(const part of list)if(!parts.includes(part)||++after[part]>capacity)throw Error('Box would overflow');
    s.stockNote=note;r.decision={restock:[...list],say:line,note};
    // The drop box takes restock priorities in the background. Pip can
    // finish the experiment while the garden truck is still travelling.
    if(s.garden)s.garden.priority=[...new Set([...list,...s.garden.priority])];
    r.orders=s.garden?[]:[...list];s.stage='restock';say(s,line,who);s.wait=1.25;
  }else if(type==='dispatch'){
    const {target:part}=requestData;
    const bay=bays.find(b=>b.part===part).bay;
    const commands=['collect '+bay,'load belt','park'];
    if(!Array.isArray(a.program)||a.program.length!==commands.length||commands.some((v,i)=>v!==a.program[i]))
      throw Error('Use the matching bay, load the belt, then park');
    if(s.layout.debris){
      authorize(s.layout,bay,a.setting,s.layout.epoch);
      s.ticket={part,bay,commands,epoch:s.layout.epoch,number:a.setting};
      beginWalk(s,5,blocks(doors[5],[-2,-10]),'read');
    }else{
      const trial=lock(s.layout,bay,0,a.setting);
      r.dispatches.push({part,bay,at:s.now,commands,selection:a.setting==null?'controller':'Pip',trials:[record(trial,s.now)]});
      s.lift={part,bay,started:s.now,phase:'forecast',trial};
    }
    say(s,line,who);
  }else if(type==='reflect'){
    if(!['keep','replace','forget'].includes(a.operation)||(a.operation==='replace'&&!clean(a.note)))throw Error('Bad note');
    if(a.operation!=='keep')s.notes=s.notes.filter(n=>n.hazard.toLowerCase()!==r.hazard.toLowerCase());
    if(a.operation==='replace')s.notes.unshift({hazard:r.hazard,note:clean(a.note,120),at:Date.now()});
    s.notes=s.notes.slice(0,32);r.memory=a.operation;say(s,line,who);
  }else throw Error('Unknown job');
  r.calls.push({type,model:actual,tokens:answer.tokens,ms:answer.ms||0});
  s.job=null;
  if(type==='reflect')finish(s);
}
function finish(s){
  const r=s.run;
  const report={id:r.id,automatic:!!r.automatic,reusedArt:!!r.reusedArt,hazard:r.hazard,remedy:r.remedy,custom:r.custom,started:r.started,ended:Date.now(),
    duration:+(r.finished-r.start).toFixed(2),speeds:r.speeds,seconds:+r.elapsed.toFixed(1),low:Math.floor(r.minHealth),
    trips:r.steps,blocks:r.blocks,stockStart:r.startingStock,stockEnd:{...s.stock},supplyPlan:r.decision,
    collisions:r.dispatches.some(d=>d.order)?null:r.collisions??0,shortages:r.shortages,deposits:r.deposits,dispatches:r.dispatches,...(r.mining?{mining:r.mining,blasts:r.blasts}:{}),stockNote:s.stockNote,returns:r.returns,attempts:r.failed.length+1,wrong:r.failed,checks:r.checks,bin:{...s.bin},
    recovered:r.verified-r.full>=hold-eps,plans:r.plans,log:r.log,calls:r.calls,usage:r.usage,memory:r.memory,
    note:observed(s),notes:structuredClone(s.notes)};
  s.reports.unshift(report);s.reports=s.reports.slice(0,40);s.queue.push({report,db:false,trace:false});
  s.run=null;s.stage='idle';s.wait=0;s.patrolRemaining=patrolSeconds;
}
function at(s,index){return !s.move&&s.room===index&&equal(s.pos,doors[index])}
function beginWalk(s,to,path,leg=null){
  if(s.move||path.some(p=>p[1]<doors[5][1])||path.length<2||!equal(s.pos,path[0])||path.slice(1).some((p,i)=>distance(p,path[i])!==1))throw Error('Invalid path');
  s.move={from:s.room,to,path,index:0,spent:0,leg,duration:stepDuration(path[0],path[1])};
  if(s.run?.started)s.run.steps++;
}
function go(s,to,line){
  if(!at(s,s.room))throw Error('Not at a station');
  if(s.lift||to===5&&(s.gear||s.hand))throw Error('The console requires empty hands and no backpack');
  beginWalk(s,to,hallway(s.room,to));say(s,line,'Travel',s.stage==='discard'?(s.run.failed.length>1?'frustrated':'oops'):'calm');
}
function inspect(s){
  if(!at(s,3))throw Error('Must inspect in the greenhouse');
  const r=s.run;s.patrolRemaining=patrolSeconds;
  if(r?.started)r.checks.push(s.now);
  if(s.stage==='waiting'){
    s.stage='diagnosing';r.seen=true;
    say(s,`I see the problem. ${sentence(r.scene.clue)}`,'Sensor');request(s,'inspect');
  }else if(!r?.started){
    say(s,'The leaves look healthy. Back to the dock.','Sensor');s.wait=.7;
  }else if(s.stage==='work'||s.stage==='restock'||s.stage==='home'){
    say(s,`Plant health is ${Math.round(s.health)}%. I’ll keep working.`,'Sensor');s.wait=.3;
  }
}
function route(s,to,line){
  if(at(s,to))return false;
  go(s,to,line);
  return true;
}
export function setGear(s,gear){
  if(!at(s,0)||s.hand||![null,'bag'].includes(gear)||s.gear&&gear)throw Error('Return empty gear at the lobby rack first');
  s.gear=gear;
  say(s,gear?'Backpack on. Four empty slots.':'Backpack on the rack. Hands free.','Lobby');
  s.wait=.4;
}
function equip(s,wanted){
  if(s.gear===wanted)return false;
  if(s.hand)throw Error('Unload before swapping gear');
  if(route(s,0,`Back to the lobby to ${s.gear?'return the '+s.gear:'pick up the '+wanted}.`))return true;
  setGear(s,s.gear?null:wanted);return true;
}
function step(s,dt){
  const m=s.move;
  m.spent+=dt;
  if(m.spent+eps<m.duration)return;
  const next=m.path[++m.index];
  if(distance(next,s.pos)!==1)throw Error('Skipped block');
  s.pos=next;s.blockCount++;if(s.run?.started)s.run.blocks++;
  if(m.index<m.path.length-1){
    m.spent=0;m.duration=stepDuration(next,m.path[m.index+1]);return;
  }
  s.room=m.to;s.move=null;
  if(m.leg==='read'){
    s.ticket.carrying=true;
    say(s,'I’ve got route '+s.ticket.number+' from the JEPA room. Taking it to the forklift console.','Warehouse');
    s.wait=1.6;return;
  }
  if(m.leg==='load'){
    const {bay,part,commands,number,epoch}=s.ticket;
    s.ticket=null;
    if(epoch!==s.layout.epoch){
      say(s,'The shelves moved. I need a fresh route.','Warehouse');s.wait=1;return;
    }
    const trial=authorize(s.layout,bay,number,epoch);
    s.run.dispatches.push({part,bay,at:s.now,commands,selection:'Pip',number,epoch,
      clearance:trial.gap,predictedClearance:trial.predictedGap,trials:[record(trial,s.now)]});
    s.lastRoute={epoch,bay,number,part,at:s.now};
    s.lift={part,bay,started:s.now,phase:'forecast',trial,pilot:deliveryPilot(s.layout,s.now,s.playAnchor)};
    say(s,'Route '+number+' loaded. Sending the yellow forklift for '+part.toLowerCase()+'.','Warehouse');return;
  }
  if(m.leg==='hatch'){
    if(!equal(s.pos,pickup)||s.room!==5||s.hand||s.gear||s.lift?.phase!=='ready'||
       (s.fleet?!validReceipt(s.lift,s.lift.receipt):liftPose(s.lift,s.now).phase!=='ready'))throw Error('Pickup hatch is locked');
    const part=s.lift.part;
    if(s.lift.pilot?.match){
      advanceMatch(s.lift,s.lift.pilot,s.now-s.lift.started,s.layout);
      s.playAnchor=handoff(s.lift.pilot,s.now);
    }
    s.hand={part,box:true,pickedAt:s.now,...(s.fleet?{order:s.lift.order}:{})};s.lift=null;
    s.run.dispatches.at(-1).collected=s.now;
    say(s,`I’ve got one box of ${part.toLowerCase()}. Back to storage.`,'Warehouse');
    s.wait=.65;return;
  }
  if(!at(s,s.room))throw Error('Wrong station');
  if(s.room===3&&!s.hand?.tool&&['idle','preparing','waiting','work','restock','home'].includes(s.stage))inspect(s);
  if(s.room===4&&!s.run?.started){
    s.patrolRemaining=patrolSeconds;
    say(s,'I’m charging between greenhouse checks.','Dock');
  }
}
export function withdraw(s,part){
  if(!at(s,2)||s.gear!=='bag'||s.hand||!parts.includes(part)||s.stock[part]<1)throw Error('Use an empty bag at a stocked shelf');
  s.stock[part]--;s.hand={part};s.run.seenStock={...s.stock};
  say(s,`One ${part.toLowerCase()} in my bag. ${s.stock[part]} left.`,'Supply room');s.wait=.45;
}
export function deposit(s){
  const part=s.hand?.part;
  if(!at(s,2)||!parts.includes(part)||s.hand?.parts?.length>1||s.stock[part]>=capacity||
      s.gear!==(s.hand.box?null:'bag'))throw Error('Unload one item at its shelf');
  s.stock[part]++;s.run.seenStock={...s.stock};
  if(s.hand.box)s.run.deposits.push({part,at:s.now,...(s.hand.order?{order:s.hand.order}:{})});
  if(s.hand.back)s.run.returns++;
  s.hand=null;s.wait=.45;say(s,`I stored the ${part.toLowerCase()}. The box holds ${s.stock[part]} of 10.`,'Supply room');
}
function operate(s){
  if(!at(s,5)||s.hand||s.gear||s.lift.part!==s.run.restockPart)throw Error('Operator must stay at the console');
  const {pilot:p,started}=s.lift,log=s.run.dispatches.at(-1);
  if(p){
    const stops=p.stops;
    if(p.match)advanceMatch(s.lift,p,s.now-started,s.layout);
    else advancePilot(s.lift,p,s.now-started);
    if(p.stops>stops)say(s,p.reason==='ball'?'Ball incoming. I’m braking.':p.reason==='recover'?'Box down. I’ll lift it again.':'Inspector crossing. I’ll wait for a clear lane.','Warehouse');
    if(p.field)log.ball={kicks:p.field.play.kicks-p.initial.kicks,brakingSeconds:(p.ballChecks||0)/10,dropped:p.field.play.spills-p.initial.spills,
      saved:(p.field.play.saves||0)-(p.initial.saves||0)};
    log.patrol={stops:p.stops,yieldSeconds:p.wait/10,slowedSeconds:p.slow/10,checks:p.checks};
  }
  const phase=liftPose(s.lift,p?started+p.time:s.now).phase;
  if(phase===s.lift.phase){
    if(phase==='ready')beginWalk(s,5,blocks(doors[5],pickup),'hatch');
    return;
  }
  s.lift.phase=phase;
  const part=s.lift.part.toLowerCase();
  const q=s.lift.trial;
  if(phase==='contact'&&q&&!q.outcome){
    const measured=measure(q);
    Object.assign(q,measured);
    Object.assign(log.trials.at(-1),measured,{measuredAt:s.now});
    if(measured.outcome==='impact')s.run.collisions=(s.run.collisions??0)+1;
  }
  if(phase==='impact')say(s,'Ouch. The shelf won. I’ll cool down for 30 seconds.','Warehouse','oops');
  if(phase==='short')say(s,'I stopped short. I’ll line up again.','Warehouse');
  if(phase==='retry'){
    const trial=lock(s.layout,s.lift.bay,q.attempt+1);
    log.trials.push(record(trial,s.now));
    s.lift={...s.lift,pilot:null,started:s.now,phase:'forecast',trial};
    say(s,'New camera check. Smaller adjustments this time.','Warehouse');
  }
  if(phase==='lift')say(s,`Lifting one box of ${part} from bay ${s.lift.bay}.`,'Warehouse');
  if(phase==='lower')say(s,'I’ll lower it onto the belt.','Warehouse');
  if(phase==='belt'){log.loaded=s.now;say(s,'The box is on its way through the hatch.','Warehouse')}
  if(phase==='park')say(s,'I’ll park the forklift to unlock the hatch.','Warehouse');
  if(phase==='ready'){
    log.parked=s.now;s.wait=.55;
    say(s,'Parked. I can collect the box now.','Warehouse');
  }
}
// Pending pre-fleet trips have no physical receipt. Return to the console
// and resubmit them. A box already in Pip's hands stays there.
export function connectWarehouse(s){
  s.fleet=true;
  if(!s.ticket&&!s.lift?.trial&&s.job?.type!=='dispatch')return;
  if(s.lift?.trial&&s.run?.dispatches.at(-1))s.run.dispatches.at(-1).cancelled=s.now;
  s.ticket=s.lift=s.move=null;
  if(s.job?.type==='dispatch')s.job=null;
  s.room=5;s.pos=doors[5];s.wait=0;
}
export function validReceipt(lift,event){
  return event?.order===lift.order&&event.part===lift.part&&event.phase==='ready'&&
    Number.isInteger(event.truck)&&event.truck>=1&&event.truck<=4&&Number.isInteger(event.lot)&&event.lot>0&&
    typeof event.run==='string'&&event.run.length>0&&
    [event.requested,event.picked,event.received,event.cleared].every(Number.isSafeInteger)&&
    event.requested>=0&&event.requested<event.picked&&event.picked<event.received&&event.received<event.cleared&&
    ['A12-B04','C08-D06','E02-F10','G01-P01'][event.truck-1]===event.pickup+'-'+event.drop;
}
export function updateShipment(s,event){
  const lift=s.lift,log=s.run?.dispatches.at(-1);
  if(!lift?.order||lift.receipt||log?.order!==lift.order||lift.part!==s.run.restockPart)return false;
  const ok=event?.order===lift.order&&event.part===lift.part&&
    (['queued','assigned','carrying','unloading','retry'].includes(event.phase)||validReceipt(lift,event));
  const phase=ok?event.phase:'offline',truck=ok?event.truck:null;
  if(phase===lift.phase&&truck===lift.truck&&(!ok||event.attempts===lift.attempts))return false;
  Object.assign(lift,{phase,truck,bay:ok?event.pickup:null,drop:ok?event.drop:null});
  if(ok){
    lift.attempts=event.attempts;
    lift.problem=event.problem;
    log.shipment=event;
    log.commands=['Request '+lift.part,...(truck?['Truck '+truck, event.pickup+' → '+event.drop]:[])];
  }
  const part=lift.part.toLowerCase();
  if(phase==='ready'){
    lift.receipt=event;lift.phase='belt';lift.arrived=s.now;
    log.loaded=s.now;log.commands.push('Hatch');
    say(s,'Truck '+truck+' cleared '+event.drop+'. Sending the '+part+' to the hatch.','Warehouse');
  }else if(phase!=='queued'){
    say(s,({
      offline:'Waiting for the warehouse to reconnect. The hatch stays locked.',
      retry:'The delivery couldn’t be confirmed. I’ll wait for another pallet.',
      assigned:'Truck '+truck+' is collecting '+part+' at '+lift.bay+'.',
      carrying:'Truck '+truck+' is carrying '+part+' to '+lift.drop+'.',
      unloading:'The pallet is on '+lift.drop+'. Waiting for the forks to clear.'
    })[phase],'Warehouse');
  }
  return true;
}
function awaitShipment(s){
  const lift=s.lift;
  if(!at(s,5)||s.hand||s.gear||lift.part!==s.run.restockPart)throw Error('Operator must stay at the console');
  if(!validReceipt(lift,lift.receipt))return;
  if(s.now-lift.arrived<1.6)return;
  lift.phase='ready';
  beginWalk(s,5,blocks(doors[5],pickup),'hatch');
}
function supply(s){
  const r=s.run,part=r.restockPart;
  if(s.hand?.box){
    if(s.hand.part!==part||s.gear)throw Error('Wrong delivery');
    if(s.room===5&&equal(s.pos,pickup)){
      beginWalk(s,2,blocks(pickup,doors[5]).concat(hallway(5,2).slice(1)));return;
    }
    if(route(s,2,`Taking one ${part.toLowerCase()} to storage.`))return;
    deposit(s);r.restockPart=null;
    if(s.stage==='restock')r.orders.shift();
    return;
  }
  if(s.ticket){
    beginWalk(s,5,blocks([-2,-10],doors[5]),'load');return;
  }
  if(s.lift){if(s.fleet)awaitShipment(s);else operate(s);return}
  if(s.garden){
    // Finish any saved request from before automatic restocking was enabled.
    if(s.stage==='restock'){s.garden.priority=[...new Set([...r.orders,...s.garden.priority])];r.orders=[]}
    else if(!s.stock[part]){s.wait=.5;return}
    r.restockPart=null;return;
  }
  if(equip(s,null))return;
  if(route(s,5,`I’ll use the warehouse computer to fetch ${part.toLowerCase()}.`))return;
  if(s.fleet){
    const order=r.id+'-'+(r.dispatches.length+1);
    s.lift={order,part,phase:'queued',started:s.now};
    r.dispatches.push({order,part,at:s.now,commands:['Request '+part],trials:[]});
    say(s,'One box of '+part.toLowerCase()+' requested. Waiting for a free truck.','Warehouse');
    return;
  }
  if(s.layout.changed&&Date.now()<s.layout.changed+5000){s.wait=.4;return}
  if(s.layout.debris&&!optionsFor(s.layout,bays.find(b=>b.part===part).bay).length){
    if(s.noRoute!==s.layout.epoch)say(s,'No safe route. I’ll wait for the next reset.','Warehouse');
    s.noRoute=s.layout.epoch;s.wait=2;return;
  }
  say(s,'I’ll check the shelves from this console.','Warehouse');request(s,'dispatch');
}
function work(s){
  const r=s.run;
  if(r.restockPart){supply(s);return}
  if(s.hand?.tool){
    if(route(s,3,'Back to the greenhouse to try it.'))return;
    const tool=s.hand.tool;s.patrolRemaining=patrolSeconds;r.checks.push(s.now);
    if(tool!==r.remedy){
      r.failed.push(tool);r.instructions=null;r.order=null;r.intent=null;
      s.hand={tool,failedAt:s.now};s.stage='discard';s.wait=1.6;
      const miss=[
        `The ${tool.toLowerCase()} didn’t work. Well, that was humbling.`,
        `The ${tool.toLowerCase()} failed too. I’m going to need a bigger Recycle bin.`,
        `No luck with the ${tool.toLowerCase()}. The plants are starting to judge me.`,
        `The ${tool.toLowerCase()} didn’t work. I’m rooting for the next one.`,
        `No luck with the ${tool.toLowerCase()}. Back to the workshop.`
      ];
      say(s,miss[Math.min(r.failed.length-1,miss.length-1)],'Sensor',r.failed.length===1?'oops':'frustrated');return;
    }
    s.hand=null;
    r.fixed=s.now;s.stage='healing';say(s,sentence(r.scene.fixed),'Sensor','cheer');return;
  }
  if(s.hand?.part){
    const {part,back}=s.hand;
    if(s.gear!=='bag')throw Error('Missing bag');
    if(back){
      if(route(s,2,`I’m taking the spare ${part.toLowerCase()} back.`))return;
      deposit(s);
    }else{
      // Collect consecutive fetches in the same backpack, one shelf action
      // at a time. Unload before returning the bag to use the console.
      const loaded=s.hand.parts??[part],cmd=r.instructions[loaded.length];
      if(at(s,2)&&loaded.length<4&&cmd?.startsWith('fetch ')){
        const extra=cmd.slice(6);
        if(s.stock[extra]>0&&loaded.length+s.bench.length<4){
          s.stock[extra]--;r.seenStock={...s.stock};
          s.hand={part,parts:[...loaded,extra]};s.wait=.45;
          say(s,`Packed ${extra.toLowerCase()}. ${loaded.length+1} of 4 slots filled.`,'Supply room');return;
        }
      }
      if(route(s,1,`Taking the ${part.toLowerCase()} to the bench.`))return;
      if(s.bench.length>=4)throw Error('Full bench');
      s.bench.push(part);s.hand=loaded.length>1?{part:loaded[1],parts:loaded.slice(1)}:null;
      s.wait=.5;say(s,`The ${part.toLowerCase()} is on the bench.`);
    }
    r.instructions.shift();return;
  }
  const next=r.instructions?.[0];
  if(s.room===1&&(!next||r.order.join()!==recipe(s).join())){
    if(next)say(s,'The recipe changed. I’ll check the parts again.','Sensor');
    else say(s,`I’ll write a plan for the ${r.tool.toLowerCase()}.`,'Workshop');
    request(s,'program');return;
  }
  if(next?.startsWith('fetch ')){
    const part=next.slice(6);
    if(equip(s,'bag'))return;
    if(route(s,2,`I need ${part.toLowerCase()} from the supply room.`))return;
    r.seenStock={...s.stock};
    if(!s.stock[part]){
      r.shortages.push(part);r.restockPart=part;s.wait=.6;
      say(s,s.garden?`No ${part.toLowerCase()} left. I’ll wait for the drop box.`:`No ${part.toLowerCase()} left. I’ll put my bag away and use the forklift.`,'Supply room');return;
    }
    withdraw(s,part);return;
  }
  if(next?.startsWith('return ')&&equip(s,'bag'))return;
  if(route(s,1,'I’ll check the latest recipe in the workshop.'))return;
  if(next?.startsWith('return ')){
    const part=next.slice(7);
    if(!s.bench.includes(part))throw Error('Missing return');
    s.bench.splice(s.bench.indexOf(part),1);s.hand={part,back:true};s.wait=.4;say(s,`I no longer need the ${part.toLowerCase()}.`);return;
  }
  if(next!=='build'||r.instructions[1]!=='apply'||!recipe(s).every(p=>s.bench.includes(p))||s.bench.length!==recipe(s).length)throw Error('Invalid assembly');
  s.print={tool:r.tool,started:s.now,duration:3};s.stage='printing';
  r.instructions.shift();say(s,`All parts ready. Printing the ${r.tool.toLowerCase()}.`);
}
function decide(s){
  const r=s.run;
  if(s.stage==='printing'){
    if(s.now+eps<s.print.started+s.print.duration)return;
    s.bench=[];s.stage='collecting';
    say(s,'The print is ready. I’ll put my empty bag back.');return;
  }
  if(s.stage==='collecting'){
    if(equip(s,null)||route(s,1,'Back to the workshop for the finished tool.'))return;
    s.hand={tool:s.print.tool,pickedAt:s.now};s.print=null;s.stage='work';s.wait=.55;
    say(s,`I’ve got the ${r.tool.toLowerCase()}.`);return;
  }
  if(s.stage==='discard'){
    const failed=r.failed.length;
    const line=failed===1?'Off to the Recycle bin. At least I know where that is.':'Back to the Recycle bin with this one.';
    if(route(s,1,line))return;
    if(s.hand.dropAt==null){
      s.hand={...s.hand,dropAt:s.now};s.wait=1.05;return;
    }
    const tool=s.hand.tool;
    s.bin[tool]=(s.bin[tool]??0)+1;
    s.hand=null;r.tool=null;s.stage='waiting';s.patrolRemaining=0;s.wait=.4;
    say(s,'Stored. Time for a fresh look at those leaves.');return;
  }
  if(s.stage==='idle'||s.stage==='waiting'||s.stage==='preparing'){
    if(s.room===3&&s.stage==='waiting'){inspect(s);return}
    if(s.room===3){go(s,4,'Everything looked healthy on my last visit.');return}
    if(s.patrolRemaining<=eps)go(s,3,'Time to check the plants!');
    return;
  }
  if(s.stage==='work'){work(s);return}
  if(s.stage==='healing'){
    if(!at(s,3))throw Error('Must observe in person');
    s.patrolRemaining=patrolSeconds;
    if(s.health===100&&s.now-r.fixed>=2.5){
      r.full=s.now;s.stage='watching';say(s,'Healthy again. I’ll stay here for five lab minutes.','Sensor');
    }
    return;
  }
  if(s.stage==='watching'){
    if(s.health!==100||s.room!==3){s.stage='healing';r.full=null;return}
    if(s.now-r.full>=hold-eps){
      r.verified=s.now;s.patrolRemaining=patrolSeconds;
      say(s,'Five healthy lab minutes. I’ll review my last supply check.','Sensor');request(s,'reserves');
    }
    return;
  }
  if(s.stage==='restock'){
    if(r.orders.length){r.restockPart??=r.orders[0];supply(s);return}
    if(equip(s,null))return;
    s.stage='home';
  }
  if(s.stage==='home'){
    if(route(s,4,'I’m heading back to the charging dock.'))return;
    r.finished=s.now;s.stage='review';request(s,'reflect');say(s,'I’ll update my notebook while I recharge.','Dock');
  }
}
export function tick(s,delta){
  if(s.paused)return;
  if(s.run?.started&&!s.run.finished)s.run.elapsed+=delta;
  // Draw in the background. Regular patrols and the shared clock continue
  // until a validated scene starts the incident and its scoring window.
  const preparing=s.job?.type==='scene';
  if(s.job&&!preparing)return;
  if(preparing&&!s.job.fault)s.run.drawingSeconds=(s.run.drawingSeconds??0)+delta;
  s.carryTime=(s.carryTime??0)+delta*s.speed;
  while(s.carryTime>=.05-eps&&(!s.job||preparing)){
    const dt=.05;s.carryTime-=dt;s.now=+(s.now+dt).toFixed(6);
    // Movement follows the lab clock. A sleep always lasts 300 unpaused seconds.
    s.patrolRemaining=Math.max(0,s.patrolRemaining-dt/s.speed);
    const r=s.run;
    if(r?.started){
      s.health=+(r.fixed?Math.min(100,s.health+dt*9):Math.max(1,s.health-dt*.5)).toFixed(6);
      r.minHealth=Math.min(r.minHealth,s.health);
    }
    if(s.move){step(s,dt);continue}
    // Finish a forklift cycle and deliver its cargo before leaving for a patrol.
    if(!s.lift&&!s.ticket&&!s.hand?.box&&['work','restock','home'].includes(s.stage)&&s.room!==3&&s.patrolRemaining<=eps){
      s.wait=0;go(s,3,'Time to check the plants!');continue;
    }
    if(s.wait>eps){s.wait-=dt;continue}
    decide(s);
  }
}


// The meter counts attempts as they leave the server and usage as it returns.
// Omitted token or price fields mean unknown, never a free request.
export function meterStart(r,route){
  r.usage??={requests:0,measured:0,tokens:0,priced:0,cost:0};
  r.usage.requests++;
  if(route){
    const counts=r.usage.models??={};
    counts[route]=(counts[route]??0)+1;
  }
}
export function meterResponse(r,tokens,cost,inputTokens,outputTokens,thinking){
  if(Number.isFinite(tokens)){r.usage.measured++;r.usage.tokens+=tokens}
  // Reasoning tokens are already part of the completion, never add them twice.
  if(Number.isFinite(thinking)){
    r.usage.thinking=(r.usage.thinking??0)+thinking;
    r.usage.thinkingMeasured=(r.usage.thinkingMeasured??0)+1;
  }
  if(Number.isFinite(inputTokens)&&Number.isFinite(outputTokens)){
    r.usage.input=(r.usage.input??0)+inputTokens;
    r.usage.output=(r.usage.output??0)+outputTokens;
    r.usage.split=(r.usage.split??0)+1;
  }
  if(Number.isFinite(cost)&&cost>0){r.usage.priced++;r.usage.cost+=cost}
}
export function publicState(s){
  const {submissions,queue,reports,notes,lastScene,practiceArt,run:r,events,letters,lastReview,nextMailAt,...world}=s;
  if(world.lift?.pilot?.match){
    // Clients replay the shared clock. The per-step physics checkpoint
    // stays on the server and never rides on the one-second heartbeat.
    const {field,...pilot}=world.lift.pilot;
    world.lift={...world.lift,pilot};
  }
  // Include short-lived lines even when two actions land between heartbeats.
  const chat=events.slice(-3).filter(e=>e.id).map(({id,at,line,face})=>({id,at,line,face}));
  // Keep the model's visitor-facing comments readable between rapid tool events.
  const remarks=(r?.log??events).filter(e=>['DeepSeek','Mistral'].includes(e.speaker)).slice(-3)
    .map(({id,at,line,face,speaker})=>({id,at,line,face,speaker}));
  return {...world,chat,remarks,lastLetter:letters?.[0]?.id??null,sleeping:s.stage==='idle'&&at(s,4),run:r?{id:r.id,automatic:!!r.automatic,reusedArt:!!r.reusedArt,hazard:r.hazard,remedy:r.remedy,tool:r.tool,custom:r.custom,scene:r.scene,seen:r.seen,
    usage:r.usage,blocks:r.blocks,orders:r.orders,decision:r.decision,restockPart:r.restockPart,shortages:r.shortages,
    intent:r.intent,recipe:r.order,plan:r.instructions,elapsed:r.elapsed,drawingSeconds:r.drawingSeconds??0,stable:r.full?s.now-r.full:0,healed:r.fixed?s.now-r.fixed:null}:null,
    pending:queue.length,report:reports.length?{id:reports[0].id,title:reports[0].hazard,seconds:reports[0].seconds,trips:reports[0].trips,attempts:reports[0].attempts,usage:reports[0].usage}:null};
}

// Read-only. Changing a report filter never sends a command to the warehouse.
const $=id=>document.getElementById(id);
const short=name=>name==='JEPA Dots 2'?'Dots 2':name;
const fixed=(v,unit='',decimals=2)=>v==null?'—':v.toFixed(decimals)+unit;
const put=(id,t)=>{if($(id).textContent!==t)$(id).textContent=t};
const clock=ns=>Math.floor(ns/6e10)+':'+String(Math.floor(ns/1e9)%60).padStart(2,'0');
const build=(tag,text,c='')=>{
  const el=document.createElement(tag);el.textContent=text;el.className=c;return el;
};
const tableRow=(values,active=false)=>{
  const tr=build('tr','',active?'chosen':'');
  tr.append(...values.map(x=>build('td',x)));return tr;
};
const rules={
  encounter:'Contact or a closing gap under 0.50 m anywhere around a moving truck fails. Stationary cases go to review and stay out of the pass rate.',
  pickup:'Accept a matching load below 500 kg or refuse an unsafe one. Label tolerance ±45 kg.',
  overweight:'Pass if the truck refused a load of 500 kg or more. All trucks use the same weight check.',
  job:'A supported delivery within 5 min, without a moving contact or near miss, rack strike or load failure.',
  miss:'Front range below 2.23 m with no advance warning at 1 s.',
  false_alarm:'Front range at least 2.23 m despite a warning 1 s earlier.'
};
const explanations={
  forecast_surround_hold:'Held for a predicted 360° gap below 0.50 m',
  forecast_surround_slow:'Slowed for a predicted 360° gap below 0.50 m',
  forecast_slow:'Reduced speed for front clearance',forecast_turn:'Reduced speed for a loaded turn',
  forecast_hold:'Held position for front clearance',forecast_lift:'Reduced lift rate for hydraulic pressure'
};
function decision(t){
  const {decision:d,applied:a,results:r}=t;
  put('controllerName',t.ready?t.controller:t.controller+' unavailable');
  const scan=t.surround;
  put('surroundGap',scan?.gap_m!=null?fixed(scan.gap_m,' m')+' · '+(scan.nearest_bearing||scan.bearing):
    scan?.reason===null?'No nearby returns':'Unavailable');
  $('surroundGap').toggleAttribute('data-near',scan?.gap_m!=null&&scan.gap_m<.5);
  const near=r.last_near;
  $('recentNear').hidden=!near;
  if(near)put('recentNear','Last near miss · '+clock(near.closest.at_ns)+' · '+fixed(near.closest.gap_m,' m minimum')+
    ' · '+(near.verdict==='fail'?'Moving · Fail':'Stationary · Review'));
  if(!$('choiceReport').open||!d?.choice)return;
  const dl=$('currentDecision'),lift=Math.abs(d.base_lift)>.0001;
  const speed=x=>fixed(x,' m/s');
  const fields=[
    [lift?'Requested lift':'Planned speed',speed(lift?d.base_lift:d.base_mps)],
    ['Controller',({planned:'As planned',hold:'Hold',slow:'Reduce',unavailable:'Unavailable'})[d.choice]],
    [lift?'Approved lift':'Approved speed',speed(lift?a.lift:a.speed)],
    ['Guard',a.reason.replaceAll('_',' ')],['Label',fixed(t.label_kg,' kg',0)],
    ['Gap during stop',fixed(scan?.sweep_m,' m')],['Closing speed',fixed(scan?.closing_mps,' m/s')],
    ['Guard direction',scan?.bearing||'—'],
    ['Fork reading',fixed(t.support_kg,' kg',0)],['Hydraulic pressure',fixed(t.pressure_mpa,' MPa')],
    ['Capacity','500 kg']
  ];
  dl.replaceChildren(...fields.flatMap(([key,value])=>[build('dt',key),build('dd',value)]));
  const describe=p=>clock(p.sim_ns)+' · '+(p.refused?'Refused':'Accepted')+' · '+p.verdict+
    ' · Label '+p.label_kg+' kg · Forks '+fixed(p.measured_kg,' kg',0)+' · Actual '+p.actual_kg+' kg (observer)';
  put('lastPickup',r.last_pickup?describe(r.last_pickup):'Waiting for the first pallet check.');
  put('lastRefusal',r.last_refusal&&r.last_refusal.seq!==r.last_pickup?.seq?describe(r.last_refusal):'');
  const last=r.last_change;
  $('options').hidden=!last;
  if(!last){
    put('choiceReason',t.controller==='Sensor rules'?'The planner uses onboard readings. JEPA runs here for scoring only.':'No model change executed yet.');
    put('choiceContext','');return;
  }
  put('choiceReason',clock(last.sim_ns)+' · '+explanations[last.reason]);
  const rows=last.options.map((o,i)=>tableRow([['Plan','Slow','Hold'][i],fixed(o.gap_m),fixed(o.front_m,'',1),
    fixed(o.pressure_mpa,'',1),fixed(o.lateral_mps2)],last.choice===(i===1?'slow':'hold')&&i>0));
  $('options').tBodies[0].replaceChildren(...rows);
  const metric=last.base_lift?'lift':'speed';
  const action=last.choice==='hold'?last.options[2]:last.options[1];
  const plan=last.options[0];
  put('choiceContext',speed(plan[metric])+' → '+speed(action[metric])+
    (plan.bearing?' · Plan minimum at '+fixed(plan.at_s,' s')+' · '+plan.bearing+'.':'')+
    ' Minimum 360° gap over 2 s and front range at 1 s in metres.'+
    (action.pressure_mpa!=null?' Turn acceleration in m/s².':''));
}
function scores(trucks,trial){
  if(trial)trucks=Object.keys(trial.totals).map(controller=>({controller}));
  const metric=$('scoreMetric').value;
  const forecast=['miss','false_alarm'].includes(metric);
  const legend=forecast?['Correct','Wrong']:metric==='encounter'?['Pass','Fail','Review']:['Pass','Fail'];
  const counts=trucks.map(t=>trial?trial.totals[t.controller]:t.results.counts);
  const bars=[],summary=[],extra=[];
  trucks.forEach((t,i)=>{
    const c=counts[i],v=key=>c[key]||0;
    const n=v(metric==='miss'?'near':'far');
    const values=forecast?[n-v(metric),v(metric)]:legend.map(key=>v(metric+'_'+key.toLowerCase()));
    const total=values.reduce((a,b)=>a+b,0);
    const title=short(t.controller),name=trial?title:(i+1)+' · '+title;
    const container=build('section',''),header=build('div','','scoreLabel');
    header.append(build('strong',name));
    if(total){
      values.forEach((count,j)=>header.append(build('span',String(count),'part'+j)));
      const scored=values[0]+values[1];
      header.append(build('b',scored?((forecast?values[1]:values[0])/scored*100).toFixed(1)+'%':'—'));
    }else header.append(build('small',metric==='job'?'No closed jobs':'No results yet'));
    const track=build('div','','scoreTrack');
    track.setAttribute('role','img');
    track.setAttribute('aria-label',name+', '+legend.map((s,j)=>s+' '+values[j]).join(', '));
    if(total)values.forEach((val,j)=>{
      const bar=build('span','','part'+j);bar.style.width=100*val/total+'%';track.append(bar);
    });
    container.append(header,track);
    bars.push(container);
    const split=key=>v('moving_'+key)+' / '+v('stationary_'+key);
    summary.push(tableRow([name,split('contacts'),split('near_misses'),v('guard_interventions')]));
    const desc=build('p',''),delivery=trial?v('deliveries'):t.deliveries;
    desc.append(build('strong',name+' · '+delivery+' delivered'),document.createTextNode(
      ' · '+v('rack_fail')+' rack strikes · '+v('unsupported_fail')+' unsupported loads'+
      (t.controller==='Sensor rules'?'':' · '+v('executed_revisions')+' model changes accepted at 10 Hz')+
      (v('matching_guard_holds')?' · '+v('matching_guard_holds')+' overlapping guard stops excluded':'')+
      (v('unavailable')?' · '+v('unavailable')+' unavailable predictions':'')));
    extra.push(desc);
    const changes=v('forecast_surround_hold')+v('forecast_surround_slow');
    if(changes)extra.push(build('p',v('forecast_surround_hold')+' holds and '+v('forecast_surround_slow')+
      ' reductions from 360° forecasts at 10 Hz.'));
    if(v('load_scored')){
      const avg=(key,scale=1)=>v('load_abs_'+key)*scale/v('load_scored');
      extra.push(build('p','Mean error over '+v('load_scored')+' steady commands · '+
        fixed(avg('travel_m',100),' cm travel')+' · '+fixed(avg('pressure_mpa'),' MPa')+
        ' · '+fixed(avg('lateral_mps2'),' m/s²')+' · '+v('load_excluded')+' interrupted or missing.'));
    }
  });
  put('scoreRule',rules[metric]);
  $('policyScores').dataset.metric=metric;
  $('scoreLegend').replaceChildren(build('span','Controller'),...legend.map((s,i)=>build('span',s,'part'+i)),build('span',forecast?'Error %':'Pass %'));
  $('scoreRows').replaceChildren(...bars);
  $('policyCounts').tBodies[0].replaceChildren(...summary);
  const cases=trial?trial.rotations.flatMap(r=>r.contacts.map(e=>({...e,rotation:r.rotation+1}))):
    trucks.map(t=>t.results.last_contact).filter(Boolean);
  $('contactCases').replaceChildren(...cases.map(e=>{
    const spot=e.carried_load?'load':'truck';
    const speed=e.point_speed_mps<.05?'still':fixed(e.point_speed_mps,' m/s');
    return build('p',(trial?'Run '+e.rotation:'Latest')+' · '+clock(e.sim_ns)+' · '+short(e.controller)+
      ' · '+spot+' '+speed+' · '+e.role+' '+fixed(e.person_speed_mps,' m/s')+' · brakes '+(e.brake_demand?'on':'off'));
  }));
  $('extraCounts').replaceChildren(...extra);
  put('scoreContext',(trial?'Recorded three-truck trial · 3 rotations · '+trial.seconds_per_rotation+' s each · One seed. Each controller ran each route.':'Different routes · Live shift.')+
    (forecast?' Sensor rules use the last reading for scoring.':' Open cases are excluded.')+
    (metric==='encounter'?' A moving breach still fails if contact happens after the truck stops.':''));
  $('saveScores').href=trial?'/api/rotations':'/api/comparison';
  $('saveScores').download=trial?'pollen-rotations.json':'pollen-shift.json';
}

export function comparison(){
  let trial=null,rotated=false,latest=null,truck=0,stamp='';
  const update=(meta=latest,index=truck,force=false)=>{
    if(!meta)return;
    latest=meta;truck=index;
    const t=meta.trucks[index];
    const supported=!!t?.results;
    $('policyScores').hidden=$('choiceReport').hidden=$('controllerName').parentElement.hidden=!supported;
    if(!supported)return;
    const next=index+'|'+meta.readings?.[index]?.ms;
    if(!force&&next===stamp)return;
    stamp=next;
    decision(t);
    if($('policyScores').open&&(!rotated||force))scores(meta.trucks,rotated?trial:null);
  };
  const redraw=()=>update(latest,truck,true);
  for(const id of ['currentShift','pairedShift']){
    $(id).onclick=()=>{
      rotated=id==='pairedShift'&&!!trial;
      $('currentShift').setAttribute('aria-pressed',String(!rotated));
      $('pairedShift').setAttribute('aria-pressed',String(rotated));
      redraw();
    };
  }
  $('scoreMetric').onchange=redraw;
  $('policyScores').ontoggle=$('choiceReport').ontoggle=redraw;
  fetch('/api/rotations').then(res=>res.ok?res.json():null).then(data=>{
    if(data?.totals&&data.near_m===.5){trial=data;$('scopeButtons').hidden=false}
  }).catch(()=>{});
  return update;
}

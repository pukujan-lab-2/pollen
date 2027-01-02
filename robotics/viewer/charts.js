// Plot the same 36 sector minima the models see. No scene or actor poses enter these plots.
const byId=id=>document.getElementById(id);
const colors=['#6fffd5','#65bcff','#ffbc70'];
const values=row=>[row.front,row.expected['JEPA Dots 2'],row.expected['H-JEPA']];
const meters=v=>v==null?'—':v.toFixed(1)+' m';
const range=v=>v>=20?'No return':meters(v);
const tau=Math.PI*2;

function drawScan(row,truck){
  const canvas=byId('polar'),c=canvas.getContext('2d'),r=+byId('radius').value;
  const bins=row?.polar_m??[],valid=bins.length===36;
  // Bearings start at the nose and increase toward the driver's left.
  const sides=valid?[Math.min(...bins.slice(5,13)),Math.min(...bins.slice(23,31))]:[null,null];
  const numbers=[valid?truck.front_m:null,valid?truck.rear_m:null,...sides];
  ['ahead','behind','port','starboard'].forEach((id,i)=>byId(id).textContent=range(numbers[i]));
  c.setTransform(2,0,0,2,150,132);
  c.clearRect(-75,-66,150,132);
  c.beginPath();c.arc(0,0,54,0,tau);c.fillStyle='#091c32';c.fill();
  c.strokeStyle='#466980';c.lineWidth=.9;
  for(const dist of [18,36,54]){
    c.beginPath();c.arc(0,0,dist,0,tau);c.stroke();
  }
  c.beginPath();c.moveTo(-54,0);c.lineTo(54,0);c.moveTo(0,-54);c.lineTo(0,54);c.stroke();
  c.fillStyle='#e5f3ff';c.font='600 12px Manrope, sans-serif';
  c.textAlign='center';c.textBaseline='middle';
  for(const [label,x,y] of [['F',0,-60],['R',64,0],['L',-64,0],['B',0,61]])c.fillText(label,x,y);
  for(const [i,d] of bins.entries()){
    if(d>=20||d>r)continue;
    const angle=-Math.PI/2-tau*(i+.5)/36, radius=54*d/r;
    c.beginPath();c.moveTo(0,0);c.arc(0,0,radius,angle-.082,angle+.082);c.closePath();
    c.fillStyle='#45ddc833';c.fill();
    c.beginPath();c.arc(0,0,radius,angle-.081,angle+.081);
    c.strokeStyle=colors[0];c.lineWidth=2.5;c.stroke();
  }
  c.fillStyle='#f2f8ff';
  c.beginPath();c.moveTo(0,-5);c.lineTo(3.8,4);c.lineTo(0,2);c.lineTo(-3.8,4);c.fill();
  canvas.setAttribute('aria-label',valid?'360 degree scan, front up. '+r+' metre radius. Blank sectors have no return within view.':'Waiting for LiDAR');
}

function drawPlot(rows,cursor){
  const canvas=byId('forecastPlot'),c=canvas.getContext('2d'),out=byId('plotReadout');
  c.setTransform(2,0,0,2,0,0);c.clearRect(0,0,300,98);
  const end=rows.at(-1)?.ms??0;
  const x=ms=>294-(end-ms)*265/12000,y=value=>74-value*3.2;
  c.font='11px Manrope, sans-serif';c.textAlign='right';c.textBaseline='middle';
  c.fillStyle='#adc6dc';c.strokeStyle='#365067';c.lineWidth=.8;
  for(const level of [20,10,0]){
    c.fillText(level===20?'20 m':level,26,y(level));
    c.beginPath();c.moveTo(30,y(level));c.lineTo(294,y(level));c.stroke();
  }
  for(const [label,at,align] of [['−12 s',29,'left'],['−6 s',161,'center'],['Now',294,'right']]){
    c.textAlign=align;c.fillText(label,at,89);
  }
  c.lineJoin='round';
  // A missing frame is a gap, not a straight-line measurement.
  for(const i of [2,1,0]){
    c.strokeStyle=colors[i];c.lineWidth=i===0?1.85:1.45;
    c.beginPath();let last;
    for(const row of rows){
      const v=values(row)[i];
      if(v==null){last=null;continue}
      if(last&&row.ms-last.ms===100)c.lineTo(x(row.ms),y(v));
      else c.moveTo(x(row.ms),y(v));
      last=row;
    }
    c.stroke();
  }
  out.hidden=cursor==null||!rows.length;
  if(!out.hidden){
    const row=rows.reduce((best,p)=>Math.abs(x(p.ms)-cursor)<Math.abs(x(best.ms)-cursor)?p:best);
    const xx=x(row.ms);
    c.beginPath();c.strokeStyle='#acc6dd';c.lineWidth=1;c.moveTo(xx,6);c.lineTo(xx,78);c.stroke();
    const data=values(row);
    data.forEach((v,i)=>{
      if(v==null)return;
      c.beginPath();c.fillStyle=colors[i];c.arc(xx,y(v),3,0,tau);c.fill();
    });
    out.textContent=((end-row.ms)/1000).toFixed(1)+' s ago · '+data.map((v,i)=>i?meters(v):range(v)).join(' / ');
  }
}

export function sensorCharts(){
  const plot=byId('forecastPlot'),radius=byId('radius');
  const report=byId('trialSummary'),forecasts=byId('predictions');
  const jump=document.createElement('button');
  jump.id='jumpChart';jump.type='button';jump.textContent='Forecast ↓';
  byId('dismissReport').before(jump);
  const pastScan=()=>forecasts.getBoundingClientRect().top-report.getBoundingClientRect().top<80;
  report.addEventListener('scroll',()=>{jump.textContent=pastScan()?'LiDAR ↑':'Forecast ↓'});
  jump.onclick=()=>{
    if(pastScan())report.scrollTop=0;
    else report.scrollTop+=forecasts.getBoundingClientRect().top-report.getBoundingClientRect().top-report.querySelector('.reportHead').offsetHeight;
  };
  let history=[],last=null,selected=-1,cursor=null;
  function plotNow(){drawPlot(history[selected]??[],cursor)}
  radius.onchange=()=>{if(last)drawScan(last.row,last.truck)};
  plot.onpointermove=plot.onpointerdown=e=>{
    const box=plot.getBoundingClientRect();
    cursor=(e.clientX-box.left)*300/box.width;
    plotNow();
  };
  plot.onpointercancel=plot.onblur=()=>{cursor=null;plotNow()};
  plot.onpointerleave=e=>{if(e.pointerType==='mouse')plot.onblur()};
  plot.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;
    e.preventDefault();
    cursor=e.key==='Escape'?null:Math.max(29,Math.min(294,(cursor??294)+(e.key==='ArrowLeft'?-1:1)*265/120));
    plotNow();
  };
  return {
    receive({meta,history:previous}){
      if(previous){history=previous;last=null;cursor=null}
      for(const [index,row] of (meta.readings??[]).entries()){
        if(!row)continue;
        const rows=history[index]??=[];
        if(row.ms<=rows.at(-1)?.ms)continue;
        const {ms,front,expected}=row;
        rows.push({ms,front,expected});
        while(rows[0].ms<ms-12000)rows.shift();
      }
    },
    paint(meta,index){
      const row=meta.readings?.[index],truck=meta.trucks[index];
      if(index!==selected){selected=index;cursor=null}
      else if(last&&last.row?.ms===row?.ms)return;
      last={row,truck};
      jump.hidden=!Object.keys(truck.forecasts).length;
      byId('dotsKey').hidden=truck.forecasts['JEPA Dots 2']==null;
      byId('hierarchyKey').hidden=truck.forecasts['H-JEPA']==null;
      drawScan(row,truck);plotNow();
    }
  };
}

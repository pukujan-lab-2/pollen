import {portrait} from './dialogue.js';

const $=id=>document.getElementById(id);
const slides=[
  ['Meet Pip','One robot, five rooms and a greenhouse full of thirsty plants. Everyone here is watching the same Pip.'],
  ['Give Pip a problem','When the lab is free, choose New experiment. You pick the problem and the fix. Pip gets clues and has to build the right tool.'],
  ['Mind the boxes','Pip requests supplies when a shelf runs low. One of three trucks collects a pallet and takes it to a receiving shelf.','route'],
  ['Hard hats, one ball','Open the warehouse to follow a truck, see its sensors or flick the ball. Everyone sees the same floor, including the deliveries Pip is waiting for.','kick']
];
const replaySlides=[
  ['Aim for the cargo','Flick the ball at the cargo before the clamps close. A gold glass means the box sounds fragile. A red crack means something may have broken.','kick'],
  ['Watch the yellow dots','They show where the ball might go. An inspector can pick it up, change their mind or take a shot. Watch the dots change after a kick.','arc'],
  ['Can you beat physics?','Open Sensor report to see how far each forecast missed the ball after one second. The model and a physics formula get the same clues. Lower wins.'],
  ['Mystery delivery','Tap an orange box to see its QR code. The truck sees ?? until it gets a clear view. It needs an empty slot in the matching bay.','route'],
  ['Ten ways to try','Choose All rooms to watch four routes at once. Tap a truck to ride along. Trial report shows all ten routes, including the ones that failed.']
];
// Short illustrations in the tour only. The warehouse itself always draws
// measured positions and current forecasts.
function picture(type){
  const route=type==='route',arc=type==='arc';
  const pallet=(x,y)=>`<g transform="translate(${x} ${y})">
    <rect width="30" height="27" rx="4" fill="#f88743"/><path fill="#ffc67c" d="M2 1h26l-5 6H7z"/>
    <path stroke="#793c36" stroke-width="3" d="M6 2v24m18-24v24"/>
    <path fill="#fff3ca" d="M10 10h10v9H10z"/><path stroke="#73342d" stroke-width="2" d="M15 12v5"/></g>`;
  const truck=`<g fill="#71eaff" stroke-linejoin="round">
    <path stroke="#7eacc6" stroke-width="4" fill="none" d="M80 23v40h36"/>
    <path d="M28 60V46l31-3 12-12 5 9v20z"/><path d="M35 42V23h28l9 21" fill="none" stroke="#41bde5" stroke-width="5"/>
    <path d="M30 20h38" stroke="#98faff" stroke-width="5" stroke-linecap="round"/>
    <rect x="40" y="28" width="16" height="13" rx="5" fill="#d3fbff"/>
    <path stroke="#194864" stroke-width="5" d="M46 34h10"/>
    <circle cx="42" cy="61" r="9" fill="#10233b" stroke="#5196b4" stroke-width="3"/>
    <circle cx="68" cy="61" r="9" fill="#10233b" stroke="#5196b4" stroke-width="3"/>
    <rect x="85" y="35" width="29" height="26" rx="3" fill="#49cfde"/><path stroke="#fff4bc" stroke-width="6" d="M100 35v26"/></g>`;
  const worker=`<g stroke-linecap="round">
    <path stroke="#69aac0" stroke-width="7" d="M262 48l5 18m-12-18-14 10"/>
    <path stroke="#ff9938" stroke-width="7" d="M252 39l-10 5m20-8 11 7"/>
    <rect x="249" y="31" width="18" height="21" rx="4" fill="#ff9839"/>
    <path stroke="#fff3b7" stroke-width="3" d="M249 46h18m-12-13v13"/>
    <circle cx="258" cy="24" r="9" fill="#b77552"/><path stroke="#15263a" stroke-width="6" d="M248 26h12"/>
    <path fill="#ffdc53" d="M247 22a11 11 0 0 1 22 0z"/><path stroke="#ffe66a" stroke-width="4" d="M244 22h25"/></g>`;
  return `<svg viewBox="0 0 304 86" role="presentation">
    <path d="M0 70H304" stroke="#5981a5"/><path d="M0 78H304" stroke="#456481" stroke-width="2" stroke-dasharray="10 8"/>
    ${truck}${route?
      '<path d="M118 51h14q9 0 9-10V25q0-12 12-12h61q12 0 12 12v25h49m-9-9 9 9-9 9" fill="none" stroke="#5effd7" stroke-width="3" stroke-linejoin="round"/>'+pallet(156,43)+pallet(184,36):
      worker+'<path d="M231 60Q189 '+(arc?'-36':'-18')+' 121 49" stroke="#eaff79" stroke-width="3.5" stroke-linecap="round" stroke-dasharray=".1 9" fill="none"/><g class="tourKick"><circle cx="230" cy="60" r="9" fill="#eaff70"/><path d="M225 53q9 4 5 15m-8-6q6-6 16-2" stroke="#386345" stroke-width="1.7" fill="none"/></g>'}
  </svg>`;
}
export function tour(replay,camera,steps=replay?replaySlides:slides){
  const key='pollen.intro.1',panel=$('introTour');
  let index=0,previous;
  function show(i){
    const [title,copy,art]=steps[i];
    $('introArt').hidden=!art;
    $('introArt').innerHTML=art?picture(art):'';
    index=i;
    $('introFace').innerHTML=portrait(['cheer','thinking','calm'][i%3]);
    $('introCount').textContent=(i+1)+' / '+steps.length;
    $('introTitle').textContent=title;
    $('introCopy').textContent=copy;
    $('introNext').textContent=i===steps.length-1?'Got it':'Next';
    $('introPrevious').hidden=!i;
    $('introLink').hidden=replay||i!==steps.length-1;
    if(!replay)camera(['-1','0','5','5'][i]);
    panel.hidden=false;
  }
  function finish(){
    if(panel.hidden)return;
    panel.hidden=true;
    if(!replay){
      try{localStorage.setItem(key,'seen')}catch{}
      camera('-1');
    }
    if(panel.contains(document.activeElement))previous?.focus({preventScroll:true});
  }
  if(replay)new ResizeObserver(()=>{
    if(!panel.hidden)$('replay').style.setProperty('--tour-height',panel.offsetHeight+'px');
  }).observe(panel);
  $('introSkip').onclick=finish;
  $('introNext').onclick=()=>index===steps.length-1?finish():show(index+1);
  $('introPrevious').onclick=()=>show(index-1);
  $('introLink').onclick=finish;
  const open=()=>{
    if(!panel.hidden){finish();return}
    if(replay&&!$('trialSummary').hidden)$('dismissReport').click();
    previous=document.activeElement;show(0);$('introNext').focus({preventScroll:true});
  };
  $('tourButton').onclick=open;
  document.addEventListener('keydown',e=>{if(e.key==='Escape')finish()});
  document.addEventListener('pointerdown',e=>{
    if(!panel.hidden&&!panel.contains(e.target)&&!$('tourButton').contains(e.target))finish();
  },true);
  if(!replay){let seen=false;try{seen=localStorage.getItem(key)==='seen'}catch{}
    if(!seen)show(0);
  }
  return open;
}

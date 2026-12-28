import {portrait} from './dialogue.js';

const $=id=>document.getElementById(id);
const slides=[
  ['Meet Pip','Pip takes care of a shared greenhouse. Follow the robot on its rounds or explore the lab while it sleeps.'],
  ['Give Pip a problem','When the lab is free, choose New experiment. Pick a problem and a fix. Pip sees the clues and has to figure out which tool to build.'],
  ['Watch the supply run','The blue room rehearses ten routes without using supplies. The yellow forklift follows one checked route and delivers a box for Pip to collect.']
];
const replaySlides=[
  ['Throw the ball','Flick the yellow ball at a shelf. The dots show where the truck expects it to bounce. Watch what happens when the inspector kicks it. Sensor report compares the forecast with a physics calculation.'],
  ['Which route works?','Choose All rooms to compare four replays. Each truck tries a different route around the fallen boxes. Tap a room and pick a camera. The minimap shows where you’re looking.'],
  ['How close is too close?','JEPA predicts the gap to the nearest fallen box. The simulator measures it. Pip needs at least 16 cm, a clean pickup, a delivery and a parked truck. Open Trial report to compare all ten.'],
  ['Watch the inspector','The pink circle shows where JEPA expects the inspector in one second. Every tenth of a second the controller can slow down or wait. The safety check also allows room for sudden turns.'],
  ['Change the outcome','Drag an orange box sideways or toward a shelf while the truck moves. Choose Move a box to block the whole aisle, then remove a box. Your browser retests ten routes. Pip’s shared warehouse stays the same.']
];
export function tour(replay,camera){
  const steps=replay?replaySlides:slides,key='pollen.intro.1',panel=$('introTour');
  let index=0,previous;
  function show(i){
    const [title,copy]=steps[i];
    index=i;
    $('introFace').innerHTML=portrait(['cheer','thinking','calm'][i]);
    $('introCount').textContent=(i+1)+' / '+steps.length;
    $('introTitle').textContent=title;
    $('introCopy').textContent=copy;
    $('introNext').textContent=i===steps.length-1?'Got it':'Next';
    $('introPrevious').hidden=!i;
    $('introLink').hidden=replay||i!==2;
    if(!replay)camera(['-1','0','5'][i]);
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
  $('introSkip').onclick=finish;
  $('introNext').onclick=()=>index===steps.length-1?finish():show(index+1);
  $('introPrevious').onclick=()=>show(index-1);
  $('introLink').onclick=finish;
  const open=()=>{
    if(!panel.hidden){finish();return}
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

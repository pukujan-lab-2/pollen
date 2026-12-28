import {portrait} from './dialogue.js';

const $=id=>document.getElementById(id);
const slides=[
  ['Meet Pip','Pip takes care of a shared greenhouse. Follow the robot on its rounds or explore the lab while it sleeps.'],
  ['Give Pip a problem','When the lab is free, choose New experiment. Pick a problem and a fix. Pip sees the clues and has to figure out which tool to build.'],
  ['Watch the supply run','If a shelf runs out, Pip uses a forklift. The blue twin predicts the pickup before the yellow truck tries it. You can replay a pickup anytime.']
];
const replaySlides=[
  ['Can the forks line up?','The blue forklift shows where a small model expects the forks to stop. The yellow one tests the same move in a physics simulation.'],
  ['Try the same shelf twice','Run the pickup, then try coasting. The starting position stays the same. Watch how the gap changes when you let go of the brake.'],
  ['Read the numbers','The target is zero on each axis. X is side to side, Y is the gap and Z is height. Tap Fork camera to see the two images used for the forecast.']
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

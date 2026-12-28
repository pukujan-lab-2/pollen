import {T,V,pi,group,aura} from '../src/kit.js';
import {depot} from './warehouse.js';
import {liftPose,timing,dockingPoint} from './fulfillment.mjs';
import {W,H,observe} from './optics.mjs';

const $=id=>document.getElementById(id);
const startText='Run pickup to see the result';
const format=v=>(v>0?'+':'')+v.toFixed(1);
const write=(el,s)=>{if(el.textContent!==s)el.textContent=s};
function readings(id,xyz){
  if(!xyz){write($(id),startText);return}
  $(id).innerHTML=['X · side','Y · gap','Z · height'].map((name,i)=>
    '<span>'+name+'<b>'+format(xyz?.[i])+' <small>cm</small></b></span>').join('');
}
function cameraFrames(q){
  const ctx=$('frames').getContext('2d');
  ctx.clearRect(0,0,600,200);
  observe(q.sim).forEach((frame,n)=>{
    const left=n*310;
    ctx.fillStyle='#071626';ctx.fillRect(left,4,288,192);
    ctx.strokeStyle='#16354a';
    for(let x=0;x<=W;x+=12){ctx.beginPath();ctx.moveTo(left+x*2,4);ctx.lineTo(left+x*2,196);ctx.stroke()}
    for(let y=0;y<=H;y+=12){ctx.beginPath();ctx.moveTo(left,4+y*2);ctx.lineTo(left+288,4+y*2);ctx.stroke()}
    frame.forEach((v,i)=>{
      if(!v)return;
      const u=left+(i%W)*2,y=4+Math.floor(i/W)*2;
      ctx.fillStyle='rgba(169,255,241,'+v/220+')';ctx.fillRect(u-1,y-1,5,5);
      ctx.beginPath();ctx.arc(u+1,y+1,10,0,pi*2);ctx.strokeStyle='rgba(103,240,213,'+v/255+')';ctx.stroke();
    });
  });
  const [x,y,z]=q.action;
  write($('command'),'Control '+q.id+' · Shift '+x+' · Drive '+y+' · Lift '+z+'. The grid and rings highlight the markers for you. The model receives only their measured positions in each frame and the proposed controls.');
}
function outcome(q){
  const {actual:[x,y,z],error,outcome}=q;
  const reason=outcome==='aligned'?'Aligned':outcome==='short'?'Stopped short':
    y< -5?'Overshot the shelf':Math.abs(z)>4?z<0?'Forks too low':'Forks too high':'Too far sideways';
  return (outcome==='impact'?'Impact. ':'')+reason+'. The forecast was off by '+error.toFixed(1)+' cm.';
}
// Two views of the same initial pallet. The twin holds its predicted end pose
// throughout the physical trial. No world mutations, SSE or provider calls.
export async function showReplay(sound){
  const data=await (await fetch('/forklift.json')).json();
  document.title='Pollen · Forklift lab';
  $('replay').hidden=$('backToLab').hidden=false;
  $('lab').querySelector('.brand').onclick=()=>location.assign('/');
  const shelf=$('shelf'),move=$('movement'),go=$('goTruck'),canvas=$('stage');
  data.forEach(({layout,bay,part},i)=>shelf.add(new Option(part+' · '+layout.height['ABCD'.indexOf(bay)]+' cm',i)));
  canvas.setAttribute('aria-label','Synchronized 3D view of the forecast and the pickup. Drag either side to turn both cameras.');
  const gl=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  gl.setClearColor(0,0);gl.autoClear=false;
  const camera=new T.PerspectiveCamera(32,1,.07,80);
  const panes=[$('twinPane'),$('truckPane')].map((element,i)=>{
    const scene=new T.Scene(),sun=new T.DirectionalLight(0xfff8e4,2.45);
    sun.position.set(-4,11,5);
    scene.add(sun,new T.HemisphereLight(0xcee6ff,0x697ca1,1.61));
    const grid=new T.GridHelper(52,52,0x395374,0x42638a);
    grid.material.transparent=true;grid.material.opacity=.17;grid.position.set(0,-1.1,-15);scene.add(grid);
    aura(scene,0,-1,-15,33,26,i?'#684418':'#136b96',.4);
    return {element,scene,update:depot(group(scene),i===0),aim:V()};
  });
  let lift,layout,contact,end,start=null,revealed=false,frame=0,next=0,prevTime=0,angle=.94,elevation=.40,drag;
  const box=()=>{for(const pane of panes)pane.box=pane.element.getBoundingClientRect()};
  function resize(){
    const {clientWidth:w,clientHeight:h}=canvas;
    gl.setPixelRatio(Math.min(1.6,devicePixelRatio,Math.sqrt(2000000/(w*h))));gl.setSize(w,h,false);box();
  }
  window.addEventListener('resize',resize);resize();
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,angle,elevation}};
  canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=()=>drag=null;
  canvas.onpointermove=e=>{
    if(!drag)return;
    angle=drag.angle+(drag.x-e.clientX)*.009;
    elevation=T.MathUtils.clamp(drag.elevation+(e.clientY-drag.y)*.006,.12,1.25);
  };
  function reset(){
    const cur=data[shelf.selectedIndex];layout=cur.layout;
    const trial=cur.variants[move.selectedIndex];
    lift={started:0,part:cur.part,bay:cur.bay,trial};
    ({contact,end}=timing(lift));start=null;revealed=false;
    readings('forecastStats',trial.predicted);readings('actualStats',null);cameraFrames(trial);
    write($('taskLine'),'Aim for zero on all three axes. The blue truck shows the predicted stop.');
    write($('goLabel'),'Run pickup');go.disabled=false;
    $('truckPane').dataset.result='';
    for(const pane of panes)pane.aim.set(0,0,0);
  }
  shelf.onchange=move.onchange=reset;
  reset();
  go.onclick=()=>{
    reset();start=performance.now();
    write($('actualStats'),'Testing the move…');write($('goLabel'),'In motion');go.disabled=true;
    write($('taskLine'),'The forecast is locked. Watch the yellow truck try the same move.');
  };
  function draw(t){
    requestAnimationFrame(draw);
    if(document.hidden||t+1<next)return;
    next=(Math.abs(t-next)>12?t:next)+1000/30;
    const q=lift.trial;
    // Show the last half-second in slow motion. Replays stop before recovery.
    const sec=start==null?0:(t-start)/1000;
    const time=Math.min(end,sec<2?contact-.5+sec/4:contact+sec-2);
    const pose=liftPose(lift,time);
    // During setup, show the actual truck precisely at the initial camera pose.
    if(!revealed&&start!=null&&time>=contact){
      readings('actualStats',q.actual);write($('taskLine'),outcome(q));
      $('truckPane').dataset.result=q.outcome;
      revealed=true;go.disabled=false;write($('goLabel'),'Replay');
    }
    sound({state:{frame:++frame,received:t,now:time,bench:[],lift:{phase:pose.phase}}},pose,t);
    const dt=Math.max(0,t-prevTime);prevTime=t;
    const goal=dockingPoint(lift.bay,q);
    gl.setScissorTest(false);gl.clear();gl.setScissorTest(true);
    for(const [i,pane] of panes.entries()){
      const car=pane.update(layout,lift,i?time:2.6,pose);
      const r=pane.box;
      if(r.height<1)continue;
      const y=innerHeight-r.bottom;
      gl.setViewport(r.left,y,r.width,r.height);gl.setScissor(r.left,y,r.width,r.height);
      const target=V(car.x,1.16,car.z-.77);
      if(i&&time>contact+1.7&&pose.phase!=='impact'&&pose.phase!=='short')target.z=car.z;
      if(!pane.aim.lengthSq())pane.aim.copy(target);
      pane.aim.lerp(target,1-Math.exp(-dt/115));
      camera.aspect=r.width/r.height;
      const dist=Math.max(innerWidth<=760?10.7:9.7,5.44/camera.aspect);
      camera.position.setFromSphericalCoords(dist,pi/2-elevation,angle*(goal.x<0?1:-1)).add(pane.aim);
      camera.lookAt(pane.aim);camera.updateProjectionMatrix();
      gl.render(pane.scene,camera);
    }
  }
  requestAnimationFrame(draw);
}

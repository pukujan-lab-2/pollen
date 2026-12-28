import {viewerCard,parcelTaps} from './parcel-view.js';
import {playLabel} from './play.mjs';
import {gestures} from './camera.js';
import {T,V,pi,group,box,cyl,bar,ball,ring,mark,point,aura,batch,rooms,chrome,white,dark} from '../src/kit.js';
import {floor,room,garden,grow,trainer,island,closet,tuft} from '../src/world.js';
import {rover} from '../src/robot.js';
import {workshop} from './workshop.js';
import {dockingPoint} from './fulfillment.mjs';
import {warehouseScene,offset,backshift} from './warehouse.js';
import {colors,parts} from './grid.mjs';

const keys=['','seed','train','grow','vision'],mint='!#67ffd6',blue='!#67daff';
const clamp=T.MathUtils.clamp;
const $=id=>document.getElementById(id);
function studio(scene){
  const shell=group(scene);
  floor(shell);Object.values(rooms).forEach(r=>room(shell,r));const palm=group(shell,-1.54,0,-1.47);palm.scale.setScalar(.58);garden(palm);grow(shell);trainer(shell);
  // The labels stay visible when empty. Remaining counts hover above the lids.
  for(let k=0;k<4;k++){
    const x=-8.02+k*1.04,z=-4.31;
    const p=group(shell,x,1.4,z),color=colors[k];
    box(p,0,0,0,.87,.99,.75,color,.065);
    box(p,0,.48,0,.91,.071,.79,'#dbe9fc',.025);
    box(p,0,.015,.379,.67,.65,.028,dark,.015);
    box(p,0,.015,.401,.6,.56,.018,'!'+color);
    mark(p,parts[k],0,.02,.435,.65,'#141a26');
  }
  const b=group(shell,6.46,0,4.95);
  island(b,'#49fdc4',5.43,2.49,1.04);closet(b,2.81,-1.88,'#6df9cd',2);
  // Leave a clear view of Pip at the left end of the workbench.
  for(let i=0;i<2;i++){
    const m=group(b,.38+i*1.36,1.84,-.77);
    cyl(m,0,-.51,0,.092,.4,chrome);
    box(m,0,0,0,1.33,.91,.144,dark,.059);
    box(m,0,0,.079,1.21,.778,.019,'#0c3347',.012);
    for(let j=0;j<6;j++)box(m,-.17+(j%2)*.11,.26-j*.107,.093,.58+.31*Math.sin(j*4+i),.036,.01,j%3?mint:blue);
  }
  const pads=[];
  for(let i=0;i<4;i++){
    const x=(i-1.5)*1.21;
    box(b,x,1.119,.51,1.08,.1,1.02,mint,.04);
    box(b,x,1.146,.51,1,.1,.94,dark,.04);mark(b,String(i+1),x,.78,1.25,.69);
    const q=group(scene,x+6.46,1.467,5.46);pads.push(q);
    box(q,0,0,0,.82,.55,.81,'#ffd672',.062);
    box(q,0,.14,0,.85,.052,.84,'#ff9b4b');box(q,0,0,.411,.24,.093,.019,dark,.019);
  }
  const dock=group(shell,-6.28,0,5);
  for(let i=0;i<3;i++){
    const a=group(dock,-2.47+i*.73,0,-1.4);
    cyl(a,0,.36,0,.31,.5,dark);cyl(a,0,1.14,0,.28,1.29,'%#5edfff');
    cyl(a,0,1.81,0,.32,.17,white);cyl(a,0,1.13,0,.16,1.22,blue);
    for(let k=0;k<3;k++)ring(a,0,.71+.36*k,0,.292,.032,chrome);
  }
  for(const [r,y,c] of [[1.83,.16,dark],[1.74,.21,blue],[1.68,.25,'#44698c'],[1.35,.286,dark]])cyl(dock,0,y,0,r,.08,c,48);
  ring(dock,0,.34,0,1.21,.035,blue);
  for(let i=0;i<3;i++){
    const a=group(dock,0,.34,0);a.rotation.y=i*2*pi/3;ring(a,0,0,0,1.52,.041,blue,0,1.72);
  }
  for(const k of [-1,1]){
    const a=group(dock,k*1.63,0,.55);
    box(a,0,.84,0,.52,1.28,.77,white,.074);box(a,0,1.48,0,.48,.068,.71,blue);
    box(a,0,.92,.39,.28,.7,.03,dark);for(let i=0;i<3;i++)box(a,0,.72+i*.17,.42,.16,.09,.01,mint);
  }
  for(const [a,b] of [[[-.04,.37,-.73],[-.46,.37,.06]],[[-.46,.37,.06],[.4,.37,-.06]],[[.4,.37,-.06],[-.07,.37,.72]]])bar(dock,a,b,.108,blue);
  batch(shell);return pads;
}
// Floating video stays in screen space. Moving the 3D camera never drags it back.
function floatTank(tank){
  let drag,away,position;
  const open=()=>tank.matches(':popover-open');
  function place(x,y){
    const w=innerWidth-tank.offsetWidth-10,h=innerHeight-tank.offsetHeight-10;
    tank.style.right='auto';
    const left=clamp(x,10,Math.max(10,w)),top=clamp(y,10,Math.max(10,h));
    tank.style.left=left+'px';tank.style.top=top+'px';
    return {left,top};
  }
  const restore=()=>{
    if(!open())return;
    place(position?.left??innerWidth-16-tank.offsetWidth,position?.top??(innerWidth<=760?62:94));
  };
  tank.addEventListener('toggle',()=>{drag=away=null;if(!open())position=null;restore()});
  window.addEventListener('resize',restore);
  tank.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return;
    tank.setPointerCapture(e.pointerId);
    drag={x:e.clientX-tank.offsetLeft,y:e.clientY-tank.offsetTop,id:e.pointerId};
    tank.focus({preventScroll:true});
  });
  tank.addEventListener('pointermove',e=>{
    if(drag?.id===e.pointerId)position=place(e.clientX-drag.x,e.clientY-drag.y);
  });
  tank.addEventListener('lostpointercapture',()=>drag=null);
  tank.addEventListener('keydown',e=>{
    const v={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if(!v)return;
    e.preventDefault();
    position=place(tank.offsetLeft+v[0]*16,tank.offsetTop+v[1]*16);
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&open())tank.hidePopover()});
  // Keep the window while the viewer pans or pinches. Only an outside tap dismisses it.
  document.addEventListener('pointerdown',e=>{
    away=open()&&e.isPrimary&&!e.target.closest('#tank,[popovertarget="tank"]')?e:null;
  },true);
  document.addEventListener('pointerup',e=>{
    if(away?.pointerId===e.pointerId&&open()&&Math.hypot(e.clientX-away.clientX,e.clientY-away.clientY)<6)tank.hidePopover();
    away=null;
  },true);
}
export function view(motion,sound){
  const canvas=$('stage'),scene=new T.Scene(),camera=new T.PerspectiveCamera(26,1,.07,530);
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
  renderer.setClearColor(0,0);
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
  const sun=new T.DirectionalLight(0xe9f2ff,2.08);sun.position.set(-5,16,8);sun.castShadow=true;
  const shadowSize=canvas.clientWidth<=760?1024:2048;
  sun.shadow.mapSize.set(shadowSize,shadowSize);Object.assign(sun.shadow.camera,{left:-15,right:15,top:20,bottom:-20,near:.5,far:44});
  sun.shadow.normalBias=.021;sun.shadow.bias=-.00018;
  const rim=new T.DirectionalLight(0x6a9efe,1.04);rim.position.set(2,7,-5);
  scene.add(sun,new T.HemisphereLight(0xd8eaff,0x657990,1.30),rim);
  const grid=new T.GridHelper(106,106,0x56759a,0x345678);
  grid.material.opacity=.19;grid.material.transparent=true;grid.material.depthWrite=false;grid.position.y=-1.84;scene.add(grid);
  aura(scene,0,-1.73,0,39,31,'#031024',.95);aura(scene,-.4,-1.71,0,34,29,'#1c84ac',.23);aura(scene,1,-1.63,1,31,27,'#000000',.95);
  const pads=studio(scene),bot=rover(scene);bot.scale.setScalar(1.05);bot.position.set(-6,.32,5);
  const parcels=[],inspect=viewerCard();
  const equipment=warehouseScene(scene,bot,parcels),assemble=workshop(scene,bot,pads);
  parcelTaps(canvas,parcels,()=>({camera,rect:canvas.getBoundingClientRect()}),(parcel,kind,warning)=>inspect(parcel,false,warning));
  bot.traverse(o=>{o.castShadow=false});
  point(bot,0,.52,0,'#35efb9',2.3,2.25);
  const alert=point(scene,6.5,2.9,-4.8,'#ff642c',0,6);
  floatTank($('tank'));
  const toggle=$('tankToggle'),greenhouse=V(...rooms.grow.pin);
  const levels=$('levels'),badges=parts.map((part,i)=>{
    const tag=document.createElement('span');tag.style.setProperty('--shade',colors[i]);tag.hidden=true;levels.append(tag);
    return {tag,part,anchor:V(-8.02+i*1.04,2.03,-4.31)};
  });
  const trail=group(scene);
  for(let i=0;i<30;i++)ball(trail,0,.19,0,.065,.064,.065,mint,7);
  renderer.shadowMap.needsUpdate=true;
  let w=0,h=0,mode=0,zoom=1,yaw=.31,pitch=.81,dist=43,desired=.31,elevation=.81,last=0;
  let first=true,next=0,viewX=0,viewY=0,pan=null,panScale=0;
  const look=V(),dest=V(),bubble=$('bubble'),pins=[...document.querySelectorAll('.pin')];
  const coords=v=>{const p=v.clone().project(camera);return [(p.x+1)*w/2,(1-p.y)*h/2]};
  function tick(t){
    requestAnimationFrame(tick);
    if(document.hidden||t+1<next)return;
    // One cadence for travel, gear changes and stops, including on 120 Hz screens.
    next=(Math.abs(t-next)>12?t:next)+1000/30;
    const pose=motion.sample(t);if(!pose)return;
    const s=pose.state;
    const dt=Math.min(100,t-last);
    last=t;
    if(w!==canvas.clientWidth||h!==canvas.clientHeight){
      w=canvas.clientWidth;h=canvas.clientHeight;
      renderer.setPixelRatio(Math.min(w<=760?1.5:1.75,devicePixelRatio,Math.sqrt((w<=760?880000:2100000)/(w*h))));
      renderer.setSize(w,h,false);first=true;
    }
    const mobile=w<=760,top=mobile?65:92,dock=$('dock');
    const bottomBar=mobile&&!$('introTour').hidden?$('introTour'):mobile&&!dock.hidden?dock:!$('fix').hidden?$('fix'):$('clock');
    const bottom=h-bottomBar.getBoundingClientRect().top+10;
    const span=mobile||dock.hidden?w:dock.getBoundingClientRect().left-14;
    const vertical=Math.max(100,h-top-bottom),focus=mode!==0,follow=mode===-1;
    const {x,z,path,heading}=pose;
    dest.set(x,.11+.24*clamp((z-3.55)*2,0,1)*clamp((-4.7-x)*4,0,1),z);
    bot.position.copy(dest);trail.visible=!!path;
    if(path){
      const turn=heading-bot.rotation.y;
      bot.rotation.y+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-dt/75));
      trail.children.forEach((dot,i)=>{
        const a=path[pose.i+1+i];
        dot.visible=!!a;if(a)dot.position.set(a[0],.184,a[1]);
      });
    }
    const operating=s.room===5&&!path&&!s.hand&&!!s.run?.restockPart;
    if(operating||s.room===5&&!path&&s.hand?.box){
      const turn=pi-bot.rotation.y;
      bot.rotation.y+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-dt/78));
    }
    const now=pose.now;
    assemble(s,now);
    const {truck,demo,yellow,demoCart,cart}=equipment(s,now);
    const dispatch=follow&&!pan&&operating&&truck&&truck.phase!=='ready';
    const r=s.run;
    alert.intensity=r?.scene&&r.healed==null?12+Math.sin(now*5)*8:0;
    const f=first?1:1-Math.exp(-dt/175);
    const printing=follow&&!pan&&s.room===1&&!s.move&&s.print;
    yaw+=(desired-(printing?.72:0)-yaw)*(first?1:1-Math.exp(-dt/(printing?370:210)));
    pitch+=(clamp(elevation+(dispatch?.19:0),.23,1.4)-pitch)*f;
    const room=rooms[keys[mode]],warehouse=mode===5,lobby=mode===6,supply=mode===2;
    const target=pan??(follow?bot.position.clone().add(V(0,1.75,0)):warehouse?V(0,.83,-22.35):lobby?V(0,.81,.12):supply?V(-6.46,1.47,-4.31):room?V(room.x,1.18,room.z):V(13.4*Math.sin(yaw)*Math.cos(yaw),.27,-10.7));
    const meter=$('forkMeter'),q=s.lift?.trial;
    if(dispatch){
      const twin=q&&truck.phase==='forecast';
      const p=twin?dockingPoint(s.lift.bay,q,q.predicted):truck;
      target.set(p.x+(twin?-offset:offset),1,p.z+backshift-.45);
      if(q){
        const read=vals=>vals.map((v,i)=>'XYZ'[i]+' '+v.toFixed(1)).join('   ');
        const status=truck.play&&playLabel(truck.play);
        const line=truck.play?.recovery?status:truck.walk?.reason==='ball'?'Braking for the ball':status?status:truck.walk?.rate===0?'Waiting for the inspector':truck.walk?.rate<1?'Slowing for the crossing':'JEPA    '+read(q.predicted)+' cm'+(q.actual?'\nActual  '+read(q.actual)+' cm':'')+
          (truck.phase==='impact'?'\nImpact · cooling '+Math.ceil(truck.remaining)+'s':q.actual?'\nError '+q.error.toFixed(1)+' cm':'');
        if(meter.textContent!==line)meter.textContent=line;
      }
    }
    meter.hidden=!dispatch||!q||!dock.hidden||!$('introTour').hidden;

    const benchShot=follow&&!pan&&s.room===1&&!s.move&&(s.print||s.hand?.pickedAt!=null||s.hand?.dropAt!=null);
    if(benchShot)target.set(s.stage==='discard'?4.04:5.93,1.51,4.35);
    look.lerp(target,first?1:pan?1-Math.exp(-dt/37):follow?1-Math.exp(-dt/(dispatch?195:benchShot?185:103)):f);
    const scale=Math.min(span/(supply?5.85:warehouse?41:dispatch?mobile?5.8:10.3:follow?(mobile?5.35:10):focus?10.8:mobile?42.4:41.3),vertical/(supply?4.9:warehouse?18.2:dispatch?9.3:follow?7.45:focus?8.4:mobile?37:36));
    const targetDist=h/(2*Math.max(1,scale)*Math.tan(13*pi/180))/zoom;
    dist+=(targetDist-dist)*f;
    camera.position.setFromSphericalCoords(dist,pi/2-pitch,yaw).add(look);
    viewX+=((w-span)/2-viewX)*f;viewY+=((bottom-top)/2-viewY)*f;
    panScale=2*dist*Math.tan(13*pi/180)/h;
    camera.lookAt(look);camera.setViewOffset(w,h,viewX,viewY,w,h);camera.updateMatrixWorld();
    sound(t,camera,[
      {id:'blue',pose:demo,x:-offset,z:backshift,cart:demoCart},
      {id:'yellow',pose:yellow??truck,x:offset,z:backshift,cart}
    ],pose,span/w);
    const [bx,by]=coords(bot.position.clone().add(V(0,s.hand?.tool?2.47:1.84,0)));
    const bW=bubble.offsetWidth,bH=bubble.offsetHeight;
    // Leave the warehouse controls and the forklift visible while Pip talks.
    const railEdge=mobile?6:$('tools').getBoundingClientRect().right+8;
    const aside=operating&&bx>bW+railEdge+39&&focus;
    const bubbleOffset=aside?bW/2+49:mobile&&!focus?(r?.scene&&bx>w*.55?bW/2-16:34):0;
    const left=span>bW+railEdge+12?railEdge:6;
    const anchorX=Math.round(clamp(bx-bubbleOffset,bW/2+left,span-bW/2-6)),y=Math.round(by+(aside?33:-5));
    const history=$('history'),stack=history.offsetHeight;
    const upper=y-top-bH,lower=h-bottom-coords(bot.position)[1]-11-bH;
    const flip=!aside&&(upper<0&&lower>upper||upper<stack+6&&lower>upper+16||operating&&lower>=0);
    bubble.classList.toggle('aside',aside);
    const available=(flip?lower:upper)-6;
    const keepOne=(history.lastElementChild?.offsetHeight??0)<=available;
    bubble.classList.toggle('trim',stack>available);
    bubble.classList.toggle('single',!keepOne);
    const older=stack<=available?stack:keepOne?history.lastElementChild?.offsetHeight??0:0;
    bubble.style.left=anchorX+'px';bubble.style.top=Math.round(flip?coords(bot.position)[1]+11:y-bH)+'px';
    bubble.style.setProperty('--tail',clamp(bx-anchorX,-bW/2+14,bW/2-14)+'px');
    bubble.classList.toggle('below',flip);
    bubble.style.visibility=bx<0||bx>span||by>h-bottom||by<top-32||Math.max(upper,lower)<-14?'hidden':'';
    const rect={left:anchorX-bW/2,right:anchorX+bW/2,top:parseFloat(bubble.style.top)};
    rect.bottom=rect.top+bH;
    if(flip)rect.bottom+=older;else rect.top-=older;
    $('pins').classList.toggle('compact',mobile&&(!dock.hidden||!!r?.scene));
    // Keep the labels facing the screen and legible independently of zoom.
    const positions=badges.map(b=>coords(b.anchor));
    const spacing=Math.min(...positions.slice(1).map(([px,py],i)=>Math.hypot(px-positions[i][0],py-positions[i][1])));
    levels.classList.toggle('compact',spacing<46);
    badges.forEach(({tag,part},i)=>{
      const [cx,cy]=positions[i];
      const collision=bubble.style.visibility!=='hidden'&&cx+19>rect.left&&cx-19<rect.right&&cy>rect.top&&cy-42<rect.bottom;
      tag.hidden=spacing<31||cx<19||cx>span-19||cy<top+42||cy>h-bottom||collision;
      if(tag.hidden)return;
      if(tag.textContent!==String(s.stock[part])){
        tag.textContent=s.stock[part];tag.classList.toggle('empty',!s.stock[part]);
        tag.setAttribute('aria-label',part+' · '+s.stock[part]+' of 10 left');
      }
      tag.style.transform='translate3d('+cx+'px,'+(cy-7)+'px,0) translate(-50%,-100%)';
    });
    // Only the small scene icon follows the greenhouse. The preview opens on demand.
    const [gx,gy]=coords(greenhouse);
    const onScreen=gx>=-8&&gx<=span+8&&gy<h-bottom+16&&gy>top-32;
    toggle.hidden=!r?.scene||!onScreen||mobile&&!dock.hidden;
    const tx=clamp(gx,32,span-32);
    let ty=clamp(gy,top+26,h-bottom-29);
    if(!toggle.hidden){
      if(bubble.style.visibility!=='hidden'&&tx+23>rect.left&&tx-23<rect.right&&ty+23>rect.top&&ty-23<rect.bottom)
        ty=Math.max(top+25,rect.top-31);
      toggle.style.left=tx+'px';toggle.style.top=ty+'px';
    }
    const [sx,sy]=coords(V(-offset,5.82,-26.42+backshift)),pin=$('simPin');
    const tag=demo?.phase==='impact'?'Rack hit':demo?.phase==='return'?'Backing out':
      demo?.phase==='ready'?'Parked':s.simulation?.stress?'Stress test':'Delivery';
    if(pin.lastChild.nodeValue!=='JEPA · '+tag)pin.lastChild.nodeValue='JEPA · '+tag;
    pin.hidden=sx<44||sx>span-44||sy<top-25||sy>h-bottom-2||(!dock.hidden&&mobile);
    if(!pin.hidden){
      pin.style.left=sx+'px';pin.style.top=Math.max(top+16,sy-44)+'px';
    }
    pins.forEach((el,i)=>{
      let [u,v]=coords(i===4?V(0,1.9,-14.45):V(...rooms[keys[i+1]].pin));
      if(i===2){
        u+=mobile?12:30;
        v-=mobile?14:24;
      }
      if(i===3)v+=mobile?48:95;
      if(i===0&&mobile&&r?.scene)v+=18;
      el.hidden=focus||i===2&&!!r?.scene;
      if(el.hidden)return;
      u=clamp(u,el.offsetWidth/2+8,span-el.offsetWidth/2-8);
      v=clamp(v,top+10,h-bottom-12);
      el.style.left=u+'px';el.style.top=v+'px';
      const a=el.getBoundingClientRect();
      if(bubble.style.visibility!=='hidden'&&!(a.right<rect.left-6||a.left>rect.right+6||a.bottom<rect.top-5||a.top>rect.bottom+6)){
        el.style.top=(i===3?Math.min(h-bottom-14,rect.bottom+a.height/2+26):Math.max(top+10,rect.top-a.height/2-11))+'px';
      }
    });
    renderer.render(scene,camera);first=false;
  }
  function set(value){
    if(value==='+'||value==='-'){zoom=clamp(zoom*(value==='+'?1.24:1/1.24),.68,2.3);return}
    pan=null;mode=Number(value);zoom=1;desired=mode===5?.03:mode===2?.09:mode?.32:.31;elevation=mode===5?.78:mode===2?.36:mode?.55:.81;
    $('map').setAttribute('aria-pressed',mode===0);$('follow').setAttribute('aria-pressed',mode===-1);
    $('mapText').textContent=mode>0?'All rooms':'Lab map';
  }
  function slide(dx,dy){
    if(!pan){
      // Detach from follow without switching to the map's wide field of view.
      pan=look.clone();$('follow').setAttribute('aria-pressed','false');
      $('map').setAttribute('aria-pressed','false');$('mapText').textContent='All rooms';
    }
    const a=Math.cos(yaw),b=Math.sin(yaw),depth=-dy/Math.max(.4,Math.sin(pitch));
    pan.x=clamp(pan.x+(-a*dx+b*depth)*panScale,-20,20);
    pan.z=clamp(pan.z+(b*dx+a*depth)*panScale,-32,8);
  }
  const orbit=(dx,dy)=>{desired-=dx*.007;elevation=clamp(elevation+dy*.006,.23,1.4)};
  gestures(canvas,{slide,orbit,scale:k=>{zoom=clamp(zoom*k,.68,2.3)}});
  requestAnimationFrame(tick);return set;
}

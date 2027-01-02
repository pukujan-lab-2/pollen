import {T,V,pi,group,box,ball,cyl,bar,ring,point,aura,batch,chrome,white,dark,mark,canvasTexture,panel} from '../src/kit.js';
import {colors,parts} from './grid.mjs';
import {inventory,seal} from './parcel-view.js';
import {damageMarkers} from './impact-view.js';
import {across,side,rise,channel,beam,reach} from './slots.mjs';
import {patrol} from './person.js';
import {traffic,routeLines,stripedBox,sharedBall,loadPose} from './traffic.js';
import {bays,aisle,shelfZ,hatchZ,dockingPoint,deepZ} from './fulfillment.mjs';

const lilac='!#bb91ff',mint='!#69ffdc',rail='#445478',steel='#879bb8',safety='#ffb126',ink='#172640';
function bag(parent){
  const g=group(parent);
  box(g,0,0,0,.71,.68,.36,'#b16c26',.11);
  box(g,0,-.09,.19,.61,.37,.15,'#f7a546',.05);
  box(g,0,.18,.12,.74,.22,.22,'#ffbf68',.05);
  box(g,0,.071,.254,.15,.14,.04,white,.02);
  for(const a of [-1,1])bar(g,[.22*a,.31,0],[.22*a,.5,0],.05,dark);
  box(g,0,.5,0,.48,.085,.08,dark,.022);
  batch(g);return g;
}
function backpackRack(scene,bot){
  const rack=group(scene,0,0,1.51);
  box(rack,0,.28,0,1.58,.54,.91,rail,.07);
  box(rack,0,.57,0,1.62,.08,.95,mint,.03);
  box(rack,0,.63,0,1.57,.067,.93,dark,.02);
  mark(rack,'PACK',0,.32,.467,1.85);
  ring(scene,0,.042,0,.79,.03,mint);
  const stored=bag(scene),worn=bag(bot);
  stored.position.set(0,1.013,1.48);
  worn.position.set(0,.93,-.49);worn.rotation.y=pi;worn.scale.setScalar(.82);
  return gear=>{stored.visible=gear!=='bag';worn.visible=!stored.visible};
}
export function carton(p,c,x=0,y=0,z=0){
  const g=group(p,x,y,z);
  box(g,0,.34,0,.87,.67,.8,c,.037);
  box(g,0,.661,0,.9,.05,.823,c,.012);
  box(g,0,.684,0,.17,.01,.84,'#fceac3');
  for(const sign of [-1,1]){
    box(g,0,.56,sign*.41,.17,.21,.017,'#fceac3');
    box(g,sign*.437,.366,0,.016,.24,.32,white);
    box(g,.18,.254,sign*.41,.32,.20,.013,white);
    for(let i=0;i<5;i++)box(g,.067+i*.055,.26,sign*.42,.014+(i%2)*.015,.116,.01,ink);
  }
  return g;
}
function racks(shell,twin){
  const packages=[];
  for(const [i,{bay,x,part}] of bays.entries()){
    const color=twin?['#66cfea','#a3e7ff','#4dbfff','#6de4f2'][i]:colors[i],g=group(shell,x,0,shelfZ);
    for(const side of [-1,1]){
      for(const z of [-.57,.57])box(g,side*1.28,1.56,z,.125,3.08,.12,rail);
      box(g,side*1.28,.3,.57,.19,.37,.19,safety);
      box(g,side*1.28,1.72,.637,.056,1.5,.025,'!'+color);
    }
    // Open fork channels at both levels. The rails support the carton
    // outside the tines. No crossbar or lip runs through the lifting path.
    for(const base of [.31,.31+rise,.31+2*rise]){
      const y=base-channel-beam/2;
      box(g,0,y,0,2.68,beam,1.22,steel,.02);
      box(g,0,y,.61,2.7,.046,.035,'!'+color);
      if(base>2.5)continue;
      for(let k=0;k<3;k++){
        const x=across(k);
        for(const s of [-1,1])box(g,x+s*.319,base-channel/2,0,.047,channel,.81,ink);
        box(g,x,y,.64,.102,.041,.014,'!#dcfffd');
      }
    }
    // Extend the uprights down into the adjustable riser.
    for(const sign of [-1,1]){
      box(g,sign*1.28,-.05,.57,.12,.65,.12,rail);
      box(g,sign*.32,.31,.51,.057,.057,.04,'!#ccfffa');
    }
    box(g,0,3.22,.59,2.69,.43,.12,ink,.055);
    mark(g,bay+'  '+part.toUpperCase(),0,3.22,.664,2.36,color);
    batch(g);
    const pack=carton(shell,color,x,.31,shelfZ);
    batch(pack);
    const print=seal(pack,.38,.451);
    packages.push({pack,g,color,print});
  }
  return packages;
}
function building(scene,twin){
  const lilac=twin?'!#61e3ff':'!#ffae3a';
  const shell=group(scene);
  // The warehouse floor is physically separated from the operator booth.
  box(shell,0,-.57,-20.23,16.65,1.03,17.4,ink,.18);
  box(shell,0,-.53,-20.23,16.75,.067,17.47,lilac);
  box(shell,0,-.10,-20.23,16.78,.21,17.47,rail,.08);
  aura(shell,0,-1.63,-14.3,26,17,twin?'#24baff':'#ff9042',.34);
  for(let x=-7;x<=7;x++)for(let j=0;j<18;j++){
    box(shell,x*1.08,.04,-12.06-j*.96,1.066,.073,.95,twin?((x+j)%2?'#204763':'#265373'):((x+j)%2?'#414d70':'#465372'));
  }
  box(shell,0,1.45,-28.81,16.63,2.88,.21,'#233158',.07);
  box(shell,0,2.91,-28.73,16.65,.083,.116,lilac);
  for(let i=-16;i<=16;i++)box(shell,i*.5,1.5,-28.69,.072,2.71,.067,rail);
  for(const sign of [-1,1]){
    box(shell,sign*8.13,.69,-20.23,.27,1.31,17.22,rail,.045);
    box(shell,sign*8.13,1.38,-20.23,.19,.068,17.22,lilac);
    for(const z of [-15.55,-13.83]){
      box(shell,sign*4.1,.097,z,6.36,.018,.048,'!#e1d8ff');
    }
    for(let i=0;i<10;i++)box(shell,sign*(1.3+i*.63),.095,aisle,.25,.016,.055,'#abafc3');
    box(shell,sign*.78,.106,aisle,.055,.016,2.54,lilac);
    box(shell,0,.106,aisle+sign*1.27,1.61,.016,.05,lilac);
  }
  // A matching dark tunnel at each end of the cargo link.
  box(shell,0,.11,aisle,1.42,.02,2.34,'#263951');
  box(shell,0,4.35,-28.72,8.28,.98,.17,ink,.055);
  mark(shell,twin?'01   JEPA SIMULATION':'02   LIVE WAREHOUSE',0,4.35,-28.61,7.89,lilac.slice(1));
  for(const s of [-1,1]){
    box(shell,3.86*s,3.37,-28.72,.16,1.5,.16,rail);
    for(let i=0;i<20;i++){
      box(shell,(i-9.5)*.785,.09,-19.2+3.21*s,.39,.02,.086,'!#ffa64a').rotation.y=.42;
    }
  }
  for(const sign of [-1,1])box(shell,sign*1.5,1.52,-28.48,.065,2.88,.22,lilac);
  batch(shell);
  const gate=group(scene,2,0,-11.72);
  box(gate,0,.93,.26,1.45,1.67,.3,'!#07142a');
  for(const k of [-1,1]){
    box(gate,k*.69,.9,0,.125,1.68,.42,steel);
    box(gate,k*.68,.93,.23,.077,1.31,.04,lilac);
  }
  box(gate,0,1.8,0,1.53,.14,.5,lilac);
  box(gate,0,.31,-.56,1.17,.4,1.64,ink);
  for(let j=0;j<9;j++)cyl(gate,0,.54,-1.3+j*.18,.073,1.14,j%2?rail:steel,12).rotation.z=pi/2;
  batch(gate);
  return {shell,packs:racks(scene,twin)};
}
function station(scene){
  const shell=group(scene);
  for(const sign of [-1,1])for(let i=0;i<8;i++)box(shell,sign*1.66,.025,-3.35-i*.56,.045,.025,.24,lilac);
  // Workstation floor, window, pass-through and striped guardrail.
  box(shell,0,-.28,-9.72,6.82,.53,3.88,rail,.098);
  box(shell,0,-.24,-9.72,6.87,.066,3.91,lilac);
  for(let n=-3;n<=3;n++)for(let j=0;j<4;j++)box(shell,n*.957,.023,-8.35-.92*j,.936,.09,.906,'#516589');
  for(const [x,width] of [[-1.1,4.6],[3.14,.55]]){
    box(shell,x,.26,-11.55,width,.37,.18,rail);
    box(shell,x,.877,-11.55,width,1.04,.073,'%#9abffc');
    box(shell,x,1.44,-11.55,width,.09,.135,lilac);
    for(let k=0;k<width;k+=1.57)box(shell,x-width*.5+k,.82,-11.55,.075,1.29,.18,steel);
    for(let k=.17;k<width-.25;k+=.49)box(shell,x-width*.5+k,.44,-11.55,.18,.045,.19,safety).rotation.y=.37;
  }
  for(const sign of [-1,1]){
    box(shell,sign*3.31,.36,-9.68,.16,.63,3.76,dark);
    box(shell,sign*3.31,.69,-9.68,.14,.052,3.76,lilac);
    for(const z of [-8.19,-11.19]){
      cyl(shell,sign*3.27,.46,z,.123,.78,safety,12);
      cyl(shell,sign*3.27,.58,z,.126,.127,ink,12);
    }
  }
  for(let i=0;i<2;i++){
    const x=-2.68+i*.83;
    box(shell,x,1.18,-10.94,.76,2.24,.85,dark,.056);
    for(let j=0;j<12;j++){
      box(shell,x,.27+j*.168,-10.51,.66,.128,.04,rail);
      box(shell,x-.09,.27+j*.168,-10.477,.37,.026,.014,j%3?mint:'!#49beff');
      box(shell,x+.22,.27+j*.168,-10.477,.066,.04,.014,lilac);
    }
  }
  box(shell,-2.265,2.51,-10.94,1.62,.41,.73,ink);
  mark(shell,'JEPA',-2.265,2.51,-10.56,1.65,'#71edff');
  box(shell,2,.92,-12.4,1.42,1.8,.35,'!#061225');
  batch(shell);
  point(scene,0,4,-11,'#b18aff',19,9);
}
function booth(scene){
  const desk=group(scene,-.28,0,-10.99);
  box(desk,0,.48,0,1.87,.85,.55,ink,.083);
  box(desk,0,.87,.05,2.1,.119,.75,steel,.041);
  box(desk,0,.76,.29,1.92,.064,.049,mint);
  box(desk,0,1.42,-.12,1.83,.94,.14,dark,.074);
  box(desk,0,1.42,-.041,1.69,.79,.03,'!#06263e',.021);
  for(let i=0;i<4;i++){
    box(desk,(i-1.5)*.38,1.66,-.01,.29,.114,.028,'!'+colors[i]);
    box(desk,(i-1.5)*.38,1.4,-.01,.024,.27,.02,'!#3c7997');
  }
  box(desk,0,1.26,-.01,1.2,.028,.021,'!#3c7997');
  box(desk,-.27,.951,.204,.87,.049,.27,dark);
  for(let i=-3;i<=3;i++)box(desk,i*.106-.27,.979,.205,.081,.018,.19,chrome);
  cyl(desk,.64,1,.19,.043,.2,dark);cyl(desk,.64,1.12,.19,.086,.092,'!#ffac5a');
  const screen=box(scene,-.28,1.28,-10.96,.17,.1,.046,mint);
  batch(desk);
  const belt=group(scene,2,0,-11.58);
  box(belt,0,.3,0,1.18,.49,2.22,dark,.078);
  for(const sign of [-1,1]){
    box(belt,sign*.595,.46,0,.1,.23,2.22,steel);
    box(belt,sign*.68,.81,.01,.18,1.5,.27,rail,.05);
    box(belt,sign*.68,1.14,.16,.074,.64,.047,lilac);
  }
  box(belt,0,1.6,0,1.58,.165,.29,steel);
  mark(belt,'DROP BOX',0,.306,1.121,1.26,'#82ffed');
  // Storage chute at the receiving end of the powered belt.
  for(const sign of [-1,1])box(belt,.57*sign,.51,1.31,.11,.82,.66,steel,.04);
  box(belt,0,.38,1.61,1.21,.67,.10,ink,.04);
  mark(belt,'STORAGE',0,.41,1.67,1.1,'#82ffed');
  batch(belt);
  const gate=box(scene,2,.79,-10.41,1.15,.075,.075,'!#ffba54');
  const rollers=Array.from({length:12},(_,i)=>{
    const q=cyl(scene,2,.54,-12.6+i*.187,.077,1.06,i%3?'#8393b2':'#485771',12);
    q.rotation.z=pi/2;
    return q;
  });
  return (lift,pose)=>{
    const open=lift?.phase==='ready'||lift?.phase==='belt'&&pose.belt>.52;
    gate.position.y=open?.49:.79;gate.material.color.set(open?'#63f5cc':'#ffba54');
    rollers.forEach((o,i)=>o.position.z=-12.6+((i+(pose?.belt??0)*9)%12)*.187);
    screen.position.x=-.28+(pose?.x??0)*.097;
    screen.position.y=1.28+Math.max(0,aisle-(pose?.z??aisle))*.17;
  };
}
export function forklift(scene,twin,live=false,paint){
  const safety=paint??(twin?'#25d8fc':'#ffb126');
  const base=group(scene,0,0,aisle),frame=group(base);
  aura(frame,0,.098,0,2.53,3.52,'#000000',.82);
  box(frame,0,.45,-.1,1.09,.47,1.51,ink,.095);
  box(frame,0,.68,-.21,1.16,.46,1.39,safety,.129);
  box(frame,0,.365,-.83,1.12,.22,.22,dark,.049);
  box(frame,0,.86,-.53,1.06,.24,.68,paint??(twin?'#3caded':'#f79921'),.085);
  box(frame,0,.82,-.05,.86,.19,.83,dark,.034);
  box(frame,0,1.02,-.28,.63,.43,.18,'#34466a',.05).rotation.x=-.13;
  const wheels=[];
  for(const side of [-1,1]){
    for(const z of [-.53,.4]){
      const wheel=group(base,side*.566,.378,z);
      const hub=group(wheel);hub.rotation.z=-side*pi/2;
      cyl(hub,0,0,0,.29,.19,'#111d2d',16);
      cyl(hub,0,.105,0,.18,.03,chrome,14);
      cyl(hub,0,.13,0,.114,.02,ink,12);
      box(hub,0,.154,0,.116,.019,.035,safety);
      batch(wheel);wheels.push(wheel);
    }
    box(frame,side*.582,.737,-.23,.034,.095,.5,ink);
    box(frame,side*.44,.711,-.906,.148,.099,.039,'!#ff7156');
    bar(frame,[side*.43,.8,-.6],[side*.43,1.72,-.44],.054,dark);
    bar(frame,[side*.43,.8,.37],[side*.43,1.72,.36],.054,dark);
    box(frame,side*.45,1.143,.583,.108,1.95,.115,'#263449',.016);
    box(frame,side*.45,1.15,.651,.062,1.83,.034,chrome);
    box(frame,side*.31,1.695,.42,.18,.093,.07,'!#fffade');
    box(frame,side*.443,.94,.413,.143,.094,.044,mint);
  }
  box(frame,0,1.736,-.056,1.13,.111,1.079,safety,.04);
  for(let i=-2;i<=2;i++)box(frame,i*.176,1.804,-.056,.055,.029,.66,dark);
  box(frame,0,2.05,.583,1.01,.111,.12,ink);
  cyl(frame,-.346,1.851,-.408,.126,.09,dark,12);
  batch(frame);
  const beacon=cyl(base,-.346,1.954,-.408,.093,.138,'!#ffa538',12);
  const forks=group(base);
  box(forks,0,.11,.675,.99,.31,.12,dark);
  for(const sign of [-1,1]){
    box(forks,sign*.219,.18,.69,.106,.465,.14,rail,.017);
    box(forks,sign*.219,-.037,1.184,.112,.074,1.094,chrome,.018);
  }
  batch(forks);
  // Both pads fold inside the fork channels. At full rise they hug the
  // carton but stay inside the 79 cm opening between shelf guides.
  const pads=[-1,1].map(sign=>{
    const jaw=group(base,0,0,reach);
    box(jaw,0,.165,0,.035,.33,.55,dark);
    box(jaw,sign*.019,.29,0,.012,.079,.56,mint);
    box(jaw,sign*.019,.1,0,.012,.074,.56,safety);
    batch(jaw);return jaw;
  });
  const clampRing=ring(base,0,.12,reach,.63,.036,mint);
  const extension=group(base);
  if(live){
    for(const s of [-1,1]){
      cyl(extension,s*.34,1.04,.69,.035,1.64,chrome,10);
      box(extension,s*.4,1.05,.746,.077,1.71,.09,dark);
    }
    box(extension,0,1.91,.72,.91,.08,.1,rail);
    for(const wheel of wheels)wheel.rotation.order='YXZ';
    forks.position.z=.316;
    batch(extension);
  }else base.traverse(o=>o.castShadow=false);
  return (pose,now)=>{
    base.position.set(pose?.x??0,0,pose?.z??aisle);base.rotation.y=pose?.yaw??0;
    forks.position.y=pose?.h??.31;
    if(live){
      base.position.y=pose.heave;
      base.rotation.set(pose.pitch,pose.yaw,pose.roll,'YXZ');
      extension.position.y=Math.max(0,pose.h-1.42);
      for(const wheel of wheels)if(wheel.position.z<0)wheel.rotation.y=-pose.steer;
    }
    const grip=pose?.play?.recovery?0:pose?.play?.brace||0;
    clampRing.visible=grip>0;
    if(grip)clampRing.scale.setScalar(1.35-.35*grip);
    pads.forEach((jaw,i)=>{
      jaw.visible=grip>0;
      if(!grip)return;
      jaw.position.x=(i?1:-1)*(.391-.023*Math.max(0,(grip-.65)/.35));
      jaw.position.y=forks.position.y;
      jaw.scale.y=Math.min(1,grip/.65);
    });
    for(const wheel of wheels)wheel.rotation.x=(pose?.travel??0)/.29;
    beacon.visible=!!pose&&pose.phase!=='ready'&&Math.sin(now*12)>-.18;
  };
}
// Transfer is one-way. The cyan twin cannot put a parcel onto the real belt.
export const offset=10,backshift=-4;
function incident(scene){
  const puff=group(scene),pieces=[];
  const flash=ring(puff,0,.12,0,.86,.044,'!#ffb233');
  for(let i=0;i<36;i++){
    const smoke=i>=24;
    const g=ball(puff,0,0,0,1,1,1,smoke?'#59627b':i%3?'!#ff7733':'!#ffe577',7);
    g.castShadow=false;pieces.push(g);
  }
  return (pose,now)=>{
    puff.visible=pose?.phase==='impact'&&pose.remaining>26.9;
    if(!puff.visible)return;
    const age=30-pose.remaining,fade=Math.min(1,Math.max(0,(3.1-age)*2.5));
    puff.position.set(pose.x+.86*Math.sin(pose.yaw),0,pose.z+.86*Math.cos(pose.yaw));
    flash.visible=age<.55;flash.scale.setScalar(.52+age*3.2);
    pieces.forEach((g,i)=>{
      const smoke=i>=24,spark=i<8,t=(age*(smoke?.61:1.8)+i*.237)%1,angle=i*2.39;
      const r=spark?.42+1.16*t:.65*(1-t*.55),sz=(smoke?.19+.29*t:spark?.059:.32-.28*t)*fade;
      g.position.set(Math.sin(angle)*r,.73+(spark?4*t*(1-t):t*(smoke?2.48:1.52))+(smoke?1.1:0),Math.cos(angle)*r);
      g.scale.set(sz,sz*(smoke?1:2.47),sz);
    });
  };
}
export function depot(scene,twin,objects,shared=false){
  const first=objects?.length;
  const {shell,packs}=building(scene,twin),drive=forklift(scene,twin),fire=incident(scene);
  if(objects)for(const [i,{pack,g}] of packs.entries()){
    objects.push({node:g,kind:'rack',name:'Bay '+bays[i].bay,size:[2.72,3.28,1.38],y:1.53,bay:bays[i].bay});
    objects.push({node:pack,kind:'load',name:'Load',size:[.91,.7,.84],y:.35,bay:bays[i].bay});
  }
  const restock=inventory(scene,objects);
  const carried=shared?null:stripedBox(scene);
  const label=carried&&seal(carried,.43,.457);
  if(carried)objects.push({node:carried,kind:'load',name:'Load',size:[.91,.85,.84]});
  const team=Array.from({length:5},(_,i)=>patrol(scene,objects,i)),orb=shared?sharedBall(scene):null;
  const floor=traffic(scene,objects),path=routeLines(scene,twin?'#57fff1':'#ffdf77');
  const warnings=damageMarkers(scene,objects?.slice(first)??[]);
  const target=group(scene),glow=twin?'!#55e6ff':'!#ffca56';
  ring(target,0,0,0,.79,.026,glow);
  for(const side of [-1,1]){
    box(target,side*.82,.02,0,.038,.04,1.35,glow);
    for(let i=0;i<4;i++)box(target,side*.55,0,.99+i*.23,.028,.018,.112,glow);
  }
  aura(target,0,.002,.25,3.6,3.6,glow.slice(1),.38);
  const axis=group(scene);
  for(const [dx,dy,dz,color] of [[1,0,0,'!#ff7a86'],[0,0,1,'!#4edcff'],[0,1,0,'!#6dffc1']]){
    bar(axis,[0,0,0],[dx,dy,dz],.022,color);
    bar(axis,[dx,dy,dz],[dx*1.19,dy*1.19,dz*1.19],.064,color,10,0);
  }
  batch(axis);
  scene.traverse(o=>o.castShadow=false);
  return (layout,lift,now,pose,elapsed=9,hideAxes=false)=>{
    pose=loadPose(pose);
    team.forEach((walk,i)=>walk(pose?.walk?.people?.[i]??(i===0?pose?.walk:null)));
    orb?.(pose);
    const trial=lift?.trial,slot=trial&&dockingPoint(lift.bay,trial);
    const factor=(layout?.width??100)/100;
    shell.scale.x=factor;
    const cart=floor(pose?.floorBoxes?{debris:pose.floorBoxes}:layout,elapsed);
    path(elapsed>=4&&pose?.walk?.reason!=='blocked'?trial:null,pose?.phase==='blocked');
    // Preserve the original approach view for historical checkpoints.
    let vehicle=pose;
    if(twin&&!pose?.signal&&trial?.lane==null){
      vehicle=null;
      if(trial){
        const blend=Math.min(1,Math.max(0,(now-lift.started-.36)/1.64));
        const p=trial.sim.start.map((v,i)=>v+(trial.predicted[i]-v)*blend);
        vehicle={...dockingPoint(lift.bay,trial,p),travel:blend*.3,phase:'forecast'};
      }
    }
    drive(vehicle,now);fire?.(pose,now);
    const task=pose?.signal?.task;
    target.visible=!!slot||task?.i>=5&&task.kind!=='retrieve';
    if(!slot&&target.visible){
      const index=task.i-5;
      const bay=task.bay??Math.floor(index/6),a=layout.angle[bay]*pi/180,u=across(task.slot??1);
      target.position.set(layout.rackX[bay]+u*Math.cos(a),.105,deepZ+.62-u*Math.sin(a));
      target.rotation.y=a;
    }else target.rotation.y=0;
    const load=pose?.load,parcel=pose?.beltParcel;
    if(carried){
      carried.rotation.z=pose?.lean||0;
      carried.visible=!!(load?.kind==='return'||load?.orange||parcel?.orange);
      if(carried.visible){
        label(load??parcel);
        if(load){
          carried.position.set(...pose.cargo);carried.position.y+=side/2;
          carried.rotation.y=pose.yaw+load.yaw;
        }else{
          carried.position.set(2,.62+side/2,-12.41+parcel.progress*1.45);carried.rotation.y=0;
        }
      }
    }
    if(slot)target.position.set(trial.faceX??trial.rackX??slot.x,.105,(trial.rackX==null?shelfZ:trial.faceZ??deepZ)+.62);
    axis.visible=!hideAxes&&!!trial&&((twin&&trial.lane==null)||['align','contact','impact','short'].includes(pose?.phase));
    if(axis.visible)axis.position.set(vehicle.x+.68,vehicle.h+.12,vehicle.z-.96);
    packs.forEach(({pack,g,print},i)=>{
      const y=(layout?.height[i]??31)/100;
      const a=(layout?.angle?.[i]??0)*pi/180;
      g.position.set(layout?.rackX?.[i]??bays[i].x*factor,y-.31,layout?.rackX?deepZ:shelfZ);
      g.rotation.y=a;
      const active=pose?.shelves?load??parcel:lift?.part===parts[i]&&pose&&pose.belt<.45&&
        ['lift','carry','lower','belt'].includes(pose.phase)?trial?.parcel??{height:.7,bay:i}:null;
      pack.visible=!!active&&active.bay===i&&!active.orange&&active.kind!=='return';
      if(!pack.visible)return;
      pack.scale.set(side/.91,active.height/.69,side/.91);
      print(active.id==null?null:active,.34);
      pack.children.at(-1).scale.y=.31/pack.scale.y;
      if(parcel&&!load){
        pack.position.set(2,.62,-12.41+parcel.progress*1.45);pack.rotation.set(0,0,0);
      }else{
        pack.position.set(...pose.cargo);
        pack.rotation.set(0,pose.yaw+pi,pose.lean||0,'YXZ');
        if(pose.phase==='belt')pack.position.z=-12.35+pose.belt*2.28;
      }
    });
    restock(layout,packs,pose,lift);
    warnings(pose,pose?.floorBoxes??layout?.debris);
    return cart;
  };
}
export function warehouseScene(scene,bot){
  station(scene);
  const rack=backpackRack(scene,bot),update=booth(scene),held=V();
  const payload=colors.map(c=>{
    const g=carton(scene,c);batch(g);g.traverse(o=>o.castShadow=false);return g;
  });
  return (s,now)=>{
    rack(s.gear);
    const lift=s.lift??s.garden?.ticket;
    const belt=lift?.phase==='ready'?1:lift?.phase==='belt'?Math.max(0,Math.min(1,(now-lift.arrived)/1.6)):0;
    update(lift,{belt});
    payload.forEach((box,i)=>{
      const onBelt=belt>0&&lift.part===parts[i];
      box.visible=onBelt||!!s.hand?.box&&parts[i]===s.hand.part;
      if(!box.visible)return;
      if(onBelt){
        const drop=s.lift?0:Math.max(0,(belt-.7)/.3);
        box.position.set(2,.62-.66*drop*drop,hatchZ-(1-belt)*1.59+drop*.52);
        box.scale.setScalar(1);box.rotation.y=0;return;
      }
      const t=s.hand.pickedAt==null?1:Math.min(1,Math.max(0,(now-s.hand.pickedAt)/.58));
      bot.localToWorld(held.set(0,.72,-.74));
      box.position.set(2,.62,hatchZ).lerp(held,t);
      box.position.y+=.94*Math.sin(t*pi);
      box.rotation.y=bot.rotation.y*t;box.scale.setScalar(1-.19*t);
    });
  };
}

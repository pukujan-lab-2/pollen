// Pollen's models face +Z. The warehouse reports (x, y, yaw) with Z up.
import {T,group,box,cyl,ring,bar,mark,ball,aura,batch,pi,canvasTexture,rng} from '../src/kit.js';
import {forklift,carton} from './warehouse.js';
import {patrol} from './person.js';
import {parts,colors} from './grid.mjs';
import {gameBall} from './traffic.js';
import {truckHUD} from './truck-hud.js';

export const fleetColors=['#25d8fc','#ffb338','#c397ff','#6df3af'];
const mint='!#69ffdc',cyan='!#61e3ff',steel='#879bb8',rail='#445478',ink='#172640';
// Z-up physics to Three's Y-up (x, z, -y), including tumbling bodies.
function orient(node,q){
  node.quaternion.set(q[1],q[3],-q[2],q[0]).normalize();
}
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));

function rack(scene,x,z,index){
  const node=group(scene,x,0,z),lower=group(node),upper=group(node);
  const tint=index<2?cyan:index<4?'!#7fb4ff':'!#ed9c4f';
  aura(lower,0,.095,0,16,3.5,'#000000',.65);
  for(let k=-6;k<=6;k+=3){
    for(const edge of [-.78,.78]){
      box(lower,k,.64,edge,.13,1.18,.14,rail);
      box(upper,k,2.24,edge,.13,2.02,.14,rail);
      box(lower,k,.3,edge,.21,.42,.22,'#ffb126');
      box(upper,k,1.67,edge*1.1,.056,1.54,.025,tint);
    }
    if(Math.abs(k)===6)for(const sign of [-1,1])
      bar(upper,[k,.33,sign*.75],[k,3,-sign*.75],.044,steel,6);
  }
  for(const level of [0,1,2]){
    const y=.29+1.16*level,deck=level===0?lower:upper;
    box(deck,0,y,0,12.12,.13,1.72,steel);
    for(const s of [-1,1])box(deck,0,y,.87*s,12.12,.045,.03,tint);
    for(let i=0;i<12;i++){
      if(index<2&&level===0)continue; // The eight live stock slots.
      if((i*5+level+index)%7<2)continue;
      const c=['#bc7339','#89acbb','#da7729','#579fc1','#d89f5d'][(i+level+index)%5];
      const pack=carton(deck,c,i-5.5,y+.07,0);
      pack.scale.set(.89,.62+((i*5+index*3+level)%7)*.092,1.08);
      pack.rotation.y=i%2*pi;
    }
  }
  for(let i=0;i<4;i++){
    const xx=i*3-4.5;
    box(upper,xx,3.32,0,2.83,.51,1.67,ink,.05);
    for(const sign of [-1,1])mark(upper,String.fromCharCode(65+index)+'  '+(i+1).toString().padStart(2,'0'),
      xx,3.34,sign*.85,1.96,tint.slice(1),sign===1?0:pi);
  }
  batch(lower);batch(upper);
  return {node,upper,z};
}

function slab(scene){
  // Aggregate, expansion joints, rubber scuffs and paired tyre tracks.
  const random=rng(107),map=canvasTexture(3072,2048,(q,w,h)=>{
    const pixels=q.createImageData(w,h);
    for(let i=0;i<pixels.data.length;i+=4){
      const c=75+random()*12;
      pixels.data[i]=c-19;pixels.data[i+1]=c+11;pixels.data[i+2]=c+28;pixels.data[i+3]=255;
    }
    q.putImageData(pixels,0,0);
    q.scale(w/60,h/40);q.translate(2,20);
    q.fillStyle='#0d27394a';
    for(let x=0;x<58;x+=4)q.fillRect(x,-20,.025,40);
    for(let y=-18;y<20;y+=4)q.fillRect(-2,y,60,.025);
    for(let i=0;i<400;i++){
      q.save();q.translate(random()*60-2,random()*40-20);
      q.rotate(random()*Math.PI);q.fillStyle='#111c2917';
      q.fillRect(0,0,.025+random()*.08,random()*.62);
      q.restore();
    }
    for(const y of [0,9,-9])for(const off of [-.5,.5]){
      q.fillStyle='#141d291f';q.fillRect(5,y+off,41,.19);
      for(const x of [5,46]){
        q.beginPath();q.strokeStyle='#14253826';q.lineWidth=.17;
        q.arc(x+(x===5?2:-2),y-2,2+off,x===5?pi/2:0,x===5?pi:pi/2);q.stroke();
      }
    }
  });
  const mesh=new T.Mesh(new T.PlaneGeometry(60,40),new T.MeshStandardMaterial({map,roughness:.82}));
  mesh.rotation.x=-pi/2;mesh.position.set(28,.078,0);mesh.receiveShadow=true;
  scene.add(mesh);
}

function floor(scene,{racks,docks,tags,bays},walls){
  const shell=group(scene);
  box(shell,28,-.46,0,60.5,.92,40.5,ink,.15);
  slab(scene);
  for(const [x,z,w,d] of [[28,-20,60,.36],[28,20,60,.36],[-2,0,.36,40],[58,0,.36,40]]){
    const wall=group(scene,x,0,z),width=Math.max(w,d);
    walls.push({wall,axis:w<d?'x':'z'});
    box(shell,x,.162,z,w,.17,d,rail);
    if(w<d)wall.rotation.y=pi/2;
    box(wall,0,2.51,0,width,5,.36,'#5f7789');
    box(wall,0,.59,0,width,1.12,.52,rail);
    box(wall,0,1.1,0,width,.085,.53,'#ef9e43');
    for(let k=-1;k<=1;k++){
      const door=group(wall,k*12,0,0);
      box(door,0,1.68,0,3.62,3.34,.59,'#637385');
      for(let j=1;j<=11;j++)box(door,0,.27*j,0,3.56,.021,.6,rail);
      for(const sign of [-1,1]){
        box(door,sign*1.85,1.71,0,.18,3.4,.63,ink);
        box(door,sign*1.85,.49,0,.21,.92,.65,'#dba342');
        box(door,sign*.72,2.41,0,.91,.42,.61,ink,.04);
      }
    }
    for(let i=2;i<width;i+=4){
      box(wall,i-width/2,2.58,0,.15,5,.61,ink);
      box(wall,i-width/2+1,3.96,0,1.7,.69,.43,'!#c4dbe8');
      box(wall,i-width/2-1,3.96,0,1.7,.69,.43,'!#c4dbe8');
    }
    batch(wall);
    wall.traverse(o=>o.castShadow=false);
  }
  for(const [x,y] of tags){
    box(shell,x,.088,-y,.24,.009,.24,'#b4c4c9');
    for(const j of [-1,1])for(const k of [-1,1])
      box(shell,x+j*.055,.094,-y+k*.055,j===k?.08:.044,.006,.08,ink);
  }
  for(const sign of [-1,1]){
    for(let i=0;i<62;i++)box(shell,1+i*.86,.095,sign*1.65,.44,.014,.09,'#ffb144').rotation.y=sign*.43;
    for(const line of [3.82,7.13,10.87,15.23])
      box(shell,28,.09,sign*line,56,.012,.06,'#c6d3d4');
    for(const x of [16,36])for(let i=-6;i<6;i++)
      box(shell,x+i+.5,.105,sign*3.58,.51,.012,.053,'#ffeec7');
    for(const x of [8,27,49]){
      const arrow=group(shell,x,.102,sign*9);
      arrow.rotation.y=sign<0?pi:0;
      box(arrow,0,0,0,1.7,.01,.12,'#c2cfd5');
      for(const side of [-1,1])box(arrow,-.53,0,side*.21,.86,.012,.12,'#c2cfd5').rotation.y=-side*.54;
    }
  }
  for(const x of [9,26]){
    for(let n=-5;n<=5;n++)box(shell,x,.096,n*.56,1.46,.018,.19,'#a8c2ce');
    for(const sign of [-1,1])box(shell,x+sign*.93,.097,0,.055,.022,6.5,'#acc5cf');
  }
  docks.forEach(([x,y,h],i)=>{
    const color=i%2?cyan:mint,label=bays[i];
    const dock=group(shell,x,.08,-y);
    if(y<0)dock.rotation.y=pi;
    for(const s of [-1,1]){
      box(dock,s*1.14,.022,2.8,.065,.017,4.45,color);
      for(let k=0;k<8;k++)box(dock,1.42*s,.018,4.68-k*.54,.38,.012,.14,'#f9af41').rotation.y=s*.55;
    }
    mark(dock,label,0,.03,5.39,3.05,color.slice(1)).rotation.x=-pi/2;
    box(dock,0,h-.123,0,2.52,.14,1.14,ink,.03);
    for(let k=-4;k<=4;k++)cyl(dock,0,h-.052,k*.12,.052,2.47,k%2?rail:steel,12).rotation.z=pi/2;
    for(const s of [-1,1]){
      box(dock,s*1.25,1.59,-.35,.16,3.18,.16,rail);
      box(dock,s*1.25,.29,-.35,.24,.56,.24,'#ef9c31');
      if(h>.6)bar(dock,[s*1.25,h-.55,-.36],[s*1.25,h-.1,.43],.055,rail,8);
    }
    box(dock,0,h-.065,.575,2.52,.095,.03,color);
    box(dock,0,2.98,-.35,2.74,.51,.2,ink,.05);
    const zone=['Inbound','Receiving','Sort','Racks','Pick','Outbound','Garden','Drop box'][i];
    mark(dock,label+' · '+zone,0,2.98,-.239,2.65,color.slice(1));
    for(const side of [-1,1])box(dock,side*1.22,2.98,-.23,.064,.26,.04,color);
  });
  batch(shell);
  shell.traverse(o=>o.castShadow=false);
  return racks.map(([x,y],i)=>rack(scene,x,-y,i));
}

function ceiling(scene){
  const roof=group(scene);
  box(roof,28,5.26,0,60,.26,40,'#48566a');
  for(let x=1;x<=57;x+=4){
    box(roof,x,4.94,0,.13,.42,40,rail);
    box(roof,x,4.74,0,.32,.07,40,ink);
    for(const z of [-16,-8,0,8,16]){
      box(roof,x,4.61,z,.56,.14,3.5,steel);
      box(roof,x,4.53,z,.45,.023,3.19,'!#dfeff9');
    }
  }
  for(const z of [-11,-4.5,4.5,11]){
    cyl(roof,28,4.53,z,.079,60,'#cf5136',8).rotation.z=pi/2;
    cyl(roof,28,4.67,z+.47,.23,60,'#8fa3af',12).rotation.z=pi/2;
  }
  batch(roof);
  roof.traverse(o=>o.castShadow=false);
  return roof;
}

// Soft volumes move with the draft through the racks. Overall visibility
// comes from the same density that affects the cameras and range sensors.
function smoke(scene){
  const tex=canvasTexture(128,128,q=>{
    const g=q.createRadialGradient(64,64,0,64,64,64);
    g.addColorStop(0,'#f1f3f8');g.addColorStop(1,'#ffffff00');
    q.fillStyle=g;q.fillRect(0,0,128,128);
  });
  const vapor=group(scene),random=rng(612);
  const clouds=Array.from({length:38},()=>{
    const mat=new T.SpriteMaterial({map:tex,depthWrite:false,transparent:true});
    const puff=new T.Sprite(mat);
    vapor.add(puff);
    puff.scale.set(3+random()*4,2+random()*2,1);
    return {puff,x:random()*56,z:random()*16-8,alt:random()*2};
  });
  return (density,t)=>{
    vapor.visible=density>.01;
    if(!vapor.visible)return;
    for(const {puff,x,z,alt} of clouds){
      puff.position.set(x+Math.sin(t*.84+alt)*2,1.4+alt+.75*Math.cos(t+z),z+Math.sin(.5*t+x)*1.6);
      puff.material.opacity=.46*density;
    }
  };
}

function helpers(scene,rings){
  const flag=group(scene),sweep=group(scene);
  for(const [node,color] of [[flag,'!#ff9939'],[sweep,mint]]){
    aura(node,0,.105,0,1.85,1.9,'#000000',.75);
    rings.push(ring(node,0,.124,0,.69,.03,color));
  }
  box(flag,0,.35,0,.82,.42,.82,ink,.08);
  box(flag,0,.62,0,.76,.26,.76,'#f97316',.08);
  for(const s of [-1,1])box(flag,0,.54,.398*s,.52,.065,.03,'!#fff8be');
  cyl(flag,0,.98,0,.055,.62,rail,12);
  const lamp=ball(flag,0,1.34,0,.195,.2,.195,new T.MeshBasicMaterial(),16);
  const flash=aura(flag,0,.143,0,3.3,3.3,'#ff5022',.68);
  const arm=group(flag,0,.82,0);
  box(arm,0,0,-.35,.12,.17,1.1,'#ff9939',.022);
  for(let i=0;i<4;i++)box(arm,.063,0,-.74+i*.26,.015,.171,.125,'!#fff8be');
  cyl(sweep,0,.25,0,.49,.24,ink);
  cyl(sweep,0,.42,0,.47,.26,'#e8f5ff');
  ring(sweep,0,.564,0,.36,.03,cyan);
  box(sweep,.36,.45,0,.16,.12,.38,ink,.03);
  for(const s of [-1,1])box(sweep,.445,.45,.09*s,.02,.06,.06,mint);
  const brush=group(sweep,.44,.17,0);
  box(brush,0,0,0,.24,.12,1.32,ink,.03);
  box(brush,.085,.01,0,.1,.08,1.28,cyan,.02);
  return {flag,sweep,update(meta,t){
    lamp.material.color.set({red:'#ff5252',amber:'#ffb126',off:'#516282'}[meta.flagger_beacon]);
    flash.visible=meta.flagger_beacon!=='off'&&Math.sin(t*10)>.1;
    arm.position.z=-meta.barrier_m;
    brush.position.x=.44+(meta.cleanup_sweeping?.045*Math.sin(t*24):0);
  }};
}

function hazards(scene,rings){
  const spill=group(scene),crate=group(scene);
  carton(crate,'#d88945',0,-.34,0).scale.set(.89,1,.9);
  batch(crate);
  aura(spill,0,.114,0,2.9,2.9,'#72ddff',.24);
  rings.push(ring(spill,0,.119,0,.98,.032,cyan));
  const geo=new T.OctahedronGeometry(.12);
  const mat=new T.MeshBasicMaterial({color:0xc9f9ff});
  for(let i=0;i<28;i++){
    const a=i*2.4,r=.17+.73*(i%9)/9,q=new T.Mesh(geo,mat);
    q.position.set(r*Math.cos(a),.145,r*Math.sin(a));
    q.scale.set(1.36,.32,.6);q.rotation.y=a;spill.add(q);
  }
  return {spill,update(patch,meta,t){
    spill.visible=!!patch;
    if(patch){
      spill.position.set(patch.center_m[0],0,-patch.center_m[1]);
      spill.scale.set(patch.radius_m,1,patch.radius_m);
    }
    const q=meta.falling;
    crate.visible=!!q;
    if(q){
      crate.position.set(q[0],q[2]+.08,-q[1]);
      orient(crate,q.slice(3));
    }
  }};
}

function walk(scene,objects,index,name,scale=1){
  const root=group(scene),body=group(root);
  const draw=patrol(body,null,index%5,true);
  body.scale.setScalar(scale);
  objects.push({node:root,kind:'worker',name,y:scale*1.04,size:[.75*scale,1.94*scale,.74*scale],maxRange:9});
  let travel=0,speed=0,bend=0;
  return ([x,y],dt,[crouch,carry,rise,facing],kick,t)=>{
    const dx=x-root.position.x,dz=-y-root.position.z,dist=Math.hypot(dx,dz);
    if(dt>0&&dist<1){
      if(dist>.0002||facing!=null){
        const angle=(facing??Math.atan2(dx,dz))-root.rotation.y;
        root.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*Math.min(1,dt*13);
      }
      travel+=dist/scale;
      speed+=(dist/dt-speed)*Math.min(1,dt*10);
      bend+=(crouch-bend)*Math.min(1,dt*6);
    }
    root.position.set(x,0,-y);
    const remaining=kick?Math.max(0,kick[1]-t):0;
    draw({worker:{x:0,z:0,yaw:0,travel,speed,bend,carry:+carry,rise,
      kick:remaining,kickYaw:kick?kick[2]-root.rotation.y:0}});
  };
}

// Positions are interpolated between observer frames. Nothing in the browser
// advances the warehouse, even if the tab is suspended or loses its connection.
export function hall(scene,layout,embedded=false){
  const {racks,people}=layout;
  const walls=[],rings=[],rows=floor(scene,layout,walls);
  const helpers3D=helpers(scene,rings),glass=hazards(scene,rings);
  const roof=ceiling(scene),vapor=smoke(scene);
  if(embedded){
    roof.visible=false;
    for(const {wall,axis} of walls)if(axis==='z'&&wall.position.z>0)wall.visible=false;
  }
  const objects=[];
  // Lower shelves A01–A04 and B01–B04 mirror posted stock. A rack
  // move changes visible boxes only after the load and forks separate.
  const slots=Array.from({length:8},(_,i)=>{
    const row=rows[Math.floor(i/4)],shelf=group(row.node,(i%4)*3-4.5,.37,0);
    return colors.map(color=>{
      const set=group(shelf);
      const goods=Array.from({length:4},(_,k)=>{
        const pack=carton(set,color,(k%2-.5)*1.1,0,(k<2?-.36:.36));
        pack.scale.set(.96,1,.74);batch(pack);return pack;
      });
      return {set,goods};
    });
  });
  const fleet=fleetColors.slice(0,layout.docks.length/2).map((color,i)=>{
    const layer=group(scene),pallet=group(scene);
    const drive=forklift(layer,true,true,color);
    box(pallet,0,0,0,.8,.14,1.2,'#a57549',.02);
    for(const z of [-.525,.525])box(pallet,0,-.152,z,.8,.16,.11,'#916640',.012);
    const height=layout.carton_heights?.[i]??.7;
    carton(pallet,color,0,.072,0).scale.set(.88,1.04*height/.7,1.23);
    batch(pallet);
    const manifests=parts.map((part,k)=>{
      const label=group(pallet,0,height+.115,0);
      box(label,0,0,0,.72,.018,.23,ink);
      mark(label,part,0,.012,0,.86,colors[k]).rotation.x=-pi/2;
      label.visible=false;
      return label;
    });
    const target=group(scene);
    objects.push({node:target,name:'Truck '+(i+1),kind:'cart',y:1.04,size:[1.23,2.1,2.85],color,truck:true},
      {node:pallet,name:'Load '+(i+1),kind:'load',y:height/2,size:[.9,height+.17,1.2],color});
    return {drive,pallet,manifests,target,pose:{travel:0,color}};
  });
  // The overlay follows the selected driver's current path, including a
  // diversion. Keep a single instanced mesh for all the floor marks.
  const trail=new T.InstancedMesh(new T.BoxGeometry(.09,.018,.57),new T.MeshBasicMaterial(),96);
  trail.frustumCulled=false;
  scene.add(trail);
  const stamp=new T.Object3D();
  function drawTrail(q,visible){
    trail.visible=visible;
    if(!visible)return;
    trail.material.color.set(q.color);
    const pts=q.route;
    let n=0;
    for(let i=1;i<pts.length&&n<96;i++){
      const [x,y]=pts[i],[a,b]=pts[i-1];
      if(Math.hypot(x-a,y-b)<.4)continue;
      stamp.position.set((x+a)*.5,.136,-(y+b)*.5);
      stamp.rotation.y=Math.atan2(x-a,b-y);
      stamp.updateMatrix();
      trail.setMatrixAt(n++,stamp.matrix);
    }
    trail.count=n;trail.instanceMatrix.needsUpdate=true;
  }
  const parcels=Array.from({length:layout.parcel_count},(_,i)=>{
    const node=group(scene);
    carton(node,['#d48039','#ea9953','#c58c54'][i%3],0,-.22,0).scale.set(.57,.64,.57);
    batch(node);
    objects.push({node,kind:'cart',name:'Parcel',y:0,size:[.5,.44,.46],maxRange:8,color:'#ffbd7d'});
    return node;
  });
  const {flag,sweep}=helpers3D;
  const orb=gameBall(scene);
  rings.push(orb.spot);
  orb.piece.scale.setScalar(.14/.314);
  const cart=group(scene);
  box(cart,0,.38,0,1.32,.58,.86,rail,.06);
  box(cart,0,.68,0,1.36,.06,.90,cyan);
  carton(cart,'#d97024',0,.71,0).scale.setScalar(.62);
  for(const side of [-1,1]){
    for(const k of [-1,1])cyl(cart,.48*side,.2,.4*k,.124,.084,ink,10).rotation.x=pi/2;
    box(cart,-.61,.9,.38*side,.058,.56,.047,steel);
  }
  box(cart,-.61,1.19,0,.058,.052,.83,steel);
  batch(cart);
  const workers=people.map(([id,role],i)=>({
    id,key:id==='ped_1'?'actor-1':id,
    draw:walk(scene,objects,i,role[0].toUpperCase()+role.slice(1),role==='child'?.67:.92+.026*(i%4))
  }));
  objects.push(
    {node:flag,name:'Flagger',kind:'cart',y:.78,size:[.88,1.48,.88],color:'#ffb05e'},
    {node:sweep,name:'Sweeper',kind:'cart',y:.36,size:[1.28,.63,1.16],color:'#67ffcb'},
    {node:orb.piece,name:'Ball',kind:'ball',size:[.65,.65,.65]},
    {node:cart,name:'Cart',kind:'cart',y:.57,size:[1.34,1.08,.9]},
    {node:glass.spill,name:'Glass',kind:'cart',y:.16,size:[2,.18,2],color:'#78e4ff'}
  );
  function drawMap(ctx,pose,direction,half){
    ctx.resetTransform();ctx.clearRect(0,0,312,278);
    ctx.translate(156,139);ctx.scale(5,5);ctx.translate(-28,0);
    ctx.lineWidth=.24;ctx.strokeStyle='#496e8a';ctx.strokeRect(-2,-20,60,40);
    ctx.fillStyle='#476887';
    for(const [x,y,w,d] of racks)ctx.fillRect(x-w,-y-d,2*w,2*d);
    ctx.beginPath();ctx.moveTo(pose.x,pose.z);
    for(const [x,y] of pose.route)ctx.lineTo(x,-y);
    ctx.setLineDash([1,.9]);
    ctx.lineWidth=.45;ctx.strokeStyle=pose.color;ctx.stroke();ctx.setLineDash([]);
    for(const {node,color,kind,truck} of objects)if(node.visible&&kind!=='load'&&!truck){
      ctx.fillStyle=color??(kind==='ball'?'#eaff55':'#ff9ac5');
      ctx.beginPath();ctx.arc(node.position.x,node.position.z,.65,0,pi*2);ctx.fill();
    }
    const compact=ctx.canvas.getAttribute('aria-expanded')!=='true';
    for(const [i,{pose:q}] of fleet.entries()){
      ctx.save();ctx.translate(Math.max(.8,Math.min(55.2,q.x)),q.z);
      ctx.beginPath();ctx.arc(0,0,compact?3.45:2.1,0,pi*2);ctx.fillStyle=q.color;ctx.fill();
      if(q===pose){ctx.strokeStyle='white';ctx.lineWidth=.48;ctx.stroke()}
      ctx.fillStyle='#071a32';ctx.font=compact?'bold 5.5px sans-serif':'bold 3.2px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(i+1,0,.16);ctx.restore();
    }
    ctx.translate(pose.x,pose.z);ctx.rotate(pi/2-pose.yaw);
    if(direction!=null){
      const a=-direction*pi/2;
      ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,10,a-half,a+half);ctx.closePath();
      ctx.fillStyle='#5bd4ff58';ctx.fill();ctx.strokeStyle='#83dcff';ctx.stroke();
    }
    ctx.fillStyle='white';ctx.beginPath();ctx.moveTo(4.1,0);ctx.lineTo(2.6,-1.23);
    ctx.lineTo(2.6,1.23);ctx.fill();
  }
  const hud=embedded?null:truckHUD(objects,{drawMap,keepCabClear:true});
  const contactRing=ring(scene,0,.13,0,.78,.045,'!#ff784f');
  let pose,previous;
  function paint(frame,labels,selected){
    for(const ring of rings)ring.visible=labels;
    const {positions:p,t,meta,patch}=frame;
    const hit=meta.failures.latest,age=hit?t-hit.sim_ns/1e9:Infinity;
    contactRing.visible=age>=0&&age<5;
    if(contactRing.visible){
      const [x,y]=hit.position_m;
      contactRing.position.set(x,.13,-y);
    }
    const dt=previous==null?0:clamp(t-previous,0,.16);
    previous=t;
    fleet.forEach(({drive,pallet,manifests,pose:q,target},i)=>{
      const m=meta.trucks[i],[x,y,yaw]=p[m.id];
      Object.assign(q,{x,z:-y,yaw:yaw+pi/2,load:m.forklift_carrying,route:m.route,
        speed:m.speed_mps,h:m.fork_height+.08,heightMeters:m.fork_height,steer:m.steer,
        heave:m.suspension[0],pitch:m.suspension[1],roll:m.suspension[2],
        phase:m.forklift_carrying?'carry':m.returning?'return':'drive'});
      q.travel+=dt*q.speed;
      drive(q,t);
      target.visible=i!==selected;
      target.position.set(x+.45*Math.sin(q.yaw),0,-y+.45*Math.cos(q.yaw));
      target.rotation.y=q.yaw;
      const [px,py,pz]=p[m.cargo];
      pallet.position.set(px,pz+.08,-py);
      orient(pallet,m.cargo_q);
      manifests.forEach((label,k)=>label.visible=m.supply===parts[k]);
    });
    const stock=meta.operations?.racks??meta.racks??[];
    slots.forEach((slot,i)=>{
      const item=stock.find(b=>b.slot===i+1);
      slot.forEach(({set,goods},k)=>{
        set.visible=parts[k]===item?.part;
        if(set.visible)goods.forEach((p,n)=>p.visible=n<item.qty);
      });
    });
    pose=fleet[selected].pose;
    drawTrail(pose,labels);
    parcels.forEach((node,i)=>{
      const [x,y,z,...rotation]=meta.parcels[i];
      node.position.set(x,z+.08,-y);orient(node,rotation);
    });
    for(const [key,node] of [['flagger-1',flag],['cleanup-1',sweep]]){
      const [a,b,heading]=p[key];
      node.position.set(a,0,-b);node.rotation.y=heading;
    }
    for(const {id,key,draw} of workers)draw(p[key],dt,meta.workers[id],meta.kick?.[0]===id?meta.kick:null,t);
    const [bx,by,bz]=p.ball;
    orb.draw({ball:{x:bx,y:bz,z:-by,spinX:0,spinY:0,spinZ:0},age:10});
    orient(orb.piece,meta.ball_q);
    cart.position.set(p.other_cart[0],0,-p.other_cart[1]);
    cart.rotation.y=meta.cart_yaw;
    rows.forEach(({node,z},i)=>node.position.z=z-(i===meta.rack?meta.rack_offset:0));
    helpers3D.update(meta,t);
    glass.update(patch,meta,t);
    vapor(meta.smoke_density,t);
  }
  // Cut away the near upper shelves only when they obscure the working lane.
  function cutaway(camera,target,cab){
    roof.visible=cab;
    for(const {wall,axis} of walls){
      const side=wall.position[axis],delta=camera.position[axis]-side;
      // Retain the curb at all times. Hide only an intervening facade.
      wall.visible=!target||delta*(target[axis]-side)>0||
        camera.position.y*Math.abs((target[axis]-side)/(camera.position[axis]-target[axis]))>6.4;
    }
    for(const {node,upper} of rows){
      upper.visible=true;
      if(!target)continue;
      const dx=camera.position.x-target.x,dz=camera.position.z-target.z;
      // Only strip the upper levels of shelves intersecting the view ray.
      for(const z of [-1,0,1]){
        const f=(node.position.z+z-target.z)/dz;
        if(f>0&&f<1&&camera.position.y*f<4&&Math.abs(target.x+dx*f-node.position.x)<7.5){
          upper.visible=false;break;
        }
      }
    }
  }
  return {paint,cutaway,hud,get pose(){return pose},flag,sweep,orb:orb.piece};
}

export function observerFrame({observer:o,meta}){
  const rows=o.poses??[...o.robots,...o.cartons,...o.actors];
  const positions=Object.fromEntries([...rows,...meta.extra_actors].map(r=>[r.robot_id??r.handle,r.pose]));
  return {t:o.sim_ns/1e9,ns:o.sim_ns,epoch:o.epoch,positions,meta,patch:(o.floor_hazards??o.floor_hazard_updates)[0]};
}
export function interpolate(now,previous,current,arrived){
  if(!previous)return current;
  const span=current.t-previous.t,k=clamp((now-arrived)/(span*1000),0,1);
  if(k>=1||span>.25)return current;
  const positions={};
  for(const [key,b] of Object.entries(current.positions)){
    const a=previous.positions[key];
    positions[key]=!a||Math.abs(a[0]-b[0])>2?b:b.map((v,i)=>a[i]+k*(v-a[i]));
  }
  const a=previous.meta,b=current.meta,meta={...b};
  const lerp=(x,y)=>x+(y-x)*k;
  function blend(x,y,start=0){
    if(!x||!y)return y;
    const invert=y.slice(start).reduce((sum,v,i)=>sum+v*x[i+start],0)<0;
    return y.map((v,i)=>lerp(x[i],invert&&i>=start?-v:v));
  }
  for(const key of ['cart_yaw','rack_offset','barrier_m','light_level','smoke_density'])
    meta[key]=lerp(a[key],b[key]);
  meta.falling=blend(a.falling,b.falling,3);
  meta.ball_q=blend(a.ball_q,b.ball_q);
  meta.parcels=b.parcels.map((q,i)=>blend(a.parcels[i],q,3));
  meta.trucks=b.trucks.map((truck,i)=>{
    const last=a.trucks[i];
    return {...truck,fork_height:lerp(last.fork_height,truck.fork_height),steer:lerp(last.steer,truck.steer),
      cargo_q:blend(last.cargo_q,truck.cargo_q),
      suspension:truck.suspension.map((v,j)=>lerp(last.suspension[j],v))};
  });
  meta.workers={};
  for(const [id,worker] of Object.entries(b.workers)){
    const [bend,carry,rise,facing]=worker;
    meta.workers[id]=[bend,carry,lerp(a.workers[id][2],rise),facing];
  }
  return {...current,t:previous.t+k*span,positions,meta};
}

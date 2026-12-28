import {T,V,group,panel,box} from '../src/kit.js';
import {parts} from './grid.mjs';
import {codeName,stock,level,across,side,slotName} from './slots.mjs';
import {label,parcelURL,parseParcel} from './qr.mjs';
import {condition} from './impact-view.js';
const $=id=>document.getElementById(id);
const images=new Map();
function image(parcel){
  const url=parcelURL(parcel);
  if(!images.has(url)){
    const qr=label(parcel),n=qr.getModuleCount(),c=document.createElement('canvas');
    c.width=c.height=n+8;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,n+8,n+8);ctx.fillStyle='#041122';
    for(let j=0;j<n;j++)for(let i=0;i<n;i++)if(qr.isDark(j,i))ctx.fillRect(i+4,j+4,1,1);
    const tex=new T.CanvasTexture(c);tex.magFilter=T.NearestFilter;
    images.set(url,tex);
  }
  return images.get(url);
}
export function seal(parent,size=.34,z=side/2+.004){
  const tag=panel(parent,0,0,z,size,size,null);
  tag.material.side=T.FrontSide;tag.material.transparent=false;
  return (parcel,y=0)=>{
    tag.visible=!!parcel;parent.userData.parcel=parcel;
    if(!parcel)return;
    tag.position.y=y;
    const texture=image(parcel);
    if(tag.material.map!==texture){
      if(!tag.material.map)tag.material.needsUpdate=true;
      tag.material.map=texture;
    }
  };
}
// Six cartons per bay, one instanced draw per material for all 24 bodies.
export function inventory(scene,objects){
  const shape=box(scene,0,0,0,side,1,side,'#ffffff',.025);
  const bodies=new T.InstancedMesh(shape.geometry,shape.material,24);
  const tape=new T.InstancedMesh(new T.BoxGeometry(.12,1.008,side+.003),new T.MeshStandardMaterial({color:'#ffe4b4'}),24);
  scene.remove(shape);scene.add(bodies,tape);
  bodies.frustumCulled=tape.frustumCulled=false;
  const proxies=Array.from({length:24},(_,j)=>{
    const node=group(scene);
    if(objects)objects.push({node,kind:'slot',j,size:[side,1,side]});
    return {node,stick:seal(node)};
  });
  const transform=new T.Object3D(),color=new T.Color();
  let lastLayout,lastEpoch,stocked,signature;
  return (layout,packs,pose,lift)=>{
    const epoch=layout?.epoch??0;
    if(lastEpoch!==epoch){
      lastEpoch=epoch;stocked=Array.from({length:24},(_,j)=>stock(epoch,Math.floor(j/6),j%6));
    }
    const active=lift?.trial,removed=lift&&pose&&active?.outcome!=='impact'&&['lift','carry','lower','belt','park','ready'].includes(pose.phase)
      ?parts.indexOf(lift.part)*6+(active?.slot??1):-1;
    const contents=pose?.shelves??stocked;
    const key=pose?.shelves?contents.map(v=>v?.id??'-').join(','):removed;
    if(signature===key&&layout===lastLayout)return;
    lastLayout=layout;signature=key;
    let count=0;
    for(let j=0;j<24;j++){
      const {node,stick}=proxies[j],parcel=contents[j];
      node.visible=!!parcel&&j!==removed;
      if(!node.visible)continue;
      const {g,color:tint}=packs[Math.floor(j/6)],a=g.rotation.y;
      const x=across(j%6),y=g.position.y+.31+level(j%6);
      node.position.set(g.position.x+x*Math.cos(a),y+parcel.height/2,g.position.z-x*Math.sin(a));
      node.rotation.y=a;node.scale.y=parcel.height;
      stick(parcel);
      node.children[0].scale.y=.34/parcel.height;
      transform.position.copy(node.position);transform.rotation.y=a;transform.scale.y=parcel.height;
      transform.updateMatrix();
      bodies.setMatrixAt(count,transform.matrix);tape.setMatrixAt(count,transform.matrix);
      bodies.setColorAt(count,color.set(parcel.kind==='return'?'#fa7838':tint));count++;
    }
    bodies.count=tape.count=count;
    bodies.instanceMatrix.needsUpdate=tape.instanceMatrix.needsUpdate=true;
    if(bodies.instanceColor)bodies.instanceColor.needsUpdate=true;
  };
}
export function viewerCard(){
  const card=$('parcelCard');
  function show(parcel,scanned=false,warning){
    if(!parcel)return;
    const url=parcelURL(parcel);
    $('parcelName').textContent=parts[parcel.bay]+' · '+codeName(parcel);
    $('parcelSize').textContent='Bay '+('ABCD'[parcel.bay])+' · '+Math.round(parcel.height*100)+' cm tall'+condition(warning);
    $('parcelState').textContent=scanned?'Truck scanned this code':'Your view only. The truck has its own scanner.';
    $('parcelOpen').href=url;
    const code=image(parcel).image,canvas=$('parcelQR');
    canvas.width=canvas.height=code.width*8;
    const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;
    ctx.drawImage(code,0,0,canvas.width,canvas.height);
    if(!card.matches(':popover-open'))card.showPopover();
  }
  function linked(){
    const parcel=parseParcel('https://pollen.design-bakery.com/forklift'+location.hash);
    if(parcel)show(parcel);
  }
  $('parcelOpen').addEventListener('click',()=>card.hidePopover());
  window.addEventListener('hashchange',linked);linked();
  return show;
}
export function fitReport(check,task){
  const f=task?.fit??check;
  if(!f){
    for(const id of ['fitSlot','fitSize','fitLift','fitPredicted','fitChecked','fitVacant'])$(id).textContent='Pending';
    $('fitRead').textContent='??';
    return;
  }
  const aim=task?.fit?task:check;
  const completed=check?.slot===aim.slot&&check?.bay===aim.bay&&check?.kind===aim.kind;
  $('fitSlot').textContent='Bay '+('ABCD'[aim.bay])+' · '+slotName(aim.slot);
  $('fitSize').textContent=Math.round(f.height*100)+' cm';
  $('fitLift').textContent=Math.round(f.lift*100)+' cm';
  $('fitPredicted').textContent=f.cm.toFixed(1)+' cm';
  $('fitChecked').textContent=completed?check.checked.toFixed(1)+' cm':'Pending';
  const read=task?.fit?task.scan:check&&{id:check.parcel,bay:check.bay};
  $('fitRead').textContent=read?codeName(read):'??';
  $('fitVacant').textContent=aim.kind==='store'?(completed&&check.ok?'Stored':'Empty'):(completed&&check.ok?'Collected':'Occupied');
}

// Hit-test at pointer down so a moving carton keeps its identity until click.
export function parcelTaps(surface,objects,current,inspect,skipDrop){
  let tap;
  surface.addEventListener('pointercancel',()=>tap=null);
  surface.addEventListener('pointermove',e=>{
    if(tap&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>5)tap=null;
  },true);
  const ray=new T.Raycaster();
  surface.addEventListener('pointerdown',e=>{
    tap=null;
    if(!e.isPrimary||e.button!==0||e.target.closest('button'))return;
    const view=current();if(!view)return;
    const {rect:r,camera}=view;
    ray.setFromCamera({x:2*(e.clientX-r.left)/r.width-1,y:1-2*(e.clientY-r.top)/r.height},camera);
    const inverse=new T.Matrix4(),local=new T.Ray(),bounds=new T.Box3(),point=V();
    let best=Infinity,selected;
    for(const o of objects){
      const {node,kind,size}=o;
      if(!node.visible||!node.userData.parcel||!['slot','load','box'].includes(kind))continue;
      local.copy(ray.ray).applyMatrix4(inverse.copy(node.matrixWorld).invert());
      bounds.setFromCenterAndSize(V(0,o.y??0,0),V(...size));
      if(!local.intersectBox(bounds,point))continue;
      const d=point.applyMatrix4(node.matrixWorld).distanceTo(ray.ray.origin);
      if(d<best){selected=o;best=d}
    }
    if(selected){
      skipDrop?.();
      tap={x:e.clientX,y:e.clientY,parcel:selected.node.userData.parcel,kind:selected.kind,warning:selected.node.userData.warning};
    }
  },true);
  surface.addEventListener('click',e=>{
    if(!tap||!current()||Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>5)return;
    const {parcel,kind,warning}=tap;tap=null;
    inspect(parcel,kind,warning);
    e.stopImmediatePropagation();
  },true);
}

import {T,V,pi} from '../src/kit.js';
import {codeName} from './slots.mjs';
import {parts} from './grid.mjs';
import {waypoints} from './fulfillment.mjs';

const $=id=>document.getElementById(id);
const colors={ball:'#eaff55',worker:'#ff9ac5',box:'#ffb05e',rack:'#74dbff',load:'#67ffcb',cart:'#ffe987'};
const signs=[-1,1],point=V(),clip=new T.Matrix4(),screen=new T.Matrix4();
const limit=(x,a,b)=>Math.max(a,Math.min(x,b));

// The labels project the 3D meshes for viewers only. They do not generate
// model observations. The minimap stays north-up as the selected camera turns.
export function truckHUD(objects,{drawMap,keepCabClear=false}={}){
  const canvas=$('miniMap'),ctx=canvas.getContext('2d'),panel=$('objectBoxes');
  const tags=objects.map(o=>{
    const el=document.createElement('div'),label=document.createElement('span');
    el.className='objectMark';el.dataset.kind=o.kind;el.style.setProperty('--hue',o.color??colors[o.kind]);
    el.append(label);panel.append(el);return {el,label};
  });
  function minimap(p,row,direction,angle){
    ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.translate(156,139);ctx.scale(14.65,14.65);ctx.translate(0,20.2);
    ctx.strokeStyle='#425b75';ctx.lineWidth=.09;
    ctx.strokeRect(-8.4,-28.8,16.8,17.3);
    for(const o of objects){
      const {node,kind,bay}=o;
      if(!node.visible||kind==='load'||kind==='slot'||kind==='worker')continue;
      ctx.save();ctx.translate(node.position.x,node.position.z);ctx.rotate(-node.rotation.y);
      ctx.fillStyle=kind==='rack'&&bay!==(p.signal?'ABCD'[p.signal.task.bay]:row.bay)?'#597692':colors[kind];
      const [w,,d]=o.size;ctx.fillRect(-w/2,-d/2,w,d);ctx.restore();
    }
    ctx.beginPath();ctx.moveTo(0,-14.7);
    if(p.signal){
      ctx.moveTo(p.x,p.z);
      for(const a of p.signal.route)ctx.lineTo(a.x,a.z);
    }else for(const [x,z] of waypoints(row.trial))ctx.lineTo(x,z);
    ctx.strokeStyle=p.walk?.reason==='blocked'?'#ff7b6b':'#69ffe8';ctx.lineWidth=.16;ctx.setLineDash([.32,.23]);ctx.stroke();ctx.setLineDash([]);
    if(p.walk){
      ctx.fillStyle=ctx.strokeStyle=colors.worker;
      for(const {worker:w,lead} of p.walk.people??[p.walk]){
      ctx.beginPath();ctx.arc(w.x,w.z,.41,0,pi*2);ctx.fill();
      if(lead){
        ctx.beginPath();ctx.moveTo(w.x,w.z);ctx.lineTo(lead.x,lead.z);ctx.stroke();
        ctx.beginPath();ctx.arc(lead.x,lead.z,.34,0,pi*2);ctx.stroke();
      }
      }
      if(p.signal?.path.length){
        ctx.strokeStyle=colors.ball;ctx.beginPath();
        for(const a of p.signal.path)ctx.lineTo(a.x,a.z);
        ctx.stroke();
      }
    }
    ctx.translate(p.x,p.z);
    if(direction!=null){
      const a=pi/2-p.yaw-direction*pi/2;
      ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,5.1,a-angle,a+angle);
      ctx.closePath();ctx.fillStyle='#5bd4ff58';ctx.fill();
      ctx.strokeStyle='#83dcff';ctx.lineWidth=.08;ctx.stroke();
    }
    ctx.rotate(-p.yaw);
    ctx.fillStyle='white';ctx.beginPath();ctx.moveTo(0,1);
    ctx.lineTo(-.74,-.65);ctx.lineTo(0,-.38);ctx.lineTo(.74,-.65);ctx.closePath();ctx.fill();
  }
  return (camera,rect,pose,row,direction,enabled,pick)=>{
    const {width:w,height:h}=rect;
    const half=Math.atan(Math.tan((camera.fov??0)*pi/360)*w/h);
    if(drawMap)drawMap(ctx,pose,direction,half);
    else minimap(pose,row,direction,half);
    panel.hidden=!enabled;if(!enabled)return;
    screen.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const compact=w<530;
    const focusBox=pose.signal&&['retrieve','scan'].includes(pose.signal.task.kind)?pose.signal.task.i:pick;
    const occupied=[];
    // Leave the truck visible when a pedestrian or load is next to the cab.
    let cab;
    if(keepCabClear&&direction==null){
      point.set(pose.x,1,pose.z).project(camera);
      cab={x:(point.x+1)*w/2,y:(1-point.y)*h/2,r:1.38*h/(rect.worldHeight??(camera.top-camera.bottom))};
    }
    if(pose.signal&&pose.signal.path.length&&!pose.signal.settled){
      for(const q of pose.signal.path){
        point.set(q.x,q.y+.08,q.z).project(camera);
        if(point.z>=-1&&point.z<=1)occupied.push({left:(point.x+1)*w/2-48,top:(1-point.y)*h/2-10});
      }
    }
    const loaded=pose.signal?!!pose.load:['lift','carry'].includes(pose.phase)||pose.phase==='lower'&&pose.z<-13;
    for(let i=0;i<objects.length;i++){
      const o=objects[i],{el,label}=tags[i],{node,kind,size}=o;
      if(kind==='slot'){el.hidden=true;continue}
      const box=kind==='box'&&pose.signal?.map.boxes.find(b=>b.i===o.index);
      const scan=box?.scan;
      const shortCode=compact&&scan&&node.userData.warning;
      const skipLabel=compact&&(kind==='box'&&o.index!==focusBox&&!shortCode||kind==='rack'||kind==='worker'&&pose.signal)||
        kind==='worker'&&(pose.walk?.people?.length??1)>1&&o.index!==pose.play?.worker.id;
      const targetBay=pose.signal?'ABCD'[kind==='load'?pose.load?.bay:pose.signal.task.bay]:row.bay;
      if(!node.visible||o.maxRange&&Math.hypot(pose.x-node.position.x,pose.z-node.position.z)>o.maxRange||pose.signal&&kind==='rack'&&pose.signal.task.kind==='retrieve'||o.bay&&o.bay!==targetBay||kind==='load'&&!loaded||
          kind==='rack'&&(loaded||['belt','ready','park','lower'].includes(pose.phase))){
        el.hidden=true;continue;
      }
      clip.multiplyMatrices(screen,node.matrixWorld);
      let l=w,t=h,r=0,b=0;
      for(const sx of signs)for(const sy of signs)for(const sz of signs){
        point.set(sx*size[0]/2,(o.y??0)+sy*size[1]/2,sz*size[2]/2).applyMatrix4(clip);
        if(point.z< -1||point.z>1)continue;
        const u=(1+point.x)*w/2,v=(1-point.y)*h/2;
        l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v);
      }
      l=Math.max(4,l);r=Math.min(w-4,r);t=Math.max(4,t);b=Math.min(h-4,b);
      if(r-l<9||b-t<7||(r-l)*(b-t)>w*h*.66){el.hidden=true;continue}
      if(w<520&&b>h-55&&l<140)b=h-55;
      if(t>=b){el.hidden=true;continue}
      el.hidden=false;
      const x=Math.round(l),y=Math.round(t);
      el.style.transform='translate3d('+x+'px,'+y+'px,0)';
      el.style.width=Math.round(r-l)+'px';el.style.height=Math.round(b-t)+'px';
      if(skipLabel){label.hidden=true;continue}
      const distance=Math.hypot(pose.x-node.position.x,pose.z-node.position.z);
      const cargo=node.userData.parcel;
      const text=shortCode?codeName(scan):kind==='load'&&cargo?parts[cargo.bay]+' · '+Math.round(cargo.height*100)+' cm':
        pose.signal&&kind==='box'?(scan?codeName(scan)+' · '+parts[scan.bay]:'?? · '+distance.toFixed(1)+' m'):
        o.name+' · '+(kind==='load'?Math.round((pose.heightMeters??pose.h)*100)+' cm up':distance.toFixed(1)+' m');
      if(label.textContent!==text)label.textContent=text;
      const lw=shortCode?36:Math.max(w<500?92:108,text.length*(w<500?6.3:7.5)+15);
      const left=limit((l+r-lw)/2,6,w-lw-6);
      const positions=node.userData.warning?[b+3,t+3]:[t-21,b+3,t+3];
      const top=positions.find(v=>v>=(h<395?39:w<640?84:52)&&v<h-40&&
        !(cab&&Math.abs(left+lw/2-cab.x)<cab.r+lw/2&&Math.abs(v+9-cab.y)<cab.r+9)&&
        !(v>h-150&&left+lw>w-154)&&!occupied.some(a=>Math.abs(a.left-left)<lw&&Math.abs(a.top-v)<22));
      label.hidden=top==null;
      if(top!=null){
        occupied.push({left,top});
        label.style.left=Math.round(left-x-1)+'px';label.style.top=Math.round(top-y-1)+'px';
      }
    }
  };
}

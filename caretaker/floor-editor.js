import {V,T,group,box,batch} from '../src/kit.js';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
// Cartons stay in the striped crossing, within the sensor's calibrated range.
// One editor has its own layout copy and cannot write to the shared service.
export function floorEditor(grid,scene){
  const previous=group(scene);
  for(let i=0;i<15;i++)box(previous,0,.148,-14.9-i*.435,.16,.024,.22,'!#ff7967');
  batch(previous);previous.visible=false;
  const ray=new T.Raycaster(),floor=new T.Plane(V(0,1,0),-.55);
  let active,view,rect,drag,pick=0;
  function locate(e){
    const x=2*(e.clientX-rect.left)/rect.width-1,y=1-2*(e.clientY-rect.top)/rect.height;
    ray.setFromCamera({x,y},view);
    return ray.ray.intersectPlane(floor,V());
  }
  function update(i,x,z){
    const {debris}=active;
    x=clamp(x,-5.95,5.95);z=clamp(z,-18.52,-17.68);
    if(debris.some((o,j)=>j!==i&&Math.hypot(x-o.x,z-o.z)<1.31))return;
    Object.assign(debris[i],{x,z});
  }
  const handles=Array.from({length:3},(_,i)=>{
    const el=document.createElement('button');
    el.className='crateHandle';el.hidden=true;
    el.setAttribute('aria-label','Move box '+(i+1)+' across the aisle');
    el.title='Drag or use the arrow keys';
    el.onpointerdown=e=>{
      if(!e.isPrimary||!view)return;
      e.stopPropagation();el.setPointerCapture(e.pointerId);
      pick=i;const p=locate(e),o=active.debris[i];
      drag={id:e.pointerId,x:o.x-p.x,z:o.z-p.z};
    };
    el.onpointermove=e=>{
      if(e.pointerId!==drag?.id)return;
      const p=locate(e);update(i,p.x+drag.x,p.z+drag.z);
    };
    el.onlostpointercapture=()=>drag=null;
    el.onkeydown=e=>{
      const delta={ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowDown:[0,.12],ArrowUp:[0,-.12]}[e.key];
      if(!delta)return;
      e.preventDefault();pick=i;
      const o=active.debris[i];update(i,o.x+delta[0],o.z+delta[1]);
    };
    grid.append(el);return el;
  });
  return {
    start(layout,lane){
      active={...layout,debris:layout.debris.map(o=>({...o}))};
      pick=0;previous.visible=true;previous.position.x=lane;
      return active;
    },
    draw(cam,bounds){
      view=cam;rect=bounds;
      active.debris.forEach((o,i)=>{
        const p=V(o.x,.55,o.z).project(cam),el=handles[i];
        el.hidden=false;
        el.style.left=(p.x+1)*50+'%';el.style.top=(1-p.y)*50+'%';
        el.setAttribute('aria-pressed',i===pick);
      });
    },
    block(lane){
      const gaps=active.debris.map(o=>Math.abs(o.x-lane));
      pick=gaps.indexOf(Math.min(...gaps));
      update(pick,lane,-18.1);
    },
    finish(lane=null){
      for(const el of handles)el.hidden=true;
      active=view=drag=null;
      previous.visible=lane!=null;previous.position.x=lane??0;
    }
  };
}

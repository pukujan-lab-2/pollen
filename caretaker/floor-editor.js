import {V,T,group,box,batch} from '../src/kit.js';
import {barrier} from './reroute.mjs';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const $=id=>document.getElementById(id);
// Handles are projected into the actual overhead camera and own their
// pointer, so translating a carton doesn't also move the room.
export function floorEditor(grid,scene,change){
  const previous=group(scene);
  for(let i=0;i<20;i++)box(previous,0,.148,-14.9-i*.435,.14,.024,.22,'!#ff7967');
  batch(previous);previous.visible=false;
  const ray=new T.Raycaster(),floor=new T.Plane(V(0,1,0),-.55);
  let active,view,rect,drag,pick=0;
  function locate(e){
    const x=2*(e.clientX-rect.left)/rect.width-1,y=1-2*(e.clientY-rect.top)/rect.height;
    ray.setFromCamera({x,y},view);
    return ray.ray.intersectPlane(floor,V());
  }
  const free=(x,z,except)=>active.debris.every((o,j)=>except===j||Math.hypot(x-o.x,z-o.z)>=1.29);
  function commit(debris,selected){
    const next={...active,debris};
    if(!change(next))return;
    pick=selected;active=next;
    $('removeCrate').disabled=debris.length<=1;
    $('addCrate').disabled=debris.length>=7;
  }
  function update(i,x,z){
    x=clamp(x,-6.42,6.42);z=clamp(z,-18.5,-17.68);
    if(!free(x,z,i))return;
    commit(active.debris.map((o,j)=>j===i?{...o,x,z}:o),i);
  }
  const handles=Array.from({length:7},(_,i)=>{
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
  $('blockRoute').onclick=()=>commit(barrier(),3);
  $('removeCrate').onclick=()=>{
    if(active.debris.length>1)commit(active.debris.filter((o,i)=>i!==pick),Math.max(0,pick-1));
  };
  $('addCrate').onclick=()=>{
    const list=active.debris;
    if(list.length>=7)return;
    const x=Array.from({length:129},(_,i)=>(i-64)/10)
      .sort((a,b)=>Math.abs(a)-Math.abs(b)).find(x=>free(x,-18.1));
    // If there isn't a contiguous gap, spread the boxes across the strip.
    commit(x==null?barrier().slice(0,list.length+1):[...list,{x,z:-18.1,yaw:0}],list.length);
  };
  function hide(){
    for(const el of handles)el.hidden=true;
    view=drag=null;
  }
  return {
    start(layout){
      if(layout!==active){
        active=layout;pick=0;
        $('removeCrate').disabled=active.debris.length<=1;
        $('addCrate').disabled=active.debris.length>=7;
      }
    },
    previous(lane){previous.visible=lane!=null;previous.position.x=lane??0},
    hide,
    get pick(){return pick},
    draw(cam,bounds){
      view=cam;rect=bounds;
      handles.forEach((el,i)=>{
        const o=active.debris[i];
        if(!o){el.hidden=true;return}
        const p=V(o.x,.55,o.z).project(cam);
        el.hidden=Math.abs(p.x)>.99||Math.abs(p.y)>.99;
        el.style.left=(p.x+1)*50+'%';el.style.top=(1-p.y)*50+'%';
        el.style.width=clamp(bounds.width*1.52/(cam.right-cam.left),29,70)+'px';
        el.setAttribute('aria-pressed',i===pick);
      });
    }
  };
}

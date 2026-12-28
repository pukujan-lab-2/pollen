import {boundaries,available} from './arena.mjs';
import {pathPoint} from './fulfillment.mjs';
import {V,T,group,box} from '../src/kit.js';
import {barrier} from './reroute.mjs';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const $=id=>document.getElementById(id);
// Handles are projected into the actual overhead camera and own their
// pointer, so translating a carton doesn't also move the room.
export function floorEditor(grid,scene,change){
  const previous=group(scene);
  const marks=Array.from({length:20},()=>box(previous,0,.148,0,.14,.024,.22,'!#ff7967'));
  previous.visible=false;
  const ray=new T.Raycaster(),floor=new T.Plane(V(0,1,0),-.55);
  let active,view,rect,drag,pick=0,gesture=0;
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
    const room=boundaries(active),edge=room.edge-.65;
    x=clamp(x,-edge,edge);z=clamp(z,room.low+.65,room.high-.65);
    if(!free(x,z,i)||!available(room,{x,z},.62))return;
    commit(active.debris.map((o,j)=>j===i?{...o,x,z}:o),i);
  }
  const handles=Array.from({length:7},(_,i)=>{
    const el=document.createElement('button');
    el.className='crateHandle';el.hidden=true;
    el.setAttribute('aria-label','Move box '+(i+1)+' across the warehouse floor');
    el.title='Drag or use the arrow keys';
    el.onpointerdown=e=>{
      if(!e.isPrimary||!view)return;
      e.stopPropagation();el.setPointerCapture(e.pointerId);
      gesture++;pick=i;const p=locate(e),o=active.debris[i];
      drag={id:e.pointerId,x:o.x-p.x,z:o.z-p.z};
    };
    el.onpointermove=e=>{
      if(!active||e.pointerId!==drag?.id)return;
      const p=locate(e);update(i,p.x+drag.x,p.z+drag.z);
    };
    el.onlostpointercapture=()=>drag=null;
    el.onkeydown=e=>{
      const delta={ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowDown:[0,.25],ArrowUp:[0,-.25]}[e.key];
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
    inventoryChanged(){drag=null;active=null;pick=0},
    start(layout){
      if(layout!==active){
        active=layout;pick=Math.max(0,Math.min(pick,active.debris.length-1));
        $('removeCrate').disabled=active.debris.length<=1;
        $('addCrate').disabled=active.debris.length>=7;
      }
    },
    previous(route){
      previous.visible=!!route;
      if(route)for(const [i,line] of marks.entries()){
        const z=-14.9-i*.435,path=pathPoint(route,z);
        line.position.set(path.x,.148,z);line.rotation.y=path.angle;
      }
    },
    hide,
    get pick(){return pick},
    get gesture(){return drag?gesture:null},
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

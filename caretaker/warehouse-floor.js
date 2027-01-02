import {group} from '../src/kit.js';
import {hall,interpolate,observerFrame} from './hall.js';
import {subscribe} from './stream.mjs';

// Both views subscribe to the same server. The greenhouse only requests
// positions and animations, at half the rate of the instrument cameras.
export function warehouseFloor(scene){
  const floor=group(scene,-14,0,-22.45);
  floor.scale.setScalar(.5);
  let world,current,previous,arrived,unsubscribe,online=false;
  function connect(){
    if(document.hidden||unsubscribe)return;
    unsubscribe=subscribe('/api/floor',{
      snapshot(event){
        const data=JSON.parse(event.data);
        world??=hall(floor,data.layout,true);
        previous=null;current=observerFrame(data);
        arrived=performance.now();online=true;
      },
      message(event){
        if(!world)return;
        const next=observerFrame(JSON.parse(event.data));
        if(next.ns<=current.ns)return;
        previous=current;current=next;arrived=performance.now();online=true;
      },
      offline(){online=false}
    });
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){unsubscribe?.();unsubscribe=null;online=false}
    else connect();
  });
  connect();
  return now=>{
    if(!world||!current||!online||now-arrived>3000)return null;
    const frame=interpolate(now,previous,current,arrived);
    world.paint(frame,false,0);
    return frame.meta.trucks.map(truck=>{
      const [x,y]=frame.positions[truck.id];
      return {id:truck.id,x:floor.position.x,z:floor.position.z,pose:{
        x:x*floor.scale.x,z:-y*floor.scale.z,load:truck.forklift_carrying,speed:truck.speed_mps
      }};
    });
  };
}

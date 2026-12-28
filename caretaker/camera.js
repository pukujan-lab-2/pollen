// Touch uses the primary finger to move the lab. A second finger turns
// the view around the midpoint and changes the scale by the pinch ratio.
export function gestures(surface,{slide,orbit,scale}){
  const pointers=new Map();
  surface.oncontextmenu=e=>e.preventDefault();
  surface.onpointerdown=e=>{
    if(e.target.closest('button'))return;
    if(e.isTrusted)surface.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,pan:e.pointerType==='touch'||e.shiftKey||e.button!==0});
  };
  surface.onlostpointercapture=surface.onpointerup=surface.onpointercancel=e=>pointers.delete(e.pointerId);
  surface.onpointermove=e=>{
    const p=pointers.get(e.pointerId);if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    if(pointers.size===2){
      const q=[...pointers.values()].find(o=>o!==p);
      const before=Math.hypot(p.x-q.x,p.y-q.y),after=Math.hypot(e.clientX-q.x,e.clientY-q.y);
      if(before>15&&after>15)scale(after/before);
      orbit(dx/2,-dy/2);
    }else if(pointers.size===1){
      if(p.pan)slide(dx,dy);else orbit(dx,dy);
    }
    p.x=e.clientX;p.y=e.clientY;
  };
  surface.onwheel=e=>{
    e.preventDefault();
    if(!e.ctrlKey&&!e.metaKey&&e.deltaMode===0&&(e.deltaX||Math.abs(e.deltaY)!==100))slide(-e.deltaX,-e.deltaY);
    else scale(Math.exp(-e.deltaY*(e.ctrlKey?.008:e.deltaMode?.05:.0014)));
  };
}

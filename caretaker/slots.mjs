// Distances in metres. Both rows have a clear fork channel under each carton.
export const pitch=.806,rise=1.45,slotWidth=.79,beam=.095,channel=.135;
export const opening=rise-channel-beam,reach=1.48,side=.70;
// Rotate the dispatch cell and the height independently over a 36-layout cycle.
export const dispatchSlot=(epoch,bay)=>(epoch+Math.floor(epoch/6)+bay*5)%6;
export const slotName=k=>['L1','L2','L3','U1','U2','U3'][k];
export const bayKey=i=>'ABCD'[i];
export const level=k=>k>=3?rise:0;
export const across=k=>(k%3-1)*pitch;
export function slotAt(r,k){
  const u=across(k);
  return {x:r.x+Math.cos(r.yaw)*u,z:r.z-Math.sin(r.yaw)*u,yaw:r.yaw,deck:r.deck+level(k),slot:k};
}
export function stock(epoch,bay,k){
  const id=bay*6+k;
  return {id,bay,height:[.54,.65,.77,.91,1,1.07][(epoch+id*5+bay)%6],kind:'supply'};
}
export function loose(epoch,id){
  return {id:id+24,bay:(epoch+id)%4,height:side,kind:'return'};
}
export const codeName=o=>bayKey(o.bay)+String(o.id+1).padStart(2,'0');
export function tagCartons(epoch,list){
  const taken=new Set(list.filter(o=>o.parcel).map(o=>o.parcel.id));
  for(const item of list)if(!item.parcel){
    let id=0;while(taken.has(id+24))id++;
    item.parcel=loose(epoch,id);taken.add(id+24);
  }
  return list;
}
// A fixed front camera sees the height of the carton, the overhead beam,
// the two side guides and the fork position. Quantize at 5 mm.
export function sight(h,space,width,offset){
  const round=x=>Math.round(x*200)/200;
  return [(round(h)-.8)*4,(round(space)-.4)*4,(round(width)-.68)*12,round(offset)*15];
}
export const fitAction=(lift,shift=0)=>[(lift-.15)*8,shift*12,0];
export const measuredGap=(h,space,width,offset,lift,shift=0)=>[
  (space-lift)*100,((slotWidth-width)/2+offset+shift)*100,((slotWidth-width)/2-offset-shift)*100
];

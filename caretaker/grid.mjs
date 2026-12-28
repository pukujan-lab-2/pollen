// Units are adjacent floor tiles. Negative Z goes toward the warehouse.
export const rooms=['Lobby','Workshop','Supply room','Greenhouse','Charging dock','Warehouse'];
export const doors=[[0,0],[5,3],[-5,-3],[5,-3],[-6,5],[0,-10]];
export const parts=['Copper','Quartz','Cobalt','Amber'];
export const colors=['#ff9468','#e4d2ff','#61bbff','#ffca4f'];
export const capacity=10;
export const coord=([x,z])=>'('+x+', '+z+')';
export const equal=(a,b)=>a[0]===b[0]&&a[1]===b[1];
export const distance=(a,b)=>Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1]);
export const stepDuration=(a,b)=>Math.min(a[1],b[1])<-3?.1:.15;
export function blocks(...points){
  const cells=[points[0]];
  for(const goal of points.slice(1)){
    let [x,z]=cells.at(-1);
    if(x!==goal[0]&&z!==goal[1])throw Error('Diagonal move');
    while(x!==goal[0]||z!==goal[1]){
      x+=Math.sign(goal[0]-x);z+=Math.sign(goal[1]-z);cells.push([x,z]);
    }
  }
  return cells;
}
// Each room has one path to the lobby. Strip the shared tail when two
// stations use the same corridor, so Pip never doubles back for no reason.
const spokes=doors.map(([x,z],i)=>i===4?blocks([x,z],[-5,5],[-5,0],[0,0]):blocks([x,z],[x,0],[0,0]));
export function hallway(from,to){
  const a=spokes[from],b=spokes[to];
  let i=a.length-1,j=b.length-1;
  while(i>0&&j>0&&equal(a[i-1],b[j-1])){i--;j--}
  return a.slice(0,i+1).concat(b.slice(0,j).reverse());
}
export function pathTime(cells){
  return cells.slice(1).reduce((total,p,i)=>total+stepDuration(cells[i],p),0);
}
export const travel=doors.map((_,i)=>doors.map((_,j)=>pathTime(hallway(i,j))));
export const tools=['Water blaster','Catch net','Mini freezer','Shade canopy','Leaf blower','Grow lamp','Misting fan','Heat shield','Water pump','Root brace'];
// Six pairs and four triples. The permutation changes once per lab hour.
const mixes=['01','02','03','12','13','23','012','013','023','123'];
export function formula(tool,now){
  let index=tools.indexOf(tool);
  if(index<0)index=Array.from(tool).reduce((n,c)=>(n*31+c.codePointAt(0))%10,0);
  return [...mixes[(index+Math.floor(now/60))%10]].map(i=>parts[i]);
}

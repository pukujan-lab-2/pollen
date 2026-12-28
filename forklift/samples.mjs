import {advance,random} from '../caretaker/dynamics.mjs';
import {expose,markers,observe} from '../caretaker/optics.mjs';
const roll=random(1927);
const between=(a,b)=>a+(b-a)*roll();
const data=new Float32Array(24000*15);
for(let i=0;i<data.length;i+=15){
  const speed=between(36,72);
  const sim={start:[between(-10,10),speed*.45+between(-10,10),between(-14,14)],speed,load:between(.82,1.18)};
  const action=Array.from({length:3},()=>between(-1,1));
  const [prev,now]=observe(sim),end=advance(sim,action);
  data.set([...markers(prev),...markers(now),...action,...markers(expose(end)),...end],i);
}
process.stdout.write(Buffer.from(data.buffer));

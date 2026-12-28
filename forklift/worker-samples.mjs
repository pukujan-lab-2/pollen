import {random} from '../caretaker/dynamics.mjs';
import {inspector,helmet,features,leadInput,crossing} from '../caretaker/inspector.mjs';
const roll=random(8761355),data=new Float32Array(48000*18);
for(let i=0;i<48000;i++){
  const seed=40000+Math.floor(i/48),t=roll()*125,lead=.25+.25*Math.floor(roll()*6);
  const observe=at=>helmet(inspector(seed,at));
  const prev=observe(t-.2),cur=observe(t),next=observe(t+lead);
  data.set([...features(observe(t-.4),prev),...features(prev,cur),...leadInput(lead),
    ...features(observe(t+lead-.2),next),next.x,next.z-crossing,(next.x-observe(t+lead-.2).x)*5],i*18);
}
process.stdout.write(Buffer.from(data.buffer));

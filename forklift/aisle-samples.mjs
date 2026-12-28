import {random,scan,motorInput,coast} from '../caretaker/dynamics.mjs';
const roll=random(2651),rand=(a,b)=>a+(b-a)*roll();
const data=new Float32Array(32000*15);
for(let i=0;i<data.length;i+=15){
  const box={x:rand(-7.05,7.05),z:rand(-24.5,-13.9),yaw:rand(-1.4,1.4)};
  const command={brakeAt:rand(-6.8,6.8),speed:rand(.65,2.25),brake:rand(1.55,4.9)};
  const reading=scan(box),future={...box,x:box.x-coast(command,rand(.79,1.18))};
  // Identical readings while parked. The model predicts the scan after the turn.
  data.set([...reading,...reading,...motorInput(command),...scan(future),future.x,future.z+19.2,future.yaw],i);
}
process.stdout.write(Buffer.from(data.buffer));

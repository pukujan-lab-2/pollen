import {sight,fitAction,measuredGap} from '../caretaker/slots.mjs';
import {random} from '../caretaker/dynamics.mjs';
const roll=random(9876),data=new Float32Array(24000*18);
for(let i=0;i<24000;i++){
  const h=.46+.66*roll(),space=1.15+.19*roll()-h,w=.56+.205*roll(),x=(roll()-.5)*.16;
  const lift=.04+roll()*.25,shift=(roll()-.5)*.13;
  const obs=sight(h,space,w,x);
  data.set([...obs,...obs,...fitAction(lift,shift),...sight(h,space-lift,w,x+shift),
    ...measuredGap(h,space,w,x,lift,shift)],i*18);
}
process.stdout.write(Buffer.from(data.buffer));

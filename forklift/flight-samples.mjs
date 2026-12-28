import {random} from '../caretaker/dynamics.mjs';
import {orb,roll,radius} from '../caretaker/arena.mjs';
const rand=random(48239),count=76000,out=new Float32Array(count*15);
const vary=(a,b)=>a+rand()*(b-a);
for(let i=0;i<count;i++){
  const b=orb(0,0,vary(.05,6.7),0,rand()<.33?radius:vary(.32,3.88),0);
  if(b.y>radius)b.vy=vary(-4.8,2.9);
  const grip=vary(.65,1.23),n=1+Math.floor(rand()*30),t=n/10;
  function sample(){
    for(let j=0;j<12;j++)roll(b,1/120,grip);
    return [b.x,b.y];
  }
  const noise=()=>vary(-.007,.007);
  const read=()=>sample().map(c=>c+noise());
  const a=read(),p=read(),c=read();
  let prev=[b.x,b.y],f;
  for(let k=0;k<n;k++){f=sample();if(k<n-1)prev=f}
  const features=(x,y)=>[(y[0]-c[0])/10,y[1]/4,(y[0]-x[0])/.6,(y[1]-x[1])/.8];
  out.set([...features(a,p),...features(p,c),t/3,t*t/9,Math.sqrt(t),...features(prev,f)],15*i);
}
process.stdout.write(Buffer.from(out.buffer));

import {flight,gravity} from './physics.js';
import {T,V,pi,tau,rng,group,box,cyl,bar,ball,ring,mark,point,aura,batch,chrome,trim,white,dark} from './kit.js';
const mint='!#3effc1',hot='!#ffb95b',ink='#152039';
function pivot(p,r){
 const g=group(p);
 cyl(g,0,0,0,r,r*1.8,ink);
 for(let i of [-1,1]){
   cyl(g,0,i*r*.83,0,r*.94,r*.25,white);
   cyl(g,0,i*r*.99,0,r*.67,r*.12,trim);
   cyl(g,0,i*r*1.07,0,r*.38,r*.07,mint);
   ring(g,0,i*r*1.09,0,r*.55,.018,chrome);
 }
 batch(g);return g;
}
function link(root,length,w){
 const g=group(root);
 box(g,0,0,0,w*.94,length-.20,w*.76,white,.095);
 box(g,0,0,-w*.36,w*.69,length-.51,.078,'#25374e',.025);
 for(const sign of [-1,1]){
  box(g,sign*w*.46,0,0,.041,length-.65,.19,'#7a9bab',.02);
  box(g,sign*w*.505,length*.09,0,.023,.55,.048,mint);
 }
 for(let j of [-1,1])box(g,0,j*(length*.5-.28),0,w,.083,w*.77,'~#43556d',.029);
 bar(g,[0,.45,-.189],[0,-.45,-.189],.039,chrome);
 batch(g);return g;
}
export function planter(world){
 const root=group(world,5.96,0,4.91),base=group(root);
 const Y=1.151,S=.018,Z=.46;
 aura(base,0,.115,0,7.2,5.12,'#000000',.8);
 box(base,0,.22,0,5.29,.19,2.55,'#13283c',.08);
 box(base,0,.337,0,5.27,.058,2.53,mint,.021);
 box(base,0,.56,0,5.51,.433,2.83,'#40556d',.077);
 for(let i=-2;i<=2;i++){
  box(base,i*.92,.564,1.428,.846,.31,.077,'#c5dae5',.04);
  box(base,i*.92,.588,1.47,.32,.047,.017,'#314559');
 }
 box(base,0,.776,0,5.82,.126,3.06,'#d1e2e9',.04);
 box(base,0,.84,0,5.65,.036,2.93,'#213451');
 for(let i of [-1,1]){
  box(base,0,.867,Z+i*.35,5.53,.058,.098,chrome);
  box(base,0,.866,Z+i*.46,5.53,.03,.027,mint);
  for(let j=-1;j<=1;j++)cyl(base,i*2.333,.86,j*1.23,.074,.035,dark,8);
 }
 for(let i=0;i<=40;i++)box(base,(i-20)*.11,.87,1.213,.014,.01,i%5===0?.2:.10,'!#b5c5ce');
 for(let i=-1;i<=1;i++)box(base,0,.91+i*.01,-1.09,.91,.045,.91,chrome,.022);
 cyl(base,0,.991,-1.05,.504,.20,'#7790a4');
 cyl(base,0,1.098,-1.05,.456,.09,ink);ring(base,0,1.136,-1.05,.439,.025,mint);
 cyl(base,0,1.244,-1.05,.418,.236,white,32,.75);
 for(let side of [-1,1]){
  const stack=group(base,2.04*side,0,-.815);
  box(stack,0,1.025,0,.51,.36,.7,trim,.07);
  for(let j=-1;j<=1;j++){
   cyl(stack,0,1.297,j*.188,.066,.23,j===0?hot:mint);
   cyl(stack,0,1.422,j*.188,.078,.028,chrome);
  }
 }
 batch(base);
 const tray=group(root,0,0,Z),rand=rng(40);
 box(tray,0,.932,0,5.607,.135,.737,chrome,.05);
 box(tray,0,1.011,0,5.566,.091,.693,ink,.038);
 for(let k=-4;k<=4;k++){
  const a=group(tray,k*34*S,0,0);
  box(a,0,1.067,0,.583,.148,.607,k===0?mint:'#8199ac',.036);
  box(a,0,1.118,0,.504,.067,.515,'#3a2119',.02);
  for(let j=0;j<22;j++)ball(a,(rand()-.5)*.405,1.151,(rand()-.5)*.418,.028+rand()*.026,.013+rand()*.014,.036,j%3?'#785540':'#a1835b',6);
  box(a,0,1.011,.352,.56,.113,.019,k===0?mint:'#516076',.008);
  mark(a,String(5+k),0,.995,.38,.65,k===0?'#102532':'#e4f2fa');
 }
 batch(tray);
 const jointA=pivot(root,.32),jointB=pivot(root,.29),jointC=pivot(root,.21);
 const l1=1.93,l2=1.88,arm1=link(root,l1,.445),arm2=link(root,l2,.38);
 const gripper=group(root);
 cyl(gripper,0,.421,0,.176,.204,ink);
 cyl(gripper,0,.394,0,.188,.041,mint);
 box(gripper,0,.281,0,.50,.20,.32,white,.047);
 box(gripper,0,.275,.164,.284,.092,.018,ink);
 box(gripper,0,.275,.179,.108,.034,.022,mint);
 const jaws=[-1,1].map(s=>{
  const a=group(gripper);
  box(a,s*.119,.126,0,.073,.217,.15,'#5e839b',.014);
  box(a,s*.102,.022,0,.079,.114,.124,dark,.021);return a;
 });
 const seed=ball(root,0,0,0,.074,.089,.061,'!#ffb238',20);
 seed.rotation.z=-.42;
 const tip=ring(root,0,0,0,.138,.015,hot);tip.rotation.x=0;
 const glow=aura(root,0,1.169,Z,.51,.51,'#ffb343',.63);
 const shadow=aura(root,0,1.167,Z,.34,.33,'#000000',.85);
 const ghost=ring(root,0,0,0,.103,.013,hot);ghost.rotation.x=0;
 const arrows=group(root);
 for(let i=0;i<2;i++){
  bar(arrows,[i*.157,0,0],[i*.157-.104,.08,0],.019,mint);
  bar(arrows,[i*.157,0,0],[i*.157-.104,-.08,0],.019,mint);
 }
 const trail=Array.from({length:34},()=>ball(root,0,0,0,.019,.019,.019,hot,6));
 const goal=aura(tray,0,1.164,0,1.42,1.45,'#31f9bc',.35);
 const A=V(0,1.50,-1.05),up=V(0,1,0);
 const segment=(o,a,b)=>{
    o.position.copy(a).lerp(b,.5);
    o.quaternion.setFromUnitVectors(up,b.clone().sub(a).normalize());
 };
 function update(s,t=-1){
   const speed=s.v,fall=flight(s.h),release=s.ms/1000;
   const sec=Math.min(Math.max(0,t),fall+release);
   const time=Math.max(0,sec-release),initial=(s.x+s.shift)*S,dropX=initial+release*speed*S;
   const x=initial+speed*sec*S,y=Y+.082+s.h*S,curY=y-.5*gravity*S*time*time;
   const C=V(x,y+.559,Z),along=C.clone().sub(A),distance=along.length();
   along.normalize();
   const perpendicular=up.clone().addScaledVector(along,-along.dot(up)).normalize();
   const u=(distance*distance+l1*l1-l2*l2)/(2*distance);
   const B=A.clone().addScaledVector(along,u).addScaledVector(perpendicular,Math.sqrt(Math.max(0,l1*l1-u*u)));
   const axis=along.clone().cross(up).normalize();
   [jointA,jointB,jointC].forEach((j,i)=>{j.position.copy([A,B,C][i]);j.quaternion.setFromUnitVectors(up,axis)});
   segment(arm1,A,B);segment(arm2,B,C);
   gripper.position.set(x,y,Z);
   jaws.forEach((jaw,i)=>{jaw.position.x=(i?1:-1)*Math.min(.095,time*5.5)});
   tray.position.x=S*s.shift;seed.position.set(x,curY,Z);
   tip.visible=t<0;tip.position.set(x,y,Z+.1);
   shadow.position.x=x;glow.position.x=x;glow.visible=time>0;
   arrows.visible=t<0;arrows.scale.x=Math.sign(speed);
   arrows.position.set(x+.448*Math.sign(speed),y+.33,Z);
   ghost.visible=t<0&&release>.01;ghost.position.set(dropX,y,Z+.07);
   trail.forEach((o,i)=>{
     const q=(i+.4)/trail.length;
     if(t<0){
       o.visible=release>.01&&i%3===0&&q>.102&&q<.90;
       o.position.set(initial+(dropX-initial)*q,y,Z);
     }else{
       o.visible=q<time/fall;
       o.position.set(dropX+speed*S*fall*q,y-s.h*S*q*q,Z);
     }
   });
   goal.visible=true;
 }
 return {root,update,seed,tray};
}

export function rover(scene){
 const r=group(scene,0,0,6.07),body=group(r,0,.04,0);
 const paint='#eff8ff';
 aura(body,0,.016,0,2.19,2.33,'#000000',.87);
 ring(body,0,.054,0,.78,.025,mint);
 box(body,0,.30,0,.946,.38,1.03,ink,.17);
 box(body,0,.513,0,1.04,.31,1.09,paint,.12);
 box(body,0,.629,0,.86,.141,.89,'#334d63',.069);
 for(let sx of [-1,1])for(let sz of [-1,1]){
    const q=group(body,sx*.49,.276,sz*.346);q.rotation.z=pi/2;
    cyl(q,0,0,0,.257,.19,'#111c2b');
    cyl(q,0,-sx*.099,0,.167,.03,'#8daabd');
    cyl(q,0,-sx*.113,0,.115,.04,ink);
    ring(q,0,-sx*.134,0,.08,.019,mint);
 }
 cyl(body,0,.68,0,.246,.26,'#2a5165');
 box(body,0,.97,.039,.94,.548,.751,paint,.187);
 box(body,0,.961,.314,.824,.413,.253,'#081927',.125);
 for(const s of [-1,1]){box(body,s*.174,.97,.441,.077,.166,.032,mint,.016);box(body,s*.277,.523,.539,.20,.066,.036,mint,.016)}
 cyl(body,0,1.26,0,.216,.1,trim);ring(body,0,1.29,0,.217,.021,mint);
 bar(body,[.35,1.18,-.17],[.4,1.5,-.2],.022,dark);ball(body,.4,1.51,-.20,.061,.061,.061,mint);
 batch(body);r.rotation.y=.477;
 return r;
}

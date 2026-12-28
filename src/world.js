import {T,pi,tau,rng,V,group,put,box,bar,tube,cyl,ring,ball,point,mark,panel,canvasTexture,aura,batch,rooms,dark,trim,chrome,white,rim,slate} from './kit.js';
const rand=rng(713);
const mint='!#66ffe1',ice='!#b5f3ff',charcoal='#162337',slab='#354a67';
function floor(p){
 // Rounded corners, exposed laminate, inset floor plates and utility seams.
 box(p,0,-.81,0,21.34,.5,15.32,'#132136',.22);
 box(p,0,-.59,0,21.69,.15,15.65,'~#407d9c',.07);
 box(p,0,-.49,0,21.64,.09,15.59,'!#4796bc',.045);
 box(p,0,-.3,0,21.88,.41,15.8,'#243754',.14);
 box(p,0,-.136,0,21.94,.12,15.88,'~#a1bfd7',.05);
 box(p,0,-.066,0,21.86,.122,15.8,'#35465c',.049);
 for(let i=0;i<20;i++)for(let j=0;j<14;j++){
   const x=(i-9.5)*1.09,z=(j-6.5)*1.125;
   box(p,x,-.015,z,1.077,.03,1.11,['#4f6178','#50627b','#51637c','#52647b'][Math.floor(rand()*4)]);
 }
 for(let sign of [-1,1]){
  for(let j=-4;j<=4;j++){
    for(let k=-3;k<=3;k++){
      box(p,2.18*j+k*.083,-.29,sign*7.91,.043,.17,.024,'#101f30');
      box(p,sign*10.95,-.29,1.54*j+k*.083,.022,.17,.043,'#1a273d');
    }
    if(j!==0)box(p,2.18*j+.78,-.29,sign*7.913,.36,.033,.018,'!#93cee3');
  }
  for(let i=0;i<2;i++){
    const z=sign*1.61;
    box(p,sign*6,.008,(i?1:-1)*1.64,7.2,.015,.03,'#55647a');
    box(p,(i?1:-1)*1.89,.015,sign*4.89,.032,.012,4.6,'#566c88');
    box(p,sign*10.8,.09,(i?1:-1)*1.25,.12,.17,1.9,'#8babc7');
  }
  box(p,0,.035,7.82*sign,4.68,.07,.11,'!#bddff3');
  box(p,0,-.23,7.93*sign,2.35,.035,.02,'!#76d6fb');
  for(let j=0;j<4;j++){
    box(p,sign*1.26,.011,sign*(4+j*.8),.13,.012,.26,'#becddd');
    box(p,-sign*1.26,.011,sign*(4+j*.8),.13,.012,.26,'#becddd');
  }
 }
}
function room(p,r){
 const sx=Math.sign(r.x),sz=Math.sign(r.z),hue=r.color,hot='!'+hue;
 // The four rooms have open thresholds onto the cross-shaped corridor.
 const x=sx*6.62,z=sz*4.91;
 box(p,x,.025,z,8.10,.05,5.67,'#425674');
 box(p,x,.052,z,7.94,.033,5.54,'#798fab');
 const tile=sz<0?'#415371':'#526886';
 for(let i=-3;i<=3;i++)for(let j=-2;j<=2;j++)box(p,x+i*1.12,.07,z+j*1.08,1.104,.03,1.063,tile);
 // High backs with cove lights, anodised edge trim and acoustic baffles.
 const backZ=sz*7.65,outerX=sx*10.59,ht=sz<0?2.22:1.06;
 function wall(x,z,len,h,ry,glass=false){
   const g=group(p,x,0,z);g.rotation.y=ry;
   box(g,0,.13,0,len,.26,.22,'#354961');
   box(g,0,.26,0,len,.036,.24,hot);
   box(g,0,h/2+.125,0,len,h-.25,glass?.074:.196,glass?'%#9bdfff':'#22354e');
   box(g,0,h,0,len,.065,.22,glass?'~#a3cfe6':'#8aaac8');
   if(!glass&&h>1.4){
    box(g,0,h-.18,.106,len-.18,.044,.032,'!#a3d8f9');
    for(let j=0;j<Math.floor(len/.42);j++){
      const dx=j*.42-len/2+.24;
      box(g,dx,h/2+.07,.114,.045,h-.48,.036,'#465c74');
    }
   }
   if(glass){
    for(const k of [-.48,0,.48]){
     box(g,len*k,h/2,0,.056,h,.085,chrome);
    }
   }
 }
 wall(x,backZ,8.32,ht,sz===1?pi:0,sz===1);
 wall(outerX,z,5.7,sz<0?1.98:1.36,sx>0?-pi/2:pi/2,sx>0&&sz>0);
 wall(sx*2.59,sz*5.93,3.47,sz<0?1.49:1.04,sx>0?pi/2:-pi/2,true);
 wall(sx*8.21,sz*2.10,4.76,1.02,sz>0?0:pi,true);
 wall(sx*3.09,sz*2.10,1,.7,0);
 for(const dx of [3.64,5.78]){
   const q=group(p,dx*sx,0,sz*2.09);
   box(q,0,.52,0,.17,1.04,.25,slate,.024);
   box(q,0,1.045,0,.17,.05,.25,hot);
   box(q,0,.81,-sz*.13,.065,.22,.025,hot);
 }
 box(p,4.7*sx,.086,2.10*sz,1.94,.018,.067,hot);
 for(let i=-3;i<=3;i++)box(p,4.7*sx+i*.23,.013,1.87*sz,.033,.02,.2,'#c3d4e5');
 for(const side of [-1,1])box(p,x+side*3.91,.095,z,.035,.014,5.25,hot);
 box(p,x,.089,z+sz*2.59,7.8,.014,.04,hot);

 aura(p,x,.094,z,10.3,8.5,'#000000',.43);
 aura(p,x,.095,z,9.1,7.9,r.light,.44);
 aura(p,x+sx*2.47,.098,z+sz*.3,3.4,6.9,r.light,.25);
 aura(p,x-sx*1.65,.097,z-sz*1.75,4.3,2.3,r.light,.24);
 aura(p,x-sx*1.88,.033,z-sz*3.08,3.8,2.75,r.light,.27);
 point(p,x+sx*.94,3.91,z+.66,r.light,r===rooms.seed?9:26,8);
 point(p,x+2.9*sx,1.75,z+1.62*sz,r.light,3.3,4.2);
}
function island(p,c,w=3,d=1.5,h=.88){
 aura(p,0,.112,.05,w*1.65,d*1.85,'#000000',.81);
 box(p,0,.21,0,w-.3,.22,d-.23,'#24334e',.07);
 box(p,0,.32,0,w-.25,.05,d-.16,'!'+c);
 box(p,0,(h+.35)/2,0,w-.12,h-.35,d-.09,'#526982',.1);
 box(p,0,h-.035,0,w,.115,d,'#c2d8eb',.055);
 box(p,0,h+.018,0,w-.10,.045,d-.1,'#354860',.02);
 for(let k=-2;k<=2;k++)box(p,k*.1,h-.25,d/2-.035,.04,.18,.014,'#1b2e47');
}
function closet(p,x,z,c='#85b5da',n=3){
 const g=group(p,x,0,z);
 for(let i=0;i<n;i++){
   const f=group(g,(i-(n-1)/2)*.81,0,0);
   box(f,0,.67,0,.76,1.13,.73,'#34465e',.038);
   box(f,0,1.235,0,.79,.045,.74,'#adc6d8');
   for(let q=0;q<3;q++){
     box(f,0,.31+q*.32,.37,.69,.283,.036,'#7c95ae');
     box(f,0,.36+q*.32,.4,.26,.03,.025,chrome);
   }
   box(f,0,1.13,.38,.43,.033,.02,'!'+c);
 }
}
function leafShape(){
 const pts=[],idx=[];
 for(let j=0;j<=6;j++){
   const t=j/6,w=(Math.sin(t*pi)**.63)*.19;
   pts.push(-w,t,-w*.35,0,t,.02,w,t,-w*.35);
   if(j){
    const a=(j-1)*3;
    idx.push(a,a+1,a+3,a+1,a+4,a+3,a+1,a+2,a+5,a+1,a+5,a+4);
   }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pts,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
const leaf=leafShape();
function tuft(p,x,y,z,size,mix=['#218970','#37c882','#a4e566','#5fca84'],n=8){
 const g=group(p,x,y,z);
 for(let j=0;j<n;j++){
   const t=group(g);t.rotation.y=j*2.4+rand()*.5;
   const l=put(t,leaf,mix[Math.floor(rand()*mix.length)],0,0,0);l.material.side=T.DoubleSide;
   l.scale.setScalar(size*(.77+rand()*.52));l.rotation.x=.22+rand()*1.16;
 }
}
function garden(p){
 const g=group(p);
 aura(g,0,.022,0,5.95,5.95,'#000000',.61);
 cyl(g,0,.078,0,1.85,.15,'#3c526f',64);
 ring(g,0,.13,0,1.84,.038,'!#7decf9');
 cyl(g,0,.17,0,1.63,.10,'#536783',64);
 cyl(g,0,.37,0,1.1,.48,'#d0dfed',48,1.13);
 cyl(g,0,.61,0,1.19,.11,'#183f48',48);
 ring(g,0,.665,0,1.2,.04,ice);
 for(let j=0;j<3;j++){
   const section=group(g);section.rotation.y=j*2.094+.35;
   for(let k=0;k<11;k++){
     const m=group(section);m.rotation.y=(k-5)*.143;
     box(m,0,.34,1.56,.202,.13,.41,'#9bb4bf',.027);
     if(k%5===0)box(m,0,.225,1.56,.12,.22,.23,dark);
   }
 }
 for(let k=0;k<14;k++)tuft(g,.83*Math.cos(k*2.4),.67,.83*Math.sin(k*2.4),.36);
 const stem=[[0,.59,0],[-.17,1.33,.04],[.04,2.17,-.1],[.06,2.76,.06],[.01,3.19,0]];
 for(let j=0;j<4;j++)bar(g,stem[j],stem[j+1],.19-j*.031,'#528b92',10,.83);
 // Tall glasshouse palm with curved individual fronds.
 const colors=['#0f927b','#2ed4a1','#60efad','#3ed3be','#8eeac1','#16b386'];
 for(let j=0;j<19;j++){
   const ag=j*2.399, r=1.03+rand()*.96;
   const palm=group(g,0,2.49+j/24,0);palm.rotation.y=ag;
   const tilt=.16+j*.055;
   const at=t=>[t*r*(1.24-tilt*.37),Math.sin(t*2.84)*.64+t*(tilt-.35),Math.sin(t*2.39)*.16];
   tube(palm,[at(0),at(.36),at(.69),at(1)],.018,'#9ad9ac',8);
   for(let k=1;k<=10;k++){
    const t=k/10,v=at(t),l=(.27+.50*Math.sin(t*pi))*(1.02-t*.41);
    for(const q of [-1,1]){
      const b=put(palm,leaf,colors[(j*3+k%2+(q+1)/2)%6],...v);
      b.material.side=T.DoubleSide;b.scale.set(.67*l,l,.86*l);
      b.quaternion.setFromUnitVectors(V(0,1,0),V(.51+.42*t,-.33-.6*t+tilt*.53,q*(1-t*.56)).normalize());
    }
   }
 }
 aura(g,0,.015,0,6,6,'#42dfef',.32);
 point(g,0,2.6,0,'#72ffda',9.8,4.9);
}
function rack(p,x,z,c){
 const g=group(p,x,0,z);
 box(g,0,1.165,0,.87,2.16,1.02,'#26304a',.055);
 box(g,0,1.16,.511,.74,2.01,.04,'#121d31');
 for(let i=0;i<9;i++){
   const y=.338+i*.199;
   box(g,0,y,.55,.674,.162,.035,i%2?'#44516c':'#56627e');
   box(g,-.06,y,.575,.43,.075,.012,'#142438');
   box(g,.251,y,.577,.080,.035,.013,i%3?'!'+c:ice);
 }
 for(let k of [-1,1])box(g,k*.40,1.14,.53,.014,1.87,.03,'!'+c);
 for(let j=0;j<2;j++){
   cyl(g,0,2.249,(j-.5)*.481,.202,.023,'#111a32',18);
   ring(g,0,2.264,(j-.5)*.481,.15,.012,'!'+c);
 }
}
function trainer(p){
 const c=rooms.train.color;
 for(let k=0;k<5;k++)rack(p,-9.63+k*.93,-6.6,c);
 closet(p,-4.01,-6.87,c,2);
 const g=group(p,-6.41,0,-4.2);
 island(g,c,4.45,1.65,.83);
 for(const a of [-1,1]){
   box(g,a*2.14,1.48,-.7,.052,1.3,.065,chrome);
   box(g,a*2.14,2.13,-.69,.064,.09,.095,ice);
 }
 box(g,0,2.13,-.69,4.28,.038,.05,'!'+c);
 let h=group(p,-9.5,0,-3.98);h.rotation.y=pi/2;
 closet(h,0,0,c,3);
 for(let j=0;j<4;j++){
   cyl(h,j*.49-.75,1.63,0,.17,.74,'%#e78add');
   ring(h,j*.49-.75,1.99,0,.173,.018,'!'+c);
   cyl(h,j*.49-.75,1.60,0,.074,.6,'!#ff7bcf');
 }
}
function grow(p){
 const g=group(p,6.72,0,-4.85),c=rooms.grow.color;
 for(let j=-1;j<=1;j++){
   const q=group(g,j*2.23,0,0);
   island(q,c,1.51,3.83,.713);
   for(let k=0;k<6;k++)for(let i of [-1,1]){
     const x=i*.334,z=(k-2.5)*.55;
     cyl(q,x,.781,z,.236,.094,dark,9,1.08);
     tuft(q,x,.815,z,.35+rand()*.23+(.07*j),['#40aa67','#8ae369','#70bb46','#cdf468'],8);
   }
   for(let s of [-1,1])for(let t of [-1,1]){
     bar(q,[s*.71,.76,t*1.82],[s*.71,2.11,t*1.82],.031,chrome);
     bar(q,[s*.71,2.11,t*1.82],[0,2.36,t*1.82],.035,white);
     box(q,s*.7,2.11,0,.04,.05,3.66,chrome);
   }
   box(q,0,2.36,0,.39,.09,3.76,'#d0dedc',.043);
   box(q,0,2.303,0,.36,.04,3.7,'!#ffebac');
   for(const s of [-1,1]){
    const pane=box(q,s*.37,2.228,0,.75,.018,3.59,'%#c3ebea');
    pane.rotation.z=-s*.33;
   }
   aura(q,0,1.023,0,2.1,4.5,'#ffee7d',.18);
 }
}
function cameraBody(g,c){
 box(g,0,0,0,.61,.39,.45,white,.07);
 box(g,0,.012,.206,.48,.30,.08,dark,.05);
 const eye=cyl(g,0,0,.28,.128,.16,'#19202c');eye.rotation.x=pi/2;
 const lens=cyl(g,0,0,.37,.082,.023,'!'+c);lens.rotation.x=pi/2;
 box(g,.21,.155,.254,.07,.03,.03,'!#fc8f87');
}
function vision(p){
 const col=rooms.vision.color;
 const g=group(p,-6.76,0,4.84);
 island(g,col,3.54,2.37,.72);
 for(const s of [-1,1]){
  const x=2.55*s;
  for(let i=0;i<3;i++)bar(g,[x,1.45,0],[x+Math.cos(tau*i/3)*.44,.092,Math.sin(tau*i/3)*.44],.037,chrome);
  cyl(g,x,1.46,0,.146,.19,dark);
  const head=group(g,x,1.68,0);head.rotation.y=-s*pi/2;
  head.rotation.x=.24;cameraBody(head,col);
  box(g,s*1.59,1.46,-.88,.075,1.45,.075,chrome);
 }
 box(g,0,2.17,-.88,3.25,.08,.12,chrome);
 box(g,0,2.11,-.88,3.13,.049,.092,'!#7ad9ff');
 for(let i=-1;i<=1;i++){
   bar(g,[i*.75,2.10,-.88],[i*.47,1.08,-.19],.012,'!#39bfff');
 }
 const f=group(p,-9.70,0,5.1);f.rotation.y=pi/2;
 closet(f,0,0,col,4);
 for(let i=-1;i<=1;i++){
   const a=group(f,i*1.065,1.82,0);
   box(a,0,0,0,.99,.81,.102,dark,.04);
   box(a,0,0,.051,.89,.685,.025,'#185993');
   for(let k=0;k<9;k++)box(a,k*.083-.33,-.18+rand()*.2,.083,.042,.17+rand()*.22,.02,'!#72e4ff');
   box(a,0,.213,.073,.73,.033,.016,ice);
 }
}
export function createFloor(scene){
 const g=group(scene);floor(g);Object.values(rooms).forEach(r=>room(g,r));
 garden(g);trainer(g);grow(g);vision(g);
 // Cupboards and two loaded seed magazines at the back of the seed bench.
 const q=group(g,9.92,0,4.84);q.rotation.y=-pi/2;closet(q,0,0,'#76ffda',4);
 for(const j of [-1,0,1]){
  const x=j*.87;
  cyl(q,x,1.29,0,.317,.08,chrome);
  cyl(q,x,1.71,0,.284,.82,'%#b7ffdc');
  cyl(q,x,2.13,0,.31,.085,white);
  ring(q,x,2.066,0,.29,.02,mint);
  for(let k=0;k<29;k++)ball(q,x+.18*Math.sin(k*5),1.345+rand()*.45,.18*Math.cos(k*3),.07,.077,.068,'#f8b858',6);
 }
 for(let i=0;i<3;i++){
  const q=group(g,(-1+i)*.75,0,-7.14);
  box(q,0,.24,0,.64,.38,.68,'#c8e7ed',.065);tuft(q,0,.43,0,.54);
 }
 batch(g);
 return g;
}

// The caretaker arranges its own equipment inside the same Pollen shell.
export {floor,room,garden,grow,trainer,island,closet,tuft};

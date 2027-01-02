import {group,box,cyl,ball,ring,aura,batch} from '../src/kit.js';

export const hatColors=['#ffe139','#63f8ce','#9fd6ff','#ffa7e0','#ffd763'];
export function patrol(scene,objects,index=0,live=false){
  const worker=group(scene),body=group(worker),suit='#254368',vest=live?['#ffa532','#ed8038','#cace39','#ff6d36','#f5a226'][index]:'#ff9939',stripe='!#fff8be',hat=hatColors[index],boot='#0c243a';
  if(objects)objects.push({node:worker,kind:'worker',name:'Inspector',index,y:1.08,size:[.78,1.94,.67]});
  const stripes=group(scene);
  if(!live&&!index)for(const x of [-6.85,6.85]){
    for(const z of [-23.25,-15.9]){
      box(stripes,x,.126,z,.74,.022,.07,'#c295bd');
      box(stripes,x+Math.sign(x)*.34,.126,z+(z<-20?.34:-.34),.07,.022,.74,'#c295bd');
    }
  }
  batch(stripes);
  aura(worker,0,.151,0,1.4,1.2,'#050918',.75);
  if(!live)ring(worker,0,.153,0,.5,.036,'!#ff7ab8');
  box(body,0,1.22,0,.53,.62,.37,vest,.075);
  for(const s of [-1,1])box(body,.155*s,1.3,0,.065,.45,.38,stripe);
  box(body,0,1.08,0,.55,.07,.39,stripe,.02);
  box(body,0,1,0,.52,.085,.36,suit,.02);
  ball(body,0,1.68,0,.24,.255,.229,'#a95d3e');
  box(body,0,1.692,.177,.445,.141,.146,boot,.048);
  box(body,0,1.703,.253,.309,.045,.014,'!#76ffff');
  ball(body,0,1.832,0,.268,.194,.256,hat);
  cyl(body,0,1.824,.038,.308,.055,hat,16);
  box(body,0,1.961,-.009,.09,.14,.3,hat,.029);
  batch(body);
  const limbs=[-1,1].map(side=>{
    const leg=group(worker,side*.137,.986,0),arm=group(worker,side*.325,1.426,0);
    const shin=live?group(leg,0,-.371,0):leg;
    const knee=live?.371:0;
    if(live){
      box(leg,0,-.17,0,.206,.435,.226,suit,.049);
      box(shin,0,-.155,0,.196,.407,.215,suit,.042);
    }else box(leg,0,-.35,0,.205,.725,.22,suit,.043);
    box(shin,0,knee-.56,0,.209,.06,.224,stripe);
    box(shin,0,knee-.744,.052,.229,.153,.358,boot,.041);
    box(arm,0,-.203,0,.167,.532,.219,suit,.06);
    box(arm,0,-.148,0,.179,.095,.224,stripe);
    ball(arm,0,-.459,.055,.108,.115,.116,hat);
    batch(leg);batch(arm);
    const tablet=side>0&&(!live||!index)?group(arm):null;
    if(tablet){
      box(tablet,.034,-.46,.215,.31,.08,.404,boot,.025);
      box(tablet,.034,-.41,.215,.238,.02,.305,'!#66cfff');
    }
    return {arm,leg,shin,side,tablet};
  });
  const prediction=group(scene);
  const marker=ring(prediction,0,.163,0,.36,.042,'!#ff9fcf');
  const dots=Array.from({length:3},()=>cyl(prediction,0,.154,0,.073,.038,'!#ff9fcf',8));
  return walk=>{
    worker.visible=!!walk;stripes.visible=!index&&!!walk;
    prediction.visible=!!walk?.lead;
    if(!walk)return;
    const {worker:w,forecast,lead}=walk;
    worker.position.set(w.x,0,w.z);worker.rotation.y=w.kick>0?w.kickYaw:w.yaw;
    const angle=w.travel*4.65,amount=Math.min(1,w.speed);
    const bend=w.bend||0,carry=w.carry||0;
    body.position.y=.035*Math.abs(Math.sin(angle))*amount-.43*bend;
    body.position.z=-.39*bend;
    const windup=w.intercept&&w.speed<.2,follow=w.kick>0?Math.sin(w.kick/.39*Math.PI):0;
    body.rotation.z=follow*.19;
    body.rotation.x=bend*.63+(windup?.11:-follow*.13);
    if(live){
      body.rotation.x+=.105*Math.max(0,Math.min(1,w.speed-1));
      body.position.y=w.rise-.04*bend-.045*amount;
    }
    for(const {arm,leg,shin,side,tablet} of limbs){
      if(tablet)tablet.visible=!(bend||carry||follow||windup);
      arm.position.y=1.426-.64*bend;
      arm.position.z=.34*bend;
      const swing=side*.46*Math.sin(angle)*amount;
      leg.rotation.x=side===1&&windup?.48:side===1&&follow?-1.27*follow:swing;
      if(live){
        arm.position.y=1.426+w.rise-.24*bend;
        const flex=(.1+.8*Math.max(0,-side*Math.cos(angle)))*amount+.93*bend;
        shin.rotation.x=flex;
        leg.rotation.x-=flex*.55;
        leg.position.y=.932-.1*bend;
      }
      arm.rotation.z=side*(follow*.48+(windup?.25:0));
      arm.rotation.x=carry||bend?-.4-.75*carry:-swing*.7-(side>0?.58:.07)+side*follow*.49;
    }
    if(lead){
      marker.position.set(lead.x,.163,lead.z);
      dots.forEach((dot,i)=>dot.position.set(forecast[i].x,.157,forecast[i].z));
    }
  };
}

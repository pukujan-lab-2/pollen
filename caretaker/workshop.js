import {createElement,SprayCan,Grid3X3,Snowflake,Umbrella,Wind,LampDesk,Fan,Shield,Droplets,Sprout} from 'lucide';
import {T,V,pi,group,box,cyl,ring,panel,canvasTexture,chrome,white,dark,batch} from '../src/kit.js';
import {colors,parts,tools} from './grid.mjs';
import {draw} from './art.js';

const clamp=t=>Math.max(0,Math.min(1,t));
const ease=t=>t*t*(3-2*t);
const mint='!#6dffdc';
function stockIcon(icon){
  const el=createElement(icon,{xmlns:'http://www.w3.org/2000/svg',width:160,height:160,stroke:'#f4fffc','stroke-width':2});
  const img=new Image();
  img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(el.outerHTML);
  return img;
}
function bin(scene){
  const body=group(scene,3.16,0,4.56);
  box(body,0,.51,0,1.04,.99,1,dark,.105);
  box(body,0,.54,0,1.06,.69,1.03,'#118765',.071);
  box(body,0,1,0,1.16,.12,1.1,mint,.046);
  box(body,0,1.064,0,.96,.02,.9,'#091526');
  const lid=group(body,0,1.09,-.52);
  box(lid,0,.03,.52,1.15,.12,1.09,'#26e89b',.055);
  box(lid,0,.11,.94,.46,.07,.1,dark,.03);
  // Three arrows on the hinged lid, visible from the overhead lab camera.
  const recycling=canvasTexture(192,192,c=>{
    c.fillStyle='#073c38';c.translate(96,96);
    for(let i=0;i<3;i++){
      c.beginPath();c.moveTo(-15,-78);c.lineTo(12,-78);c.lineTo(38,-33);
      c.lineTo(51,-40);c.lineTo(43,-1);c.lineTo(6,-14);c.lineTo(19,-22);
      c.lineTo(0,-55);c.lineTo(-12,-34);c.lineTo(-33,-46);c.fill();
      c.rotate(2*pi/3);
    }
  });
  panel(lid,0,.1,.485,.83,.83,recycling).rotation.x=-pi/2;
  const label=canvasTexture(256,112,()=>{});
  panel(body,0,.57,.529,.91,.4,label);
  let prior=-1;
  return (counts,progress)=>{
    const count=Object.values(counts??{}).reduce((n,v)=>n+v,0);
    lid.rotation.x=-1.43*ease(clamp(Math.min(progress*5,(1-progress)*5)));
    if(prior===count)return;
    const c=label.image.getContext('2d');
    c.fillStyle='#093e38';c.fillRect(0,0,256,112);
    c.fillStyle='#caffed';c.textAlign='center';c.font='bold 37px Arial';
    c.fillText('Recycle bin',128,45,238);
    c.font='bold 49px Arial';c.fillText(String(count),128,98,238);label.needsUpdate=true;prior=count;
  };
}
export function workshop(scene,bot,pads){
  const updateBin=bin(scene);
  const icons=[SprayCan,Grid3X3,Snowflake,Umbrella,Wind,LampDesk,Fan,Shield,Droplets,Sprout].map(stockIcon);
  const tex=canvasTexture(256,256,()=>{});
  const sprite=new T.Sprite(new T.SpriteMaterial({map:tex,transparent:true,depthWrite:false}));
  sprite.center.set(.5,0);sprite.renderOrder=5;scene.add(sprite);
  const bed=V(6.46,1.24,5.46);
  const scanner=group(scene,...bed.toArray());
  const base=ring(scanner,0,0,0,.84,.034,mint);
  const head=group(scanner);
  ring(head,0,0,0,.85,.027,mint);
  box(head,0,0,.87,1.24,.037,.043,'!#ffffff');
  for(const i of [-1,1]){
    box(head,i*.89,0,0,.12,.14,.29,chrome,.038);
    cyl(scanner,i*.89,.87,0,.032,1.75,white,10);
  }
  batch(head);
  const pulse=ring(scene,0,0,0,1,.043,mint);pulse.material=pulse.material.clone();
  const sparks=Array.from({length:12},(_,i)=>box(scene,0,0,0,.058,.11,.058,i%2?mint:'!#ffd888'));
  const swatches=colors.map(color=>{
    const m=new T.MeshStandardMaterial({color,roughness:.55});return m;
  });
  const cargo=parts.map((_,i)=>{
    const part=box(bot,(i%2-.5)*.31,1.12+Math.floor(i/2)*.25,-.68,.28,.22,.24,white,.038);
    part.castShadow=false;return part;
  });
  const target=V();
  let lastIcon='';
  return (s,now)=>{
    const {hand,print,run}=s,tool=print?.tool??hand?.tool;
    const packed=hand?.parts??(hand?.part&&!hand.box?[hand.part]:[]);
    cargo.forEach((p,i)=>{
      p.visible=i<packed.length;
      if(p.visible)p.material=swatches[parts.indexOf(packed[i])];
    });
    const drop=hand?.dropAt==null?0:clamp((now-hand.dropAt)/1.05);
    updateBin(s.bin,drop);
    const progress=print?clamp((now-print.started)/print.duration):0;
    const combine=ease(clamp(progress/.34));
    pads.forEach((p,i)=>{
      p.visible=i<s.bench.length&&combine<1;
      if(!p.visible)return;
      p.children[0].material=swatches[parts.indexOf(s.bench[i])];
      p.position.set(bed.x+(i-1.5)*1.21*(1-combine),1.467+.61*Math.sin(combine*pi),bed.z);
      p.scale.setScalar(1-combine*.88);p.rotation.y=combine*pi;
    });
    const reveal=ease(clamp((progress-.27)/.62));
    scanner.visible=!!print&&progress<1;
    head.position.y=.06+1.62*reveal;
    base.scale.setScalar(1+.08*Math.sin(now*14));
    const failure=hand?.failedAt==null?1:clamp((now-hand.failedAt)/1.6);
    const success=run?.healed==null?1:clamp(run.healed/1.6);
    const pulseTime=Math.min(failure,success);
    pulse.visible=pulseTime<1;
    if(pulse.visible){
      pulse.material.color.set(failure<1?'#ff634c':'#6fffd6');
      pulse.position.copy(bot.position);pulse.position.y+=.09;
      pulse.scale.setScalar(.7+1.05*((pulseTime*2)%1));
    }
    sparks.forEach((spark,i)=>{
      spark.visible=success<1||(scanner.visible&&progress>.23);
      if(!spark.visible)return;
      const phase=(now*1.45+i/12)%1,angle=i*2.4;
      spark.position.copy(success<1?bot.position:bed);
      spark.position.x+=Math.cos(angle)*.81;spark.position.z+=Math.sin(angle)*.81;
      spark.position.y+=(success<1?1:head.position.y)+phase*.7;
      const size=Math.sin(phase*pi);spark.rotation.z=angle+now*2;spark.scale.set(.058*size,.11*size,.058*size);
    });
    sprite.visible=!!tool&&(!print||reveal>.002);
    if(!sprite.visible)return;
    const key=run.id+'/'+tool+'/'+(failure<1||hand?.failedAt!=null?'failed':'ready');
    if(key!==lastIcon){
      const c=tex.image.getContext('2d');c.clearRect(0,0,256,256);
      c.fillStyle='#09223bef';c.strokeStyle=hand?.failedAt!=null?'#ff8069':'#74ffda';c.lineWidth=10;
      c.beginPath();c.arc(128,128,118,0,2*pi);c.fill();c.stroke();
      // The winning device is the same generated sprite used in the greenhouse.
      // Other choices have stable symbols from the built-in tool catalogue.
      if(tool===run.remedy)draw(c,run.scene.device,128,128,182,0);
      else {
        const icon=icons[tools.indexOf(tool)];
        if(!icon?.naturalWidth)return;
        c.drawImage(icon,48,48,160,160);
      }
      if(hand?.failedAt!=null){
        c.fillStyle='#d1433f';c.beginPath();c.arc(204,196,47,0,2*pi);c.fill();
        c.strokeStyle='white';c.lineCap='round';c.lineWidth=12;c.beginPath();
        c.moveTo(185,177);c.lineTo(223,215);c.moveTo(223,177);c.lineTo(185,215);c.stroke();
      }
      tex.needsUpdate=true;lastIcon=key;
    }
    const lift=print?0:hand?.pickedAt==null?1:ease(clamp((now-hand.pickedAt)/.48));
    const into=ease(clamp((drop-.12)/.73));
    const size=(1.65-.74*lift)*(1-.98*into),shown=print?reveal:1;
    tex.repeat.y=shown;sprite.scale.set(size,size*shown,1);
    bot.localToWorld(target.set(0,1.17,-.53));
    sprite.position.copy(bed).lerp(target,lift);
    sprite.position.y+=.055+Math.sin(lift*pi)*1.03+.035*Math.sin(now*5);
    sprite.position.lerp(target.set(3.16,.91,4.56),into);
    sprite.position.y+=Math.sin(into*pi)*1.35;
    sprite.position.x+=Math.sin(failure*12*pi)*.15*(1-failure);
    sprite.material.rotation=Math.sin(failure*10*pi)*.25*(1-failure)+into*pi*1.5;
    sprite.material.depthTest=!hand||into>.88;
  };
}

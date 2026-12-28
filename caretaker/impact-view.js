import {T,canvasTexture} from '../src/kit.js';
import {keyOf,lastClip} from './acoustics.mjs';
import {codeName} from './slots.mjs';

const colors={fragile:'#ffbf66',damage:'#ff7979'};
const readings={fragile:'Possibly fragile',damage:'Possible damage',unknown:'Source unclear',faint:'Too faint',thud:'Dull thud'};
export const hats=['Yellow','Mint','Blue','Pink','Gold'];
const materials={};
function badge(kind){
  const map=canvasTexture(96,96,q=>{
    q.fillStyle='#091a30';q.strokeStyle=colors[kind];q.lineWidth=5;
    q.beginPath();q.arc(48,48,43,0,2*Math.PI);q.fill();q.stroke();
    q.lineJoin=q.lineCap='round';q.lineWidth=6;
    q.beginPath();
    if(kind==='damage'){
      q.moveTo(21,21);q.lineTo(21,74);q.lineTo(74,74);q.lineTo(74,21);q.closePath();
      q.moveTo(51,23);q.lineTo(39,43);q.lineTo(56,43);q.lineTo(43,66);
    }else{
      q.moveTo(25,22);q.lineTo(71,22);q.lineTo(68,38);q.bezierCurveTo(65,59,31,59,28,38);q.closePath();
      q.moveTo(48,54);q.lineTo(48,74);q.moveTo(34,74);q.lineTo(62,74);
    }
    q.stroke();
  });
  return new T.SpriteMaterial({map,transparent:true,depthWrite:false,depthTest:false});
}

// Keep the icon legible on a phone and out of the driver's sight line.
const viewport=new T.Vector4(),eye=new T.Vector3();
function sizeIcon(renderer,scene,camera){
  const height=renderer.getCurrentViewport(viewport).w/renderer.getPixelRatio();
  const depth=camera.isOrthographicCamera?1:-eye.setFromMatrixPosition(this.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
  const unit=2*depth/(height*camera.projectionMatrix.elements[5]);
  this.scale.setScalar(T.MathUtils.clamp(.79,21*unit,32*unit));
  this.updateMatrixWorld();
}

// Share two small textures across every view, including the four-pane replay.
export function damageMarkers(scene,objects){
  const tags=objects.filter(o=>['box','slot','load'].includes(o.kind)),pool=[];
  return (pose,boxes)=>{
    const warnings=pose?.play?.warnings;
    let count=0;
    for(const {node,kind,index} of tags){
      const source=kind==='box'?boxes?.[index]:node.userData.parcel;
      // Shared stock is replenished after the run. Its replacement is new.
      const warning=warnings&&source&&node.visible&&(kind!=='slot'||pose.shelves)&&warnings[keyOf(source,index)];
      node.userData.warning=warning;
      if(!warning)continue;
      const material=materials[warning.verdict]??=badge(warning.verdict);
      if(!pool[count]){
        const icon=new T.Sprite(material);icon.renderOrder=16;
        icon.center.set(.5,-.08);icon.onBeforeRender=sizeIcon;
        scene.add(icon);pool.push(icon);
      }
      const icon=pool[count++];
      icon.visible=true;icon.material=material;icon.position.copy(node.position);
      const height=source.height??.7;
      icon.position.y+=(kind==='load'&&!source.orange&&source.kind!=='return'?height:height/2)+.19;
    }
    for(;count<pool.length;count++)pool[count].visible=false;
  };
}
export function condition(warning){
  if(!warning)return '';
  return ' · '+readings[warning.verdict]+(warning.kicker!=null?' · Kick by #'+(warning.kicker+1):'');
}
let last=null;
export function impactReport(frame,write){
  const {pose,signal}=frame,play=pose.play;
  const hit=play.lastImpact;
  const floor=hit?.kind==='floor';
  const scan=floor&&hit.key?signal.map.boxes.find(b=>keyOf(b)===hit.key)?.scan:null;
  const source=scan?codeName(scan):floor?'Floor box':hit?.kind==='load'?'On the forks':'Dropped load';
  write('impactSource',hit?source+(hit.range!=null?' · '+hit.range.toFixed(1)+' m':''):'No impact');
  if(hit===last)return;
  last=hit;
  const canvas=document.getElementById('impactWave');
  const sample=lastClip(play)?.heard;
  document.getElementById('impactTrace').hidden=!sample;
  document.getElementById('impactStatus').className=hit?.verdict??'';
  write('impactStatus',hit?readings[hit.verdict]:'Waiting for a hit');
  write('impactKick',hit?.kicker!=null?hats[hit.kicker]+' hat · #'+(hit.kicker+1):'No recent kick');
  write('impactEnergy',hit?[hit.ring,hit.tail].map(v=>Math.round(20*Math.log10(v||1e-6))).join(' / ')+' dBFS':'Waiting');
  if(!sample)return;
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle='#163550';ctx.fillRect(0,0,w,h);
  ctx.fillStyle='#1c4352';ctx.fillRect(w/3,0,w/2,h);
  ctx.fillStyle=colors[hit.verdict]??'#75ead7';
  for(let x=0;x<w;x+=2){
    let peak=0;
    for(let i=Math.floor(x*sample.length/w);i<(x+2)*sample.length/w;i++)peak=Math.max(peak,Math.abs(sample[i]));
    const size=Math.max(1,Math.min(h/2,peak*h*1.22));
    ctx.fillRect(x,h/2-size,2,size*2);
  }
}

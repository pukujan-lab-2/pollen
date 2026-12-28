// All individual shapes and motion parameters are authored by the artist model.
// Only numeric paths and flat colors make it through sceneSpec.
// Some generated stickers put a large opaque base last, hiding the face
// or windows. Keep the original indices for motion and draw that base first
// only when it completely covers several smaller ellipses.
const orders=new WeakMap();
function paintOrder(sprite){
  if(orders.has(sprite))return orders.get(sprite);
  const list=sprite.layers.map((_,i)=>i);
  const base=sprite.layers.at(-1);
  if(base.length===5){
    const [,x,y,rx,ry]=base;
    const buried=sprite.layers.slice(0,-1).filter(a=>a.length===5&&
      Math.hypot((a[1]-x)/rx,(a[2]-y)/ry)+Math.max(a[3]/rx,a[4]/ry)<=1);
    if(buried.length>=3)list.unshift(list.pop());
  }
  orders.set(sprite,list);return list;
}
export function draw(ctx,sprite,x,y,size,phase,angle=0){
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(size/100,size/100);ctx.translate(-50,-50);
  const [index,dx,dy,degrees]=sprite.motion;
  ctx.lineJoin='round';
  paintOrder(sprite).forEach(i=>{
    const [fill,...v]=sprite.layers[i];
    ctx.save();
    if(i===index){
      const f=Math.sin(phase);
      const [cx,cy]=v.length===1?v[0][0].slice(1):v;
      ctx.translate(cx+dx*f,cy+dy*f);ctx.rotate(degrees*f*Math.PI/180);ctx.translate(-cx,-cy);
    }
    ctx.beginPath();
    if(v.length===1){
      for(const [op,...p] of v[0])ctx[({M:'moveTo',L:'lineTo',Q:'quadraticCurveTo',C:'bezierCurveTo'})[op]](...p);
      ctx.closePath();
    }else if(v.length===4)ctx.ellipse(...v,0,0,Math.PI*2);
    else{ctx.moveTo(v[0],v[1]);for(let j=2;j<v.length;j+=2)ctx.lineTo(v[j],v[j+1]);ctx.closePath()}
    ctx.fillStyle=fill;ctx.fill();
    // A model may specify thin stems and whiskers as an open, zero-area curve.
    if(v.length===1){ctx.strokeStyle=fill;ctx.lineWidth=2.9;ctx.stroke()}
    ctx.restore();
  });
  ctx.restore();
}
export function animate(canvas,scene,time,healed,health,onlySprite=false){
  const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  c.setTransform(w/340,0,0,h/136,0,0);c.clearRect(0,0,340,136);
  const circle=(x,y,r,color)=>{c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill()};
  if(!onlySprite){
    const gradient=c.createLinearGradient(0,0,40,140);
    gradient.addColorStop(0,'#123650');gradient.addColorStop(.55,'#19666f');gradient.addColorStop(1,'#12454d');
    c.fillStyle=gradient;c.fillRect(0,0,340,136);
    for(let i=0;i<8;i++){
      c.fillStyle='#b7fcff09';c.beginPath();c.moveTo(i*59,0);c.lineTo(i*59+28,0);c.lineTo(i*59-45,134);c.lineTo(i*59-91,134);c.fill();
      c.fillStyle='#02293845';c.fillRect(i*75,0,3,133);
    }
    for(let i=0;i<39;i++)circle((i*73+Math.sin(i*139+time)*4)%340,132-((time*8+i*121)%130),.7+i%4*.4,'#abfff586');
    c.fillStyle='#1f3544';c.fillRect(0,119,340,17);c.fillStyle='#96e1c3';c.fillRect(0,118,340,3);
    if(scene?.plant)for(let j=0;j<6;j++){
      if(scene.flow&&(j===2||j===3))continue;
      const size=(j%3*6+55)*(.65+health*.0035);
      c.save();c.globalAlpha=.55+health*.0045;
      draw(c,scene.plant,27+57*j,120-size/2,size,time*3+j,Math.sin(time+j)*(.03+(100-health)*.001));c.restore();
    }
  }
  if(!scene)return;
  if(scene.flow)return liquid(c,scene,time,healed,onlySprite);
  const {hazard,device}=scene;
  const [ax,ay,rot,seconds]=hazard.drift,[ex,ey,spin]=hazard.exit;
  const phase=time*2*Math.PI/seconds;
  const p=healed==null?0:Math.max(0,Math.min(1,(healed-.55)/1.7));
  const x=166+ax*1.6*Math.sin(phase)+ex*p*2.7,y=60+ay*Math.cos(phase*2)+ey*p;
  if(p<1){
    c.shadowBlur=10;c.shadowColor='#06152e5e';c.shadowOffsetY=3;
    draw(c,hazard,x,y,onlySprite?117:108,phase*2,(rot*Math.cos(phase)+spin*p)*Math.PI/180);
    c.shadowBlur=0;c.shadowOffsetY=0;
  }
  if(healed!=null&&healed<2.6){
    draw(c,device,281,63,71,phase*3,-.14);
    for(let i=0;i<23;i++){
      const d=(time*2+i*.053)%1;
      circle(264-d*115,60+Math.sin(time*6+i*.3)*d*14,(1-d)*3+1,device.beam);
    }
  }
}

// The artist supplies the outlet in its drawing, water palette, rate, spread and
// pool dimensions. Falling droplets and ripples share the simulation clock.
function liquid(c,scene,t,healed,onlySprite){
  const {flow:f,hazard,device}=scene;
  const scale=1.53,dx=170+(f.outlet[0]-50)*scale,dy=42;
  const phase=t/f.fallSeconds,settled=healed!=null&&healed>=1.05;
  const decay=healed==null?0:Math.max(0,Math.min(1,(healed-1.05)/1.45));
  const bottom=onlySprite?112:120;
  c.save();
  const ellipse=(x,y,rx,ry,fill)=>{c.fillStyle=fill;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill()};
  if(decay<1){
    const width=f.poolWidth*(1-decay)*(.95+Math.sin(phase*2)*.035);
    c.globalAlpha=.86;
    ellipse(dx,bottom,width*.5,9*(1-decay),f.tint);
    ellipse(dx-width*.21,bottom+3,width*.15,1.4,f.highlight);
    ellipse(dx+width*.16,bottom-3,width*.12,.95,f.highlight);
    for(let i=0;i<3;i++){
      const p=(phase*.8+i/3)%1;
      c.strokeStyle=f.highlight;c.lineWidth=1.5;c.globalAlpha=(1-p)*(1-decay);
      c.beginPath();c.ellipse(dx,bottom,6+p*width*.33,1.6+p*5,0,0,Math.PI*2);c.stroke();
    }
    c.globalAlpha=1;
  }
  if(!settled||healed<1.05+f.fallSeconds){
    for(let i=0;i<f.drops;i++){
      const a=phase+i/f.drops,p=a-Math.floor(a);
      if(settled&&p*f.fallSeconds<healed-1.05)continue;
      const x=dx+Math.sin(19*i+Math.floor(a)*7)*p*f.spread;
      const y=dy+Math.pow(p,1.73)*(bottom-dy);
      ellipse(x,y,2.8,3.5+4*p,f.tint);ellipse(x-.8,y-1,.84,1.6+1.8*p,f.highlight);
    }
    if(!settled)for(let i=0;i<7;i++){
      const p=(phase*1.9+i*.43)%1;
      ellipse(dx+(i%2?-1:1)*(4+p*(11+i*3)),bottom-4*p*(1-p)*(9+i*1.6),1.6,2.2,f.highlight);
    }
  }
  c.shadowColor='#082438aa';c.shadowBlur=7;c.shadowOffsetY=3;
  const still={...hazard,motion:[-1,0,0,0]};
  draw(c,still,170,dy-(f.outlet[1]-50)*scale,100*scale,phase);
  c.shadowBlur=0;c.shadowOffsetY=0;
  if(healed!=null&&healed<2.6){
    const approach=Math.min(1,healed*2.4,(2.6-healed)*2.5);
    draw(c,device,dx+27+75*(1-approach),dy+12,94,healed*6,.45+Math.sin(healed*7)*.46);
    if(settled){ellipse(dx,dy,6,3.5,'#66ffcc')}
  }
  c.restore();
}

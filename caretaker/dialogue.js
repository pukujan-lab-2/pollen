// Small original visor portraits. Expression is selected by game events only.
const faces={
  calm:['#39edbe','M16 22v4m12-4v4','M20 27q2 2 4 0'],
  thinking:['#72d9ff','M17 21v4m11-4v4','M21 28h3'],
  oops:['#ffd178','M14 23q2-4 4 0m8 0q2-4 4 0','M19 27q5 4 7-1'],
  frustrated:['#ff977b','M13 21l6 3-5 1m17-4-6 3 5 1','M19 29q3-3 6 0'],
  cheer:['#4ff7aa','M13 24q3-7 6 0m6 0q3-7 6 0','M19 26q3 7 6 0z']
};
export function portrait(face){
  const [color,eyes,mouth]=faces[face]??faces.calm;
  const accent={
    cheer:'<path d="M37 1l1.7 4.3L43 7l-4.3 1.7L37 13l-1.7-4.3L31 7l4.3-1.7ZM7 4l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" fill="#ffb633"/>',
    oops:'<path d="M36 7q-8 11 0 11t0-11" fill="#62d6ff" stroke="#167bb5" stroke-width="1.3"/>',
    frustrated:'<path d="M30 3q4 0 4 4m7-4q-4 0-4 4m-7 5q4 0 4-3m7 3q-4 0-4-3" fill="none" stroke="#ff683e" stroke-width="2.5" stroke-linecap="round"/>',
    thinking:'<circle cx="34" cy="9" r="2" fill="#14778a"/><circle cx="40" cy="4" r="3" fill="#14778a"/>'
  }[face]??'';
  return `<svg viewBox="0 0 44 40" aria-hidden="true" class="visor ${face}">
    <path d="M14 14l-2-8" stroke="#143655" stroke-width="2.5"/><circle cx="12" cy="6" r="3.6" fill="${color}" stroke="#173858" stroke-width="1.6"/>
    <rect x="1" y="19" width="42" height="11" rx="4" fill="#327678"/>
    <rect x="5" y="11" width="34" height="25" rx="9" fill="#ccf4ee" stroke="#1a3b56" stroke-width="2"/>
    <rect x="6.5" y="12" width="31" height="21" rx="8" fill="#fff"/>
    <rect x="9" y="16" width="26" height="16" rx="6" fill="#0b233d"/>
    <path d="${eyes}" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6"/>
    <path d="${mouth}" stroke="${color}" stroke-width="1.7" stroke-linecap="round" fill="none"/>${accent}</svg>`;
}
let key='';
export function dialogue(s,waiting){
  const speech=document.getElementById('speech'),history=document.getElementById('history');
  const recent=waiting||s.sleeping?[]:s.chat??[];
  const latest=recent.at(-1);
  const line=waiting?'I’ll check the plants as soon as the scene is ready.':s.speech;
  const id=[s.run?.id,latest?.id,line,s.sleeping].join('/');
  if(id===key)return;
  key=id;
  const face=latest?.face??'calm';
  speech.querySelector('.avatar').innerHTML=portrait(face);
  document.getElementById('say').textContent=line;
  const older=recent.slice(0,-1).filter((m,i)=>s.now-recent[i+1].at<10);
  const keep=new Set(older.map(m=>String(m.id)));
  for(const el of [...history.children])if(!keep.has(el.dataset.id))el.remove();
  for(const item of older){
    if([...history.children].some(el=>el.dataset.id===String(item.id)))continue;
    const el=document.createElement('span');
    el.textContent=item.line;
    el.dataset.id=item.id;
    history.append(el);
    el.onanimationend=()=>el.hidden=true;
  }
}

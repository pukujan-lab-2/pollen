import {rooms} from './grid.mjs';
import {portrait} from './dialogue.js';

const $=id=>document.getElementById(id);
const date=at=>new Date(at).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const label=key=>({activity:'Activity',memory:'Memory',runs:'Reports',mail:'Mail',summary:'Overview',history:'Activity',programs:'Programs'})[key];
const tabs=['activity','memory','runs','mail'],reportTabs=['summary','history','programs'];
const readKey='pollen.read-letter';
let read;
try{read=localStorage.getItem(readKey)}catch{}
function ownRun(id){
  try{return JSON.parse(localStorage.getItem('pollen.runs')||'[]').includes(id)}catch{return false}
}
export function journalUI({safe,clock,usageLine,stats,modelLabel,how,state,preview}){
  const panel=$('panel'),entries=$('entries'),nav=$('tabs'),pager=$('pager'),back=$('back');
  let tab='',page=1,upper,id='',returnTo,request,version,marker;
  const empty=text=>`<p class="muted">${text}</p>`;
  function events(events){
    return events.map(e=>{
      const room=e.room===5&&!e.id?'Mine':rooms[e.room];
      const source=e.speaker===room?'':' · '+e.speaker;
      return `<article><small>${clock(e.at)} · ${safe(room+source)}</small><p>${safe(e.line)}</p></article>`;
    }).join('')||empty('No activity yet.');
  }
  const program=p=>`<article><small>${clock(p.at)} · ${safe(p.name)}</small><p><code>${safe(p.commands.join(' → '))}</code></p></article>`;
  function report(r){
    const tried=r.wrong??[];
    return `${r.recovered&&r.id===preview()?.id?'<canvas id="recap" data-run="'+safe(r.id)+'" width="850" height="340" aria-label="Greenhouse after recovery"></canvas>':''}
      ${stats(r)}<p><strong>${safe(r.remedy)}</strong> worked. ${r.recovered?'Recovery verified.':''}</p>
      ${r.deliveries&&r.collisions!=null?'<p>Forklift impacts · '+r.collisions+' · '+(30*r.collisions)+' seconds lost to cooling.</p>':''}
      ${r.crossings?.length?'<h3>Inspector crossing</h3>'+r.crossings.map(c=>
        '<p>'+safe(c.part)+' · Route '+c.route+' · '+c.checks+' checks<br>'+
        (c.stops?'The truck stopped '+c.stops+(c.stops===1?' time':' times')+' and waited '+c.wait+' s in total.':'The truck crossed without stopping.')+'</p>').join(''):''}
      <p>Lowest health ${r.low}%. ${r.blocks!=null?r.blocks+' blocks walked · '+r.deliveries+' deliveries · ':''}${r.returns} parts returned.</p>
      ${tried.length?'<details><summary>Failed tools · '+tried.length+'</summary><p>'+safe(tried.join(', '))+'</p></details>':''}
      ${r.supply?'<h3>Supply decision</h3><p>'+safe(r.supply)+'</p>':''}
      <p><small>${safe(usageLine(r.usage,r.calls))}</small></p>`;
  }
  function row(key,item,headline,sub){
    return `<button class="journalRow" data-item="${safe(item.id)}" data-open="${key}"><span>${safe(headline)}<small>${safe(sub)}</small></span><b aria-hidden="true">›</b></button>`;
  }
  function body(log){
    const s=state();
    if(tab==='activity')return (log.update&&page===1?`<details><summary>Current program</summary>${program(log.update)}</details>`:'')+events(log.items);
    if(tab==='memory')return log.items.map(n=>`<article><small>${safe(n.hazard)}</small><p>${safe(n.note)}</p></article>`).join('')||empty('No notes yet.');
    if(tab==='runs')return empty(s?.hosted?'Stored in this lab.':s?.pending?'Saved locally. Octo sync pending.':s?.dbReady?'Synced to Octo.':'Waiting for Octo.')+
      (log.items.map(r=>row('summary',r,(r.automatic?'Practice · ':ownRun(r.id)?'This browser · ':'')+r.hazard,date(r.ended)+' · '+r.seconds+'s · '+r.attempts+(r.attempts===1?' try':' tries'))).join('')||empty('Complete a run to see the report.'));
    if(tab==='summary')return report(log.report);
    if(tab==='history')return events(log.items);
    if(tab==='programs')return log.items.map(program).join('')||empty('No programs recorded.');
    if(tab==='mail')return empty('Once an hour Pip can review recent runs and leave a note here.')+
      (log.items.map(m=>row('letter',m,m.subject,date(m.at)+' · From Pip')).join('')||empty('No letters yet. Pip can skip a turn.'));
    if(tab==='letter'){
      const m=log.letter;
      if(m.id===s?.lastLetter){
        read=m.id;try{localStorage.setItem(readKey,read)}catch{}mark();
      }
      return `<article class="letter"><div>${portrait('thinking')}<small>From Pip · ${date(m.at)}</small></div><h3>${safe(m.subject)}</h3><p>${safe(m.body)}</p>
        <small>${modelLabel(m.model)} · ${m.reportCount} recent run${m.reportCount===1?'':'s'}</small></article>`;
    }
  }
  function mark(){
    const unread=state()?.lastLetter&&state().lastLetter!==read;
    $('journal').classList.toggle('unread',!!unread);nav.classList.toggle('unread',!!unread);
    $('journal').title=unread?'Lab journal · New letter from Pip':'Lab journal';
  }
  function header(key){
    const detail=reportTabs.includes(key),letter=key==='letter';
    $('panelTitle').textContent=key==='help'?'How the lab works':letter?'Mail from Pip':detail?returnTo?.title||'Run report':'Lab journal';
    back.hidden=!detail&&!letter;
    back.textContent=letter?'‹ Mail':'‹ Reports';
    nav.hidden=key==='help'||letter;
    const next=detail?reportTabs:tabs;
    if(nav.dataset.kind!==next[0]){
      nav.dataset.kind=next[0];
      nav.innerHTML=next.map(t=>`<button data-tab="${t}">${label(t)}</button>`).join('');
    }
    for(const el of nav.children)el.setAttribute('aria-pressed',el.dataset.tab===key);
  }
  async function open(key,number=1,anchor,refresh=false){
    if(!refresh){
      if(!panel.open)panel.showModal();
      header(key);pager.hidden=true;
      entries.scrollTop=0;
      if(key==='help'){request?.abort();tab=key;entries.innerHTML=how;return}
    }
    tab=key;page=number;
    request?.abort();request=new AbortController();
    const current=request;
    const params=new URLSearchParams({tab,page:String(page)});
    if(anchor!=null)params.set('until',anchor);
    if(reportTabs.includes(tab)||tab==='letter')params.set('id',id);
    try{
      const res=await fetch('/log?'+params,{signal:current.signal});
      const data=await res.json();
      if(current!==request||!panel.open)return;
      if(!res.ok){entries.innerHTML=empty('This entry is no longer available.');return}
      upper=data.until;page=data.page;
      if(tab==='summary')$('panelTitle').textContent=data.report.hazard;
      entries.innerHTML=body(data);
      if(!refresh)entries.scrollTop=0;
      $('newer').disabled=page<=1;$('older').disabled=page>=data.pages;
      $('pages').textContent=page+' / '+data.pages;
      pager.hidden=data.pages<=1;
    }catch(e){
      if(e.name!=='AbortError'&&current===request)entries.innerHTML=empty('The journal is unavailable. Reopen it to try again.');
    }
  }
  function detail(key,item,title){
    returnTo={tab:key==='letter'?'mail':'runs',page:panel.open?page:1,upper:panel.open?upper:null,title};
    id=item;open(key);
  }
  nav.onclick=e=>{
    const key=e.target.closest('[data-tab]')?.dataset.tab;
    if(key)open(key);
  };
  entries.onclick=e=>{
    const el=e.target.closest('[data-item]');
    if(el)detail(el.dataset.open,el.dataset.item,el.querySelector('span').firstChild.textContent);
  };
  back.onclick=()=>open(returnTo.tab,returnTo.page,returnTo.upper);
  $('older').onclick=()=>open(tab,page+1,upper);
  $('newer').onclick=()=>open(tab,page-1,page===2?undefined:upper);
  panel.onclose=()=>{request?.abort();tab='';entries.replaceChildren()};
  $('journal').onclick=$('openLog').onclick=()=>open('activity');
  $('report').onclick=()=>state()?.report?detail('summary',state().report.id,state().report.title):open('runs');
  $('help').onclick=()=>open('help');
  return ()=>{
    mark();
    const s=state(),changed=version!==s.lineId||marker!==s.lastLetter;
    version=s.lineId;marker=s.lastLetter;
    if(!changed||!panel.open||page>1||entries.scrollTop>2||entries.querySelector('details[open]'))return;
    if(tab==='activity'||tab==='mail')open(tab,1,null,true);
  };
}

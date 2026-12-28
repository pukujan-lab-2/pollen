// Editable combobox. Opening with the arrow always shows every suggestion,
// including when the form was prefilled by a previous experiment.
export function suggestions(field,values){
  const root=field.closest('.combo'),toggle=root.querySelector('button');
  const list=document.getElementById(field.getAttribute('aria-controls'));
  let index=-1,items=[];
  const expanded=()=>list.matches(':popover-open');
  function setExpanded(value){
    for(const el of [field,toggle])el.setAttribute('aria-expanded',value);
  }
  function close(){
    if(expanded())list.hidePopover();
    setExpanded(false);field.removeAttribute('aria-activedescendant');index=-1;
  }
  function place(){
    if(!expanded())return;
    const rect=field.getBoundingClientRect(),v=window.visualViewport;
    const top=v?.offsetTop??0,bottom=top+(v?.height??innerHeight);
    const below=bottom-rect.bottom-14,above=rect.top-top-14;
    const up=below<Math.min(224,items.length*42+12)&&above>below;
    Object.assign(list.style,{width:rect.width+'px',left:rect.left+'px',
      maxHeight:Math.max(48,Math.min(236,up?above:below))+'px'});
    list.style.top=(up?rect.top-list.offsetHeight-5:rect.bottom+5)+'px';
  }
  function highlight(i){
    index=i;
    items.forEach((el,j)=>el.setAttribute('aria-selected',j===i));
    if(i<0){field.removeAttribute('aria-activedescendant');return}
    field.setAttribute('aria-activedescendant',items[i].id);
    items[i].scrollIntoView({block:'nearest'});
  }
  function choose(i){
    field.value=items[i].textContent;
    close();field.dispatchEvent(new Event('change',{bubbles:true}));
  }
  function show(term=''){
    items=values.filter(v=>v.toLowerCase().includes(term.trim().toLowerCase())).map((v,i)=>{
      const el=document.createElement('div');
      el.id=list.id+'-'+i;el.setAttribute('role','option');el.textContent=v;
      el.onclick=()=>choose(i);return el;
    });
    if(!items.length){close();return}
    list.replaceChildren(...items);
    if(!expanded())list.showPopover();
    setExpanded(true);list.scrollTop=0;place();
    highlight(items.findIndex(el=>el.textContent===field.value));
  }
  toggle.onclick=()=>{if(expanded())close();else show()};
  field.onclick=()=>show();
  field.oninput=()=>show(field.value);
  root.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      if(e.target!==field)field.focus({preventScroll:true});
      if(!expanded())show();
      highlight(index<0?(e.key==='ArrowDown'?0:items.length-1):(index+items.length+(e.key==='ArrowDown'?1:-1))%items.length);
    }else if(expanded()){
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close()}
      if(e.key==='Tab')close();
      if(e.key==='Enter'&&e.target===field){
        e.preventDefault();if(index>=0)choose(index);else close();
      }
    }
  };
  list.onmousedown=e=>e.preventDefault();
  document.addEventListener('pointerdown',e=>{if(!root.contains(e.target))close()},true);
  document.addEventListener('focusin',e=>{if(!root.contains(e.target))close()});
  document.getElementById('dock').addEventListener('scroll',place,{passive:true});
  window.addEventListener('resize',place);
  window.visualViewport?.addEventListener('resize',place);
  window.visualViewport?.addEventListener('scroll',place);
  return close;
}

import {GENRES,STYLES} from './core.js';
const $=s=>document.querySelector(s);
const eq=(a,b)=>a.toLowerCase()===b.toLowerCase();

export function setupFilters(storage,search){
  let recent=storage.get('dx_recent_labels',[]), serial=0, timer;
  const label=$('#label'),results=$('#labelResults');
  const controls={};
  for(const [name,options] of [['genre',GENRES],['style',STYLES]]){
    const input=$('#'+name),chips=$('#'+name+'Chips'),mode=$('#'+name+'Mode');
    for(const value of options)(name==='genre'?input:$('#styles')).append(new Option(value,value));
    let choices=[];
    function render(){
      chips.replaceChildren();
      for(const value of choices){
        const b=document.createElement('button');
        b.textContent=value+'  ×';b.setAttribute('aria-label','Remove '+value);
        b.onclick=()=>{choices=choices.filter(v=>v!==value);render();input.focus();};
        chips.append(b);
      }
      mode.hidden=choices.length<2;
      if(name==='genre')input.options[0].textContent=choices.length?'+ Add genre':'Any genre';
    }
    const add=()=>{
      const v=input.value.trim();
      if(v && !choices.some(c=>eq(c,v)))choices.push(options.find(o=>eq(o,v))||v);
      input.value='';render();
    };
    if(name==='genre')input.onchange=add;
    else {
      $('#addStyle').onclick=()=>{add();input.focus();};
      input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();add();}};
      input.oninput=e=>{if(e.inputType==='insertReplacementText'||!e.inputType && options.includes(input.value))add();};
      // A blur between pointerdown and click must not insert chips and move
      // the tapped button. Dig collects any remaining typed style in get().
    }
    function setMode(value){
      for(const b of mode.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.value===value));
      mode.querySelector('p').textContent=value==='all'?'Require every selected '+name+'.':'Alternate records from the selected '+name+'s.';
    }
    for(const b of mode.querySelectorAll('button'))b.onclick=()=>setMode(b.value);
    controls[name]={
      set(data){
        choices=[...(data[name+'s']||[data[name]]).filter(Boolean)];
        input.value='';setMode(data[name+'Mode']==='all'?'all':'mix');render();
      },
      get(){
        add();
        return {[name]:choices[0]||'',[name+'s']:[...choices],[name+'Mode']:choices.length>1?mode.querySelector('[aria-pressed=true]').value:'mix'};
      }
    };
  }
  function dismiss(){
    clearTimeout(timer);serial++;results.hidden=true;label.setAttribute('aria-expanded','false');
  }
  function list(query,found=[],pending=false){
    results.replaceChildren();
    const seen=new Set();
    function option(value,hint){
      if(!value||seen.has(value.toLowerCase()))return;
      seen.add(value.toLowerCase());
      const b=document.createElement('button'),small=document.createElement('span');
      b.textContent=value;small.textContent=hint;b.append(small);
      b.onmousedown=e=>e.preventDefault();
      b.onclick=()=>{label.value=value;dismiss();label.blur();};
      results.append(b);
    }
    for(const value of recent.filter(v=>v.toLowerCase().includes(query.toLowerCase())))option(value,'Recent');
    for(const r of found)if(r.type==='label')option(r.title,r.catno||'Discogs');
    if(query)option(query,'Use as typed');
    if(pending){const p=document.createElement('p');p.textContent='Searching labels…';results.append(p);}
    results.hidden=!results.childElementCount;
    label.setAttribute('aria-expanded',String(!results.hidden));
  }
  function suggest(){
    dismiss();
    const q=label.value.trim(),id=serial;
    list(q,[],q.length>=2);
    if(q.length<2)return;
    timer=setTimeout(async()=>{
      let rows=[];
      try{rows=(await search('/database/search?'+new URLSearchParams({type:'label',q,per_page:'7'}))).results||[];}catch{}
      if(id===serial)list(q,rows);
    },350);
  }
  label.onfocus=label.oninput=suggest;
  $('#labelField').addEventListener('focusout',e=>{if(!e.currentTarget.contains(e.relatedTarget))setTimeout(()=>{if(!$('#labelField').contains(document.activeElement))dismiss();},100);});
  $('#labelField').onkeydown=e=>{
    const nodes=[label,...results.querySelectorAll('button')];
    if(e.key==='Escape'&&!results.hidden){e.preventDefault();e.stopPropagation();label.focus();dismiss();}
    if(['ArrowDown','ArrowUp'].includes(e.key)&&!results.hidden){
      e.preventDefault();nodes[Math.max(0,Math.min(nodes.length-1,nodes.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)))].focus();
    }
    if(e.key==='Enter'&&e.target===label){dismiss();label.blur();}
  };
  function set(data){
    dismiss();controls.genre.set(data);controls.style.set(data);
    for(const k of ['label','country','y1','y2'])$('#'+k).value=data[k]||'';
  }
  $('#clearFilters').onclick=()=>set({});
  return {set,get(){
    const value=label.value.trim();
    if(value){recent=[value,...recent.filter(v=>!eq(v,value))].slice(0,6);storage.set('dx_recent_labels',recent);}
    dismiss();return {...controls.genre.get(),...controls.style.get()};
  }};
}

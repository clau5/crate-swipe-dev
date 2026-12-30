import {createCatalogue,searchable,targets,rankSellers,username,inventoryPage,sellerNames} from './buying.js';

const $=s=>document.querySelector(s);
const cash=(cents,currency='EUR')=>new Intl.NumberFormat('en-IE',{style:'currency',currency}).format(cents/100);
const count=(n,label)=>n+' '+label+(n===1?'':'s');
const join=parts=>parts.filter(Boolean).join(' · ');
const source=(row,t)=>t.song?.releaseId||row.id;
const day=iso=>new Date(iso+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

export function setupBuying({el,button,storage,get,lookup,rows,isCurrent}){
  const badges=new Map(),pricesWanted=new Set();
  const dialog=el('dialog',null,'listing compare-vinyl');
  dialog.setAttribute('aria-labelledby','compareTitle');
  document.body.append(dialog);
  const local=new Map(),extra=new Map(),postage=new Map(),expanded=new Set();
  const matches=$('#sellerMatches'),status=$('#sellerStatus'),scan=$('#sellerScan'),exact=$('#exactOrders');
  const catalogue=createCatalogue({get,read:lookup.read,storage,isCurrent,changed:schedule});
  const state=(row,t)=>catalogue.state(t,source(row,t));
  const alternatives=(t,id)=>catalogue.state(t,id)?.choices||[];
  let frame,selected,active=false,job,started=false,failed=0,done=0,total=0,date='',lastSet='';
  const moreCuts=$('#moreCuts');
  let touched=false,batch;
  function schedule(){
    if(frame || !isCurrent())return;
    frame=requestAnimationFrame(()=>{
      frame=null;if(!isCurrent())return;
      for(const [b,{row,t}] of badges){
        if(!b.isConnected){badges.delete(b);continue;}
        const data=state(row,t),n=data?.choices.length||0;
        b.textContent=n?'Also on '+count(n,'release'):data?.loading?'Checking other vinyl…':'Other vinyl';
      }
      if(dialog.open && selected)drawEditions();
      if(active)drawSellers();
    });
  }
  function link(label,url,cls='buy-action'){
    const a=el('a',label,cls);a.href=url;a.rel='noopener noreferrer';a.target='_blank';return a;
  }
  function badge(b,row,t){
    badges.set(b,{row,t});
    if(searchable(t))catalogue.restore(t,source(row,t)).then(schedule);
    else schedule();
  }
  function warm(row,t){
    // No seller, price, or stock fetch on a like. Low priority behind playback.
    if(searchable(t))catalogue.search(t,source(row,t),{background:true}).then(schedule);
  }

  function open(row,t){
    const id=source(row,t);
    selected={id,row,t,original:{id,title:t.song?.releaseTitle||row.title,year:t.song?.year||row.year,
      position:t.position,catno:t.song?.label?.split(' · ')[1]||row.catno}};
    pricesWanted.clear();
    if(searchable(t))compare();
    else chooseTrack();
    drawEditions();
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
  }
  function chooseTrack(){
    const selection=selected;
    selection.picking=true;selection.failed=false;
    lookup.read(selection.id,2).then(info=>{selection.tracks=info.tracks.filter(searchable);})
      .catch(()=>{selection.failed=true;}).finally(schedule);
  }
  function compare(more=false){
    const {id,t}=selected;
    catalogue.search(t,id,{more}).then(schedule);
  }
  function drawEditions(){
    const {id,row,t,original,picking,tracks,failed:readError}=selected;
    const scroll=dialog.scrollTop,focus=dialog.contains(document.activeElement)?document.activeElement.dataset.item:null;
    const close=button('×',()=>dialog.close(),'close');close.setAttribute('aria-label','Close other vinyl');close.autofocus=true;
    const heading=el('h2',t.title);heading.id='compareTitle';
    dialog.replaceChildren(el('div',null,'rule'),close,el('p','OTHER VINYL','eyebrow'),heading,
      el('p',t.artist||row.artist,'meta'));
    if(picking){
      dialog.append(el('p','The video title is uncertain. Choose the track you heard.','buy-note'));
      if(readError)dialog.append(button('Retry tracklist',()=>{chooseTrack();schedule();},'buy-action'));
      else if(!tracks)dialog.append(el('p','Loading tracklist…','buy-note'));
      else if(!tracks.length)dialog.append(el('p','No individual track credits available.','buy-note'));
      else for(const cut of tracks)dialog.append(button(join([cut.position,cut.artist,cut.title]),()=>{
        selected.t=cut;selected.original.position=cut.position;selected.picking=false;compare();drawEditions();
      },'choice-cut'));
    }else{
      const data=catalogue.state(t,id),others=data?.choices||[];
      const cents=release=>catalogue.prices.get(release.id)?.cents;
      const base=row.vinyl!==false||t.song?original:null;
      const choices=base?[base,...others]:others;
      for(const release of choices)if(!pricesWanted.has(release.id)){
        pricesWanted.add(release.id);catalogue.price(release.id);
      }
      const sorted=others.slice().sort((a,b)=>(cents(a)??Infinity)-(cents(b)??Infinity));
      const saving=base && cents(base)-cents(sorted[0]||{});
      if(saving>0)dialog.append(el('p',cash(saving)+' less on '+sorted[0].title,'save-caption'));
      dialog.append(el('p','Lowest Discogs prices before shipping. Check condition and delivery to Spain.','buy-note'));
      const card=(r,first)=>{
        const cost=catalogue.prices.get(r.id);
        const tag=first?'Your release':r.kind;
        const line=el('div',null,'edition-row');
        const text=el('div',null,'edition-caption');
        text.append(el('span',join([tag,r.year,r.position]),'edition-kind'),
          link(r.title||'Release #'+r.id,'https://www.discogs.com/release/'+r.id,'edition-title'),
          el('span',join([r.artist,r.catno,r.country]),'edition-meta'));
        const price=cost?.cents?'From '+cash(cost.cents):cost?.none?'None listed':cost?.loading?'Checking…':'See prices';
        const shop=link(price,'https://www.discogs.com/sell/release/'+r.id,'edition-price');
        if(!first && cost?.cents && base && cents(base)>cost.cents)shop.classList.add('less');
        line.append(text,shop);dialog.append(line);
      };
      if(base)card(original,true);
      if(others.length)dialog.append(el('p','Same track on other vinyl','same-cut'));
      for(const release of sorted)card(release,false);
      const note=data?.loading||!data?'Verifying tracklists…':data.error?'Some releases couldn’t be checked.':
        !others.length?'No other matching vinyl found so far.':count(data.checked,'tracklist')+' checked';
      const progress=el('p',note,'buy-note');progress.setAttribute('role','status');dialog.append(progress);
      if(data && !data.loading && (data.error || data.ids.length || data.more)){
        dialog.append(button(data.error?'Retry search':'Check more releases',()=>compare(true),'pill'));
      }
      if(choices.some(r=>catalogue.prices.get(r.id)?.unknown)){
        dialog.append(button('Retry missing prices',()=>{
          for(const r of choices)if(catalogue.prices.get(r.id)?.unknown)catalogue.price(r.id,true);
          schedule();
        },'buy-action'));
      }
    }
    const query=new URLSearchParams({type:'release',format:'Vinyl',q:[t.artist,t.title].filter(Boolean).join(' ')});
    dialog.append(link('Search Discogs manually','https://www.discogs.com/search/?'+query,'buy-action manual-search'));
    [...dialog.querySelectorAll('button,a')].forEach((node,i)=>node.dataset.item=i);
    if(focus!=null)dialog.querySelector('[data-item="'+focus+'"]')?.focus({preventScroll:true});
    dialog.scrollTop=scroll;
  }
  dialog.onclose=()=>{selected=null;pricesWanted.clear();};

  const eligible=()=>rows().filter(r=>r.vinyl!==false || r.likes.length);
  const signature=r=>JSON.stringify([r.id,r.likes.map(t=>[t.line,source(r,t)])]);
  const currentSet=list=>JSON.stringify(list.map(r=>[signature(r),r.likes.map(t=>alternatives(t,source(r,t)).length)]));
  const live=task=>active && job===task && isCurrent();
  function pause(){
    active=false;job=null;batch=null;
    for(const entry of extra.values())entry.loading=false;
  }
  function show(){
    active=true;
    const list=eligible();
    if(!started || currentSet(list)!==lastSet)scanLocal();
    else drawSellers();
  }
  async function scanLocal(force=false){
    if(job){job=null;lastSet='';schedule();return;}
    const task={};job=task;failed=0;started=true;done=0;
    const list=eligible();total=list.length;
    if(!total){lastSet=currentSet(list);job=null;drawSellers();return;}
    drawSellers();
    try{
      const store=await lookup.stock(force);
      if(!store)throw Error('Inventory unavailable');
      if(!live(task))return;
      if(store.date!==date || force)local.clear();
      date=store.date;
      const cuts=list.flatMap(r=>r.likes.filter(searchable).map(t=>[t,source(r,t)]));
      for(let i=0;i<cuts.length && live(task);i+=25)
        await Promise.all(cuts.slice(i,i+25).map(([t,id])=>catalogue.restore(t,id)));
      if(!live(task))return;
      const set=currentSet(list);
      const requests=new Map(list.map(row=>[signature(row),row]));
      const ids=targets(list,alternatives).ids;
      const primary=new Set(list.map(r=>r.id));
      for(const id of ids.keys())if(!primary.has(id))requests.set('id:'+id,{id,likes:[]});
      // No full release read per want. Use the same routed stock pages as single checks.
      const queue=[...requests];total=queue.length;
      for(let i=0;i<queue.length && live(task);i+=8){
        await Promise.all(queue.slice(i,i+8).map(async ([key,row])=>{
          try{
            if(!local.has(key)){
              const data=await store.search(row,[],{likes:row.likes});
              if(live(task))local.set(key,data.offers.map(o=>({...o,row})));
            }
          }catch{if(live(task))failed++;}
          if(live(task))done++;
        }));
        schedule();
        if(i%40===0)await new Promise(r=>setTimeout(r,0));
      }
      if(live(task)){lastSet=set;date=store.date;}
    }catch{if(live(task))failed=total;}
    finally{if(live(task)){job=null;schedule();}}
  }
  // Older session and wantlist likes may predate automatic alternate lookup.
  function unchecked(list){
    const cuts=[];
    for(const r of list)for(const t of r.likes){
      if(!searchable(t))continue;
      const result=state(r,t);
      if(!result?.loading && (!result?.page || result.error))cuts.push([t,source(r,t)]);
    }
    return cuts;
  }
  moreCuts.onclick=async()=>{
    if(batch){batch=null;schedule();return;}
    const queue=unchecked(eligible()).slice(0,10);
    const task=batch={done:0,total:queue.length};schedule();
    for(const [t,id] of queue){
      if(!active || task!==batch || !isCurrent())return;
      await catalogue.search(t,id,{background:true});
      task.done++;schedule();
      if(catalogue.state(t,id)?.error)break;
    }
    if(task===batch){batch=null;schedule();}
  };
  function sellerCard(g,n,length){
    const panel=el('details',null,'seller-card');
    panel.open=expanded.has(g.key) || (!touched && n===0);
    panel.ontoggle=()=>{
      if(!panel.isConnected)return;
      if(panel.open)expanded.add(g.key);else expanded.delete(g.key);
    };
    const summary=el('summary');
    summary.onclick=()=>{touched=true;};
    const copy=el('span',null,'seller-copy');
    copy.append(el('b',g.shop),el('span',join([g.wants+' of '+length+' wants',g.tracks?count(g.tracks,'liked track'):''])));
    const cost=el('span',null,'seller-cost');
    cost.append(el('b',cash(g.cents,g.currency)),el('span',count(g.picks.length,'record')));
    summary.append(copy,cost);panel.append(summary);
    const bar=el('div',null,'coverage-line');const level=el('div');
    level.style.width=(100*g.wants/length)+'%';bar.append(level);panel.append(bar);
    for(const item of g.picks){
      const a=link(null,item.url,'seller-item'),text=el('span');
      text.append(el('b',item.title||'Release #'+item.release));
      const likes=[...item.hits.values()].filter(h=>h.track).map(h=>h.label);
      const alt=[...item.hits.values()].some(h=>h.want!==item.release);
      text.append(el('span',join([item.artist,item.condition]),'item-meta'));
      if(likes.length)text.append(el('span',(alt?'Also on vinyl · ':'Includes ')+[...new Set(likes)].join(', '),'matched-title'));
      else if(alt)text.append(el('span','All tracks matched','matched-title'));
      a.append(text,el('span',cash(item.cents,g.currency)));panel.append(a);
    }
    const delivery=el('div',null,'postage');
    const label=el('label','Shipping ('+g.currency+')');
    const input=el('input');input.type='text';input.inputMode='decimal';input.placeholder='Add cost';
    input.setAttribute('aria-label','Shipping for '+g.shop+' in '+g.currency);
    input.value=postage.get(g.key)||'';input.maxLength=9;
    const value=el('output');value.setAttribute('aria-live','polite');
    input.oninput=()=>{
      const v=input.value.trim().replace(',','.');
      const valid=/^\d{1,6}(\.\d{0,2})?$/.test(v);
      postage.set(g.key,input.value);
      input.setAttribute('aria-invalid',String(!!v && !valid));
      value.textContent=valid?'Total '+cash(g.cents+Math.round(Number(v)*100),g.currency):v?'Enter a valid cost':'Shipping excluded';
    };
    input.oninput();input.onblur=schedule;label.append(input);delivery.append(label,value);panel.append(delivery);
    return panel;
  }
  function drawSellers(){
    if(!active || !isCurrent())return;
    const list=eligible(),only=exact.checked;
    if(!job && started && lastSet && currentSet(list)!==lastSet && !failed && done===total){
      scanLocal();return;
    }
    const left=unchecked(list).length;
    moreCuts.hidden=only || (!batch && (!left || !!job));
    moreCuts.textContent=batch?'Pause other vinyl · '+batch.done+' / '+batch.total:
      'Check other vinyl for '+count(Math.min(10,left),'like')+(left>10?' ('+left+' left)':'');
    const target=targets(list,alternatives,only);
    const offers=[];
    for(const row of list){
      offers.push(...(local.get(signature(row))||[]));
      if(lookup.ready(row) && lookup.checked(row)===date)for(const o of lookup.offers(row))offers.push({...o,row});
    }
    for(const id of target.ids.keys())offers.push(...(local.get('id:'+id)||[]));
    const replaced=new Set();
    for(const entry of extra.values())if(entry.done && !entry.error)replaced.add(sellerNames[entry.name]);
    const all=offers.filter(o=>!replaced.has(o.shop));
    for(const entry of extra.values())all.push(...entry.items.values());
    const groups=rankSellers(target,all,only);
    const partial=done<total || failed>0 || currentSet(list)!==lastSet || [...extra.values()].some(e=>!e.done);
    scan.hidden=!list.length;scan.textContent=job?'Pause':failed?'Retry':done<total?'Resume':'Refresh';
    status.textContent=!list.length?'Like a track or connect your wantlist to compare sellers.':
      job?'Checking vinyl · '+done+' / '+total:
      join([count(list.length,'want'),count(groups.length,'seller'),partial?'Partial results':'',failed?'Stock unavailable for '+failed:'']);
    $('#sellerScope').textContent='Seven Barcelona shops plus sellers you check here. '+
      (date?'Local stock '+day(date)+'. ':'')+'Ranked by distinct wants. Prices exclude shipping until you add it. Confirm stock, condition and delivery before buying.';
    if(!matches.contains(document.activeElement) || document.activeElement.tagName!=='INPUT'){
      const focused=matches.contains(document.activeElement)?document.activeElement:null;
      const id=focused?.closest('details')?.dataset.key;
      const cards=groups.map((g,n)=>{const card=sellerCard(g,n,list.length);card.dataset.key=g.key;return card;});
      if(list.length && !job && !groups.length)cards.push(el('p',failed?'Couldn’t finish the stock check. Try again or check a Discogs seller.':
        'No confirmed matches yet. Check a Discogs seller or explore other vinyl in Session.','buy-note'));
      matches.replaceChildren(...cards);
      if(id)cards.find(c=>c.dataset.key===id)?.querySelector('summary')?.focus({preventScroll:true});
    }
    renderExtra();
  }
  const form=$('#sellerForm'),note=$('#sellerMessage');
  function renderExtra(){
    const list=$('#sellerPages');list.replaceChildren();
    for(const entry of extra.values()){
      const line=el('div',null,'seller-page');
      const status=entry.error?'Couldn’t load page '+entry.page:
        entry.loading?'Checking page '+entry.page+'…':entry.done?'Checked '+count(entry.page-1,'page'):
        'Checked '+(entry.page-1)+' of '+entry.pages+' pages';
      line.append(el('span','@'+entry.name+' · '+status));
      if(!entry.loading)line.append(button(entry.error?'Retry':entry.done?'Refresh':'Check more',()=>moreSeller(entry),'buy-action'));
      const remove=button('×',()=>{extra.delete(entry.name);schedule();},'buy-action');
      remove.setAttribute('aria-label','Remove @'+entry.name);line.append(remove);list.append(line);
    }
  }
  async function moreSeller(entry){
    if(!active || entry.loading)return;
    if(entry.done){entry.items.clear();entry.page=1;entry.done=false;}
    entry.loading=true;entry.error=false;
    const run=entry.run={};
    const valid=()=>active && isCurrent() && entry.run===run && extra.get(entry.name)===entry && entry.loading;
    try{
      for(let i=0;i<5 && !entry.done && valid();i++){
        schedule();
        const data=await get('/users/'+entry.name+'/inventory?status=For%20Sale&per_page=100&page='+entry.page,1);
        if(!valid())return;
        const {offers,pages}=inventoryPage(data,entry.name,entry.page);
        for(const offer of offers)entry.items.set(offer.url,offer);
        entry.pages=pages;entry.done=entry.page>=pages;entry.page++;
      }
    }catch{if(valid())entry.error=true;}
    finally{if(valid()){entry.loading=false;schedule();}}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const name=username($('#sellerName').value);
    if(!name){note.textContent='Enter a Discogs username or a Discogs shop link.';return;}
    note.textContent='';form.reset();
    if(!extra.has(name))extra.set(name,{name,page:1,items:new Map()});
    moreSeller(extra.get(name));
  };
  scan.onclick=()=>scanLocal(done===total && !failed);
  exact.onchange=()=>{if(exact.checked)batch=null;schedule();};
  return {open,show,pause,warm,badge,update:schedule,isOpen:()=>dialog.open,
    dispose(){pause();dialog.remove();matches.replaceChildren();$('#sellerPages').replaceChildren();form.reset();
      note.textContent='';status.textContent='';exact.checked=false;expanded.clear();badges.clear();}};
}

import {guestStatus,trackKey,noteFor} from './session.js';
import {releaseToSongs} from './core.js';
import {createLookup,songRecord,records} from './shop-lookup.js';

const $=s=>document.querySelector(s);
const el=(tag,text,cls)=>{
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  return n;
};
function button(label,fn,cls='pill') {
  const b=el('button',label,cls);
  b.type='button'; b.onclick=fn; return b;
}
function link(text,url,cls) {
  const a=el('a',text+' ↗',cls);a.href=url;a.target='_blank';a.rel='noopener noreferrer';
  return a;
}
function searchLinks(row,track) {
  const bar=el('div',null,'shop-links');
  const q=encodeURIComponent([track?.artist||row.artist,track?.title||row.title].filter(Boolean).join(' '));
  if(row.vinyl!==false)bar.append(link('Discogs','https://www.discogs.com/sell/release/'+row.id));
  if(q)bar.append(link('All vinyl','https://www.discogs.com/sell/list?format=Vinyl&q='+q),
    link('Dancing Vinyl','https://dancingvinyl.com/catalog?status=in_stock&q='+q),
    link('Yoyaku','https://yoyaku.io/?s='+q+'&post_type=product'));
  return bar;
}
const count=n=>n+(n===1?' record':' records');
const money=o=>'€'+Number(o.price).toFixed(2).replace(/\.00$/,'');
const date=(iso,year=true)=>new Date(iso+'T00:00:00Z').toLocaleDateString('en-GB',
  {day:'numeric',month:'short',year:year?'numeric':undefined,timeZone:'UTC'});
const verified=(row,o)=>o && (!row.likes.length || o.likedCount>0);
function score(row,o) {
  return verified(row,o) && o.percent!=null ? o.percent+'%' :
    o.reasons.some(r=>r.startsWith('Check mix')) ? 'Check mix' : 'Check tracks';
}
function description(row,o) {
  if(!o)return row.title;
  const title=o.exact?'Same release':'On '+o.title;
  if(!verified(row,o))return 'Check track version · '+o.title;
  return [title,o.total && o.percent!=null?o.count+' of '+o.total+' tracks':''].filter(Boolean).join(' · ');
}

export function setupLibrary({getModel,reviewItems,loadRelease,connect,play,like,actionModel,busy,notice,artwork,isPlaying}) {
  const sheet=$('#session'),results=$('#libraryRows'),query=$('#libraryQuery');
  const intro=$('#libraryIntro'),scanButton=$('#scanTracks'),scanInfo=$('#scanStatus');
  // This native dialog sits above the existing sheet, without moving the audio player.
  const detail=el('dialog',null,'listing');
  detail.setAttribute('aria-labelledby','listingTitle');
  document.body.append(detail);
  let page='session',previous,revision='',scan,selected=null,frame;
  const lookup=createLookup(loadRelease,schedule);
  // Don't fetch offscreen wantlist results. Find vinyl is the explicit
  // cross-library search and still checks all wanted release IDs.
  const lazyRows=new WeakMap();
  const visible=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting || !entry.target.isConnected || !sheet.open)continue;
      visible.unobserve(entry.target);
      const row=lazyRows.get(entry.target);
      if(row)lookup.prepare(row);
    }
  },{root:sheet,rootMargin:'500px 0px'});
  function schedule() {
    if(!sheet.open || frame)return;
    frame=requestAnimationFrame(()=>{
      frame=null;
      if(!sheet.open)return;
      if(page==='session')updateBadges();else paint();
      if(detail.open && selected)renderDetail();
    });
  }
  function stopScan(){scan=null;}
  sheet.addEventListener('close',()=>{stopScan();detail.close();});
  detail.addEventListener('close',()=>{selected=null;});
  detail.onclick=e=>{
    if(e.target===detail && e.clientY<detail.getBoundingClientRect().top) detail.close();
  };
  function badge(b,row,offers=lookup.offers(row)) {
    const o=offers[0];
    b.className='find-vinyl result';b.replaceChildren();
    if(!o && (lookup.checking(row) || (lookup.reading.has(row.id) && !lookup.error(row)))){
      b.classList.add('pending');b.append(el('span',null,'checking'),'Checking shops…');
    } else if(o){
      const label=score(row,o);
      b.append(el('span',label,'score'+(label.endsWith('%')?'':' uncertain')),
        el('span',o.shop,'seller'),el('span',money(o),'price'),el('span','↗','arrow'));
    } else b.textContent=lookup.error(row)?'Retry shop search':'Search vinyl ↗';
    b.setAttribute('aria-label',o?[row.title,score(row,o),o.shop,money(o),'Show details'].join(' · '):b.textContent);
    b.onclick=()=>openDetail(row);
  }
  function updateBadges() {
    const items=reviewItems();
    for(const b of $('#sessionRows').querySelectorAll('[data-vinyl]')){
      const s=items[b.dataset.vinyl];
      if(s)badge(b,songRecord(s));
    }
  }
  function matchingSongs(row) {
    const info=lookup.details.get(row.id);
    if(!info)return [];
    return releaseToSongs(info.rel,null,{seenVid:new Set(),seenKey:new Set(),stats:{}});
  }
  function resolveSong(row,t,songs) {
    if(t?.song)return t.song;
    if(!t)return songs[0];
    return songs.find(s=>noteFor(s)==='Crate Swipe ♥ '+t.line);
  }
  async function listen(row,track) {
    if(track?.song)return play(track.song);
    const model=getModel(),tab=page;
    try{await lookup.read(row.id);}catch{}
    if(!sheet.open || tab!==page || model!==getModel())return;
    const s=resolveSong(row,track,matchingSongs(row));
    if(s)play(s);
    else {openDetail(row);notice('No matching preview for this track.');}
    schedule();
  }
  function makeRow(row,mode,i,offers) {
    const session=mode==='session', shop=mode==='vinyl',o=offers[0];
    const t=o?.likedCount ? row.likes[o.liked.indexOf(true)] : row.likes[0];
    const s=t?.song, target=s && actionModel(s);
    const title=(mode==='wants'?row.title:t?.title||row.title)||'Release #'+row.id;
    const line=mode==='wants'?[row.artist,row.year].filter(Boolean).join(' · '):t?.artist||row.artist;
    const more=row.likes.length>1?' +'+(row.likes.length-1):'';
    const caption=session?row.title:shop?description(row,o):
      t?'Liked track · '+t.title+more:[row.label,row.catno].filter(Boolean).join(' · ')||'Open record';
    const node=el('div',null,'find-row');
    const active=s && isPlaying(s);
    const audio=button(null,()=>listen(row,t),'find-play'+(active?' playing':''));
    audio.setAttribute('aria-label',(active?'Pause ':'Replay ')+(t?.title||title));
    const art=el('span',null,'find-art'),cover=artwork(row.cover||s?.cover);
    if(cover){
      const img=new Image();img.loading='lazy';img.alt='';img.src=cover;
      img.onerror=()=>img.remove();art.append(img);
    }
    const playBadge=el('span',active?'Ⅱ':null,'replay-badge');
    if(!active){
      const icon=new Image(14,14);icon.src='assets/icons/play.svg';icon.alt='';playBadge.append(icon);
    }
    art.append(playBadge);
    const info=el('span',null,'find-info');
    info.append(el('b',title),el('span',line),el('span',caption));
    if(session){
      if(target.isGuest && !getModel().isGuest) info.append(el('span',guestStatus(s,getModel().username)==='failed'?'Not saved · retry available':'Waiting to save','record-note'));
      if(row.shared>1)info.append(el('span',row.shared+' liked tracks on this record','record-note'));
    }
    audio.append(art,info);
    const heart=button(null,()=>s && row.likes.length===1 ? like(s) : openDetail(row),'like'+(t?' on':''));
    heart.setAttribute('aria-label',s && row.likes.length===1?'Unlike '+t.title:'View tracks on '+title);
    heart.setAttribute('aria-busy',String(!!target?.busy(s)));
    heart.disabled=!!target && (target.busy(s)||target.health!=='ready'||busy());
    const icon=new Image(24,24);icon.alt='';icon.src='assets/icons/heart-'+(t?'filled':'outline')+'.svg';
    heart.append(icon);
    const result=button(null,null);
    badge(result,row,offers);
    if(session){audio.dataset.play=i;heart.dataset.remove=i;result.dataset.vinyl=i;}
    else {
      node.dataset.record=row.id;
      // The cover plays. Tapping the release copy opens the complete record.
      const copy=button(null,()=>openDetail(row),'record-copy');
      copy.append(info);audio.classList.add('cover-button');node.append(audio,copy,heart,result);return node;
    }
    node.append(audio,heart,result);return node;
  }
  function sessionRows(items) {
    const totals=new Map();
    for(const s of items){
      const id=s.wantedReleaseId||s.releaseId;
      totals.set(id,(totals.get(id)||0)+1);
    }
    $('#sessionRows').replaceChildren(...items.map((s,i)=>{
      const row=songRecord(s);
      row.shared=totals.get(s.wantedReleaseId||s.releaseId);
      return makeRow(row,'session',i,lookup.offers(row));
    }));
  }
  function openDetail(row) {
    selected={row,url:null};
    lookup.lookup(row);
    renderDetail();
    if(!detail.open)detail.showModal();
    detail.scrollTop=0;
  }
  function renderDetail(){
    const {row,url}=selected, offers=lookup.offers(row);
    const o=offers.find(item=>item.url===url)||offers[0];
    const scroll=detail.scrollTop, focus=detail.contains(document.activeElement)?document.activeElement?.dataset.focus:null;
    const expanded=!!detail.querySelector('details[open]');
    const title=el('h2',o?.title||row.title||'Release #'+row.id);title.id='listingTitle';
    const close=button('×',()=>detail.close(),'close');close.setAttribute('aria-label','Close listing');close.autofocus=true;
    detail.replaceChildren(el('div',null,'rule'),close,el('p',o?.shop||'VINYL SEARCH','eyebrow'),title);
    const meta=o?[o.artist,'Vinyl',o.sku]:[row.artist,row.year,row.catno];
    detail.append(el('p',meta.filter(Boolean).join(' · '),'meta'));
    const tracks=lookup.details.get(row.id)?.tracks||[];
    if(o){
      const top=el('div',null,'bar-top'), label=score(row,o);
      const text=o.exact?'Same Discogs release':o.total && o.percent!=null && verified(row,o)?
        o.count+' of '+o.total+' tracks from '+row.title:
        o.likedCount?'Liked track found · Full overlap unknown':'Track version unconfirmed';
      top.append(el('span',label,'score'+(label.endsWith('%')?'':' uncertain')),el('span',text));detail.append(top);
    }else{
      detail.append(el('p',lookup.checking(row)?'Checking shops…':
        lookup.error(row)?'Shop listings unavailable. Try again or search directly.':'No verified listing yet. Try a direct search.','when'));
    }
    if(lookup.error(row))detail.append(button('Retry shop lookup',()=>lookup.lookup(row)));
    const songs=matchingSongs(row);
    for(const [i,t] of (tracks.length?tracks:row.likes).entries()) {
      const heart=row.likes.find(l=>l.title===t.title && (!l.position || l.position===t.position));
      const hit=o && (tracks.length?o.matches[i]:o.liked[i]||null);
      const cut=el('div',null,'cut');
      const s=heart?.song||songs.find(song=>song.conf==='high'&&song.position===t.position&&song.trackTitle===t.title);
      const name=s?button('▶  '+t.title,()=>{detail.close();play(s);},'cut-play'):el('strong',t.title);
      const status=hit?'Included':hit===false && o.percent!=null?(o.release?'Missing':'Not listed'):o?'Check':'';
      const flag=el('span',(heart?'♥  ':'')+status,hit?'yes':'');
      cut.append(el('span',t.position||'–'),name,flag);detail.append(cut);
    }
    if(!tracks.length && !lookup.reading.has(row.id))detail.append(button('Retry tracklist',()=>lookup.lookup(row)));
    if(o){
      const availability=o.status==='shop'?'Barcelona stock · Confirm pickup and format':
        o.status==='listed'?'Barcelona seller · Ask about pickup':
        /^\d{4}-\d{2}-\d{2}$/.test(o.status)?'Ships from '+date(o.status)+' · Check pickup with the shop':'Order online · Check availability';
      detail.append(el('p',availability,'when'),link('Open '+o.shop+'  ·  '+money(o),o.url,'open-shop'),
        el('p','Listing checked '+date(lookup.checked(row)),'sub'));
      if(offers.length>1){
        detail.append(el('p','MORE LISTINGS','eyebrow other'));
        for(const other of offers.filter(item=>item!==o)) {
          detail.append(button([score(row,other),other.shop,other.title,money(other)].join(' · '),()=>{
            selected.url=other.url;renderDetail();detail.scrollTop=0;detail.querySelector('.close').focus({preventScroll:true});
          },'other-offer'));
        }
      }
    }
    let tools=detail;
    if(o && verified(row,o) && row.likes.length<2){
      tools=el('details',null,'search-more');
      tools.append(el('summary','More ways to search'));
      tools.open=expanded;
      detail.append(tools);
    }
    if(row.likes.length){
      for(const t of row.likes){
        const s=resolveSong(row,t,songs);
        const line=el('div',null,'liked-tools');
        line.append(el('span','♥ '+t.title));
        if(s && (actionModel(s).isGuest?actionModel(s).has(s):actionModel(s).liked(s))) {
          const remove=button('Unlike',()=>{detail.close();like(s);},'unlike');
          remove.disabled=actionModel(s).busy(s)||actionModel(s).health!=='ready'||busy();
          line.append(remove);
        }
        tools.append(line,searchLinks(row,t));
      }
    } else tools.append(searchLinks(row));
    [...detail.querySelectorAll('button,a,summary')].forEach((n,i)=>n.dataset.focus=i);
    if(focus!=null)detail.querySelector('[data-focus="'+focus+'"]')?.focus({preventScroll:true});
    detail.scrollTop=scroll;
  }
  function scanProgress(model) {
    const total=model.records.size;
    let done=0;
    for(const id of model.records.keys()) if(lookup.details.has(id))done++;
    scanButton.hidden=done===total;
    scanButton.textContent=scan?'Pause scan':done?'Scan remaining':'Scan all tracks';
    scanInfo.textContent=done+' of '+total+' checked';
    scanInfo.hidden=!scan && (done===0 || done===total);
  }
  scanButton.onclick=async()=>{
    if(scan){stopScan();paint();return;}
    const model=getModel(),job={};
    scan=job;scanProgress(model);
    let n=0,failures=0;
    for(const row of records(model,reviewItems(),false)){
      if(!row || lookup.details.has(row.id))continue;
      try{await lookup.read(row.id);await lookup.prepare(row);}catch{failures++;}
      if(scan!==job || !sheet.open || getModel()!==model)return;
      scanProgress(model);
      if(failures>=3)break;
      if(++n%20===0 && sheet.scrollTop<30 && !query.value)paint();
    }
    stopScan();paint();
    if(failures)scanInfo.textContent+=' · Retry to finish';
  };
  function switchTo(next) {
    visible.disconnect();stopScan();page=next;revision='';query.value='';sheet.scrollTop=0;
    for(const b of sheet.querySelectorAll('[data-library]'))b.setAttribute('aria-pressed',String(b.dataset.library===page));
    $('#sessionBody').hidden=page!=='session';$('#libraryBody').hidden=page==='session';
    $('#sessionTitle').textContent=page==='session'?'This session':page==='wants'?'Wantlist':'Find vinyl';
    $('#sessionKicker').textContent=page==='vinyl'?'BARCELONA & ONLINE':'THE RECORDS YOU FOUND';
    query.placeholder=page==='vinyl'?'Search artist, track or shop':'Search artist, track or release';
    if(page!=='session' && (!getModel().isGuest || reviewItems().length))lookup.stock();
    if(page==='session')updateBadges();else paint();
  }
  function paint() {
    if(page==='session')return;
    const model=getModel(),shopping=page==='vinyl',term=query.value.trim().toLowerCase();
    const focused=results.contains(document.activeElement)?document.activeElement:null;
    const id=focused?.closest('[data-record]')?.dataset.record,cls=focused?.classList[0];
    visible.disconnect();results.replaceChildren();
    query.hidden=model.isGuest&&!shopping;
    $('#scanControls').hidden=!shopping || !lookup.date || model.isGuest || model.health!=='ready' || !model.records.size;
    if(!$('#scanControls').hidden)scanProgress(model);else scanInfo.hidden=true;
    if(!shopping && model.isGuest) {
      intro.textContent='Connect to see your full Discogs wantlist. Find vinyl already works with guest likes.';
      results.append(button('Connect Discogs',connect));return;
    }
    if(!shopping && model.health!=='ready'){
      intro.textContent=model.health==='loading'?'Refreshing your wantlist…':'Refresh your wantlist in Session to try again.';return;
    }
    const rows=records(model,reviewItems(),shopping);
    const matches=[];
    let checking=false,errors=false;
    for(const row of rows){
      if(shopping || matches.length<10)lookup.prepare(row);
      checking ||= lookup.checking(row);
      errors ||= lookup.error(row);
      const offers=lookup.offers(row);
      const tracks=lookup.details.get(row.id)?.tracks||[];
      if(term && ![row.id,row.artist,row.title,row.catno,...row.likes.map(t=>t.line),
        ...tracks.map(t=>t.artist+' '+t.title),...offers.map(o=>o.shop+' '+o.title+' '+o.artist)].join(' ').toLowerCase().includes(term))continue;
      if(shopping && !term && !offers.length && !lookup.error(row))continue;
      matches.push({row,offers});
    }
    if(shopping){
      const found=matches.filter(m=>m.offers.some(o=>verified(m.row,o) && (o.percent!=null || o.likedCount))).length;
      const leads=matches.filter(m=>m.offers.length).length-found;
      intro.textContent=checking?'Checking shops…':errors?'Some listings are unavailable. Try again or search directly.':
        lookup.date?count(found)+' found'+(leads?' · '+leads+' to check':'')+' · Checked '+date(lookup.date,false):'Like a track to start looking for vinyl.';
      matches.sort((a,b)=>Number(!!b.offers[0]?.likedCount)-Number(!!a.offers[0]?.likedCount));
    }else intro.textContent=count(matches.length)+' · Discogs wantlist';
    if(errors)results.append(button('Retry shop lookup',()=>{for(const r of rows)if(lookup.error(r))lookup.prepare(r,true);paint();}));
    if(!matches.length&&!checking&&!errors)results.append(el('p',term?'No results for this search.':
      shopping?'No vinyl matches yet. Search for a record to check other shops.':'Your wantlist is empty.','small'));
    const frag=document.createDocumentFragment();
    for(const [i,{row,offers}] of matches.entries()){
      const node=makeRow(row,page,i,offers);
      if(!shopping && i>=10 && !lookup.ready(row)){
        lazyRows.set(node,row);
        visible.observe(node);
      }
      frag.append(node);
    }
    results.append(frag);
    if(id&&cls)results.querySelector('[data-record="'+id+'"] .'+cls)?.focus({preventScroll:true});
  }
  for(const b of sheet.querySelectorAll('[data-library]'))b.onclick=()=>switchTo(b.dataset.library);
  query.oninput=paint;
  return {sessionRows,detailsOpen:()=>detail.open,
    lookup:s=>lookup.lookup(songRecord(s)),
    open(){
      switchTo('session');
      const items=reviewItems();
      for(const s of items.slice(0,10))lookup.prepare(songRecord(s),true);
      // One background read at a time for restored likes. New hearts start immediately.
      const owner=getModel();
      (async()=>{
        for(const s of items) {
          if(owner!==getModel())break;
          if(!lookup.details.has(s.releaseId))await lookup.lookup(songRecord(s));
          else await lookup.prepare(songRecord(s),true);
          if(!sheet.open)break;
        }
      })();
    },
    refresh(){
      const model=getModel();
      if(model!==previous){previous=model;detail.close();results.replaceChildren();switchTo('session');}
      if(page==='session'||!sheet.open)return;
      const sig=[model.health,model.revision,model.records?.size,model.pending.size,
        reviewItems().map(s=>[trackKey(s),isPlaying(s)])].join('/');
      if(revision!==sig){revision=sig;paint();}
    }};
}

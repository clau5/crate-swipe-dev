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

export function setupLibrary({storage,getModel,reviewItems,loadRelease,getCatalogue,connect,play,like,actionModel,busy,notice,artwork,isPlaying}) {
  const sheet=$('#session'),results=$('#libraryRows'),query=$('#libraryQuery');
  const intro=$('#libraryIntro'),scanButton=$('#scanTracks'),scanInfo=$('#scanStatus');
  // This native dialog sits above the existing sheet, without moving the audio player.
  const detail=el('dialog',null,'listing');
  detail.setAttribute('aria-labelledby','listingTitle');
  document.body.append(detail);
  let page='session',previous,revision='',scan,selected=null,frame;
  let lookup=createLookup(loadRelease,schedule,storage),limit=40;
  function rows(){
    const items=reviewItems();
    const local=new Set(items.map(s=>s.wantedReleaseId||s.releaseId));
    return records(getModel(),items,true).sort((a,b)=>Number(local.has(b.id))-Number(local.has(a.id)));
  }
  let buying,opening,sellers=false;
  async function shopping(){
    if(buying)return buying;
    const source=lookup;
    opening ||= import('./buying-view.js').then(({setupBuying})=>{
      if(lookup!==source)return;
      return buying=setupBuying({el,button,storage,get:getCatalogue,lookup:source,rows,
        isCurrent:()=>lookup===source});
    }).catch(()=>{opening=null;notice('Couldn’t open vinyl search. Try again.');});
    return opening;
  }
  function showSellers(active){
    sellers=active;
    $('#bySeller').setAttribute('aria-pressed',String(active));
    $('#byRecord').setAttribute('aria-pressed',String(!active));
    $('#recordsPanel').hidden=active;
    $('#sellerPanel').hidden=!active;
    if(active){
      stopScan();
      if(buying){$('#otherShops').hidden=false;buying.show();return;}
      $('#otherShops').hidden=true;$('#sellerScan').hidden=true;
      $('#sellerStatus').textContent='Opening seller search…';
      shopping().then(view=>{if(sellers && sheet.open && page==='vinyl'){
        if(view){$('#otherShops').hidden=false;view.show();}
        else $('#sellerStatus').textContent='Couldn’t load sellers. Tap By seller to retry.';
      }});
    }else{
      buying?.pause();
      if(page==='vinyl')paint();
    }
  }
  $('#bySeller').onclick=()=>showSellers(true);
  $('#byRecord').onclick=()=>showSellers(false);
  function openOther(row,t){shopping().then(view=>view?.open(row,t));}
  function schedule() {
    if(!sheet.open || frame)return;
    frame=requestAnimationFrame(()=>{
      frame=null;
      if(!sheet.open)return;
      if(page!=='session')paint();
      if(detail.open && selected)renderDetail();
    });
  }
  function stopScan(){scan=null;}
  sheet.addEventListener('close',()=>{stopScan();buying?.pause();detail.close();});
  detail.addEventListener('close',()=>{selected=null;});
  detail.onclick=e=>{
    if(e.target===detail && e.clientY<detail.getBoundingClientRect().top) detail.close();
  };
  function badge(b,row,offers){
    const o=offers[0];
    b.className='find-vinyl result';
    if(lookup.checking(row)){
      b.classList.add('pending');b.append(el('span',null,'checking'),'Checking shops…');
      b.disabled=true;
    }else if(o){
      const label=score(row,o);
      b.append(el('span',label,'score'+(label.endsWith('%')?'':' uncertain')),
        el('span',o.shop,'seller'),el('span',money(o),'price'));
      const hits=row.likes.filter((l,i)=>o.liked[i]).map(l=>l.title);
      const note=hits.length && hits.length<row.likes.length?'Includes '+hits.join(', '):description(row,o);
      b.append(el('span',note,'offer-note'));
      b.onclick=()=>openDetail(row);
    }else if(lookup.error(row)){
      b.textContent='Retry shop search';b.onclick=()=>lookup.lookup(row,true);
    }else if(lookup.ready(row)){
      b.textContent='No match · Search elsewhere';b.onclick=()=>openDetail(row);
    }else{
      b.textContent='Find vinyl';b.onclick=()=>lookup.lookup(row);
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
    const session=mode==='session',o=offers[0];
    const t=o?.likedCount ? row.likes[o.liked.indexOf(true)] : row.likes[0];
    const s=t?.song, target=s && actionModel(s);
    const title=(session?t?.title:row.title)||'Release #'+row.id;
    const line=session?t?.artist||row.artist:[row.artist,row.year].filter(Boolean).join(' · ');
    const caption=session?[t?.position,row.title].filter(Boolean).join(' · '):
      row.likes.length?'Liked · '+row.likes.map(l=>l.title).join(', '):'Discogs wantlist';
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

    }
    audio.append(art,info);
    const heart=button(null,()=>s && row.likes.length===1 ? like(s) : openDetail(row),'like'+(t?' on':''));
    heart.setAttribute('aria-label',s && row.likes.length===1?'Unlike '+t.title:'View tracks on '+title);
    heart.setAttribute('aria-busy',String(!!target?.busy(s)));
    heart.disabled=!!target && (target.busy(s)||target.health!=='ready'||busy());
    const icon=new Image(24,24);icon.alt='';icon.src='assets/icons/heart-'+(t?'filled':'outline')+'.svg';
    heart.append(icon);
    if(session){audio.dataset.play=i;heart.dataset.remove=i;}
    else {
      node.dataset.record=row.id;
      // The cover plays. Tapping the release copy opens the complete record.
      const copy=button(null,()=>openDetail(row),'record-copy');
      const result=button(null,null);badge(result,row,offers);
      copy.append(info);audio.classList.add('cover-button');node.append(audio,copy,heart,result);
      if(lookup.ready(row) && !lookup.checking(row)){
        const extra=el('div',null,'result-footer');
        const timestamp=new Date(lookup.time(row)).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
        extra.append(el('span',(lookup.error(row)?'Refresh failed · ':'')+'Checked '+timestamp+' · Stock '+date(lookup.checked(row),false)),
          button('Refresh',()=>lookup.lookup(row,true),'refresh-offer'));
        node.append(extra);
      }
      return node;
    }
    const alt=button('Other vinyl',()=>openOther(row,t),'buy-action session-vinyl');
    alt.dataset.vinyl=i;
    alt.setAttribute('aria-label','Other vinyl for '+title);
    node.append(audio,heart,alt);
    shopping().then(view=>view?.badge(alt,row,t));
    return node;
  }
  function sessionRows(items) {
    $('#sessionRows').replaceChildren(...items.map((s,i)=>makeRow(songRecord(s),'session',i,[])));
  }
  function openDetail(row) {
    selected={row,url:null};
    if(!lookup.details.has(row.id))lookup.read(row.id).catch(()=>{}).finally(schedule);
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
      if(!lookup.ready(row) && !lookup.error(row) && !lookup.checking(row))
        detail.append(button('Find vinyl',()=>lookup.lookup(row),'go'));
      else detail.append(el('p',lookup.checking(row)?'Checking shops…':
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
    if(!tracks.length && !lookup.reading.has(row.id))detail.append(button('Retry tracklist',()=>lookup.read(row.id).catch(()=>{}).finally(schedule)));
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
        line.append(el('span','♥ '+t.title),button('Other vinyl',()=>openOther(row,t),'buy-action'));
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
  function switchTo(next) {
    if(sellers){page='session';showSellers(false);}
    page=next;revision='';query.value='';sheet.scrollTop=0;limit=40;
    for(const b of sheet.querySelectorAll('[data-library]'))b.setAttribute('aria-pressed',String(b.dataset.library===page));
    $('#sessionBody').hidden=page!=='session';$('#libraryBody').hidden=page==='session';
    $('#sessionTitle').textContent=page==='session'?'This session':'Shop locally';
    $('#sessionKicker').textContent='YOUR RECORDS';
    if(page!=='session'){
      paint();
      for(const row of rows())lookup.restore(row).catch(()=>{});
    }
  }
  async function runScan(force=false){
    if(scan){stopScan();paint();return;}
    const owner=getModel(),job={},source=lookup;
    const queue=rows();
    scan=job;paint();
    let failures=0;
    for(const row of queue){
      if(scan!==job||!sheet.open||owner!==getModel())return;
      if(!force && source.ready(row) && !source.error(row))continue;
      await source.lookup(row,force,force && row===queue[0]);
      if(source.error(row) && ++failures>=3)break;
    }
    if(scan===job){stopScan();paint();}
  };
  const refreshAll=()=>runScan(true),scanRemaining=()=>runScan(false);
  function paint() {
    if(page==='session')return;
    if(sellers){buying?.update();return;}
    const model=getModel(),term=query.value.trim().toLowerCase();
    const focused=results.contains(document.activeElement)?document.activeElement:null;
    const id=focused?.closest('[data-record]')?.dataset.record,cls=focused?.classList[0];
    const all=rows(),matches=[];
    let checked=0,errors=0,found=0;
    for(const row of all){
      if(lookup.ready(row))checked++;
      if(lookup.error(row))errors++;
      const offers=lookup.offers(row);
      if(offers.length)found++;
      const tracks=lookup.details.get(row.id)?.tracks||[];
      if(term && ![row.id,row.artist,row.title,row.catno,...row.likes.map(t=>t.line),
        ...tracks.map(t=>t.artist+' '+t.title),...offers.map(o=>o.shop+' '+o.title+' '+o.artist)].join(' ').toLowerCase().includes(term))continue;
      matches.push({row,offers});
    }
    intro.textContent=model.isGuest?'Session likes · Barcelona':'Session + Discogs wantlist';
    $('#scanControls').hidden=!all.length;
    scanButton.textContent=scan?'Pause checks':checked===all.length&&!errors?'Refresh all':checked?'Check remaining':'Check all once';
    if(!scan && checked===all.length && !errors && all.length)scanButton.onclick=refreshAll;
    else scanButton.onclick=scanRemaining;
    scanInfo.hidden=false;
    scanInfo.textContent=count(all.length)+' · '+checked+' checked · '+found+' found'+(errors?' · '+errors+' failed':'')+
      (model.health==='unknown'?' · Wantlist unavailable. Retry in Session.':model.health==='loading'?' · Loading wants…':'');
    query.hidden=!all.length;
    if(!scan && !focused && checked>0)
      matches.sort((a,b)=>Number(!!b.offers.length)-Number(!!a.offers.length));
    const frag=document.createDocumentFragment();
    if(!matches.length)frag.append(el('p',term?'No results for this search.':'Like a track to start looking for vinyl.','small'));
    if(model.isGuest)frag.append(button('Connect Discogs for your wantlist',connect,'shop-connect'));
    for(const [i,{row,offers}] of matches.slice(0,limit).entries())frag.append(makeRow(row,page,i,offers));
    if(matches.length>limit)frag.append(button('Show more',()=>{limit+=40;paint();}));
    results.replaceChildren(frag);
    if(id&&cls)results.querySelector('[data-record="'+id+'"] .'+cls)?.focus({preventScroll:true});
  }
  for(const b of sheet.querySelectorAll('[data-library]'))b.onclick=()=>switchTo(b.dataset.library);
  query.oninput=()=>{limit=40;paint();};
  return {sessionRows,detailsOpen:()=>detail.open||buying?.isOpen(),
    justLiked(song){
      if(song.conf!=='high'||!song.trackTitle)return;
      const row=songRecord(song);
      shopping().then(view=>view?.warm(row,row.likes[0]));
    },
    otherVinyl(song){const row=songRecord(song);openOther(row,row.likes[0]);},
    open(){switchTo('session');},
    refresh(){
      const model=getModel();
      if(model!==previous){
        buying?.dispose();buying=null;opening=null;
        previous=model;stopScan();detail.close();results.replaceChildren();switchTo('session');
        lookup=createLookup(loadRelease,schedule,storage);
      }
      if(page==='session'||!sheet.open)return;
      const sig=[model.health,model.revision,model.records?.size,model.pending.size,
        reviewItems().map(s=>[trackKey(s),isPlaying(s)])].join('/');
      if(revision!==sig){revision=sig;paint();}
    }};
}

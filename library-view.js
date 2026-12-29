import {likedNotes,trackKey} from './session.js';
import {flattenTracks,artistString} from './core.js';

const countRecords=n=>n+(n===1?' record':' records');
const $ = s=>document.querySelector(s);
const element = (tag,text,cls) => {
  const node=document.createElement(tag);
  if (text) node.textContent=text;
  if (cls) node.className=cls;
  return node;
};
function link(text,url) {
  const a=element('a',text+' ↗'); a.href=url; a.target='_blank'; a.rel='noopener noreferrer';
  return a;
}
function searchLinks(record,track) {
  const bar=element('div',null,'shop-links');
  const query=[track?.artist||record.artist,track?.title||record.title].filter(Boolean).join(' ');
  if(record.vinyl!==false) bar.append(link('Discogs','https://www.discogs.com/sell/release/'+record.id));
  if (query) {
    const q=encodeURIComponent(query);
    bar.append(link('All vinyl','https://www.discogs.com/sell/list?format=Vinyl&q='+q),
      link('Dancing Vinyl','https://dancingvinyl.com/catalog?status=in_stock&q='+q),
      link('Yoyaku','https://yoyaku.io/?s='+q+'&post_type=product'));
  }
  return bar;
}
function offerCard(o) {
  const a=link('',o.url); a.className='shop-offer';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(o.status) ? o.status : '';
  const status=o.status==='shop'?'Barcelona stock · confirm pickup':o.status==='listed'?'Barcelona seller · ask about pickup':date?'Ships from '+date:'Order online';
  const cuts=o.reasons.filter(r=>r.startsWith('Track · ') || (r.startsWith('Check mix · ') &&
    !o.reasons.includes(r.replace('Check mix · ','Track · '))));
  a.replaceChildren(element('strong',o.shop+'  ↗'),element('b','€'+Number(o.price).toFixed(2)),
    element('span',o.artist+' — '+o.title),element('small',cuts.join(' / ') || o.reasons[0]),
    element('small',status,'availability'));
  return a;
}

export function setupLibrary({getModel,reviewItems,loadRelease,connect}) {
  const sheet=$('#session'), results=$('#libraryRows'), query=$('#libraryQuery');
  let page='session', selection=null, inspectedId=null, stock=null, loading=false, failed=false, revision='';
  const checked=new Map();
  const button=(label,action)=>{
    const b=element('button',label,'pill');b.onclick=action;return b;
  };
  function records() {
    const model=getModel();
    const rows=new Map();
    if (!model.isGuest) for (const r of model.records.values()) {
      if (!r) continue;
      const tracks=likedNotes(r.notes).map(line=>{
        const parts=line.split(' · ');
        return {artist:parts[0]==='Video'?'':parts.at(-2),title:parts.at(-1),line};
      });
      rows.set(r.id,{...r,tracks});
    }
    if (page==='vinyl') for (const s of reviewItems()) {
      const id=s.wantedReleaseId || s.releaseId;
      if (!rows.has(id)) rows.set(id,{id,artist:s.artist,title:s.releaseTitle,year:s.year,catno:s.label?.split(' · ')[1],tracks:[]});
      const r=rows.get(id);
      const title=s.trackTitle||s.videoTitle;
      if (!r.tracks.some(t=>t.title===title)) r.tracks.push({artist:s.artist,title,line:[s.position,s.artist,title].filter(Boolean).join(' · ')});
    }
    return [...rows.values()];
  }
  function shopsFor(song) {
    selection=song;
    switchTo('vinyl',true);
  }
  async function getStock() {
    if (stock || loading) return;
    loading=true;failed=false;
    try { stock=await (await import('./vinyl.js')).loadIndex(); }
    catch { failed=true; }
    finally { loading=false;if (page==='vinyl') paint(); }
  }
  // A full scan can involve hundreds of calls. Start only on request, reuse
  // IndexedDB via loadRelease and pause as soon as the user leaves this view.
  let scan=null;
  const scanButton=$('#scanTracks'), scanInfo=$('#scanStatus');
  const stopScan=()=>{scan=null;};
  sheet.addEventListener('close',stopScan);
  function scanProgress(model) {
    const total=model.records.size;
    let done=0;
    for (const id of model.records.keys()) if (checked.has(id)) done++;
    scanButton.hidden=done===total;
    scanButton.textContent=scan?'Pause scan':done?'Scan remaining tracklists':'Scan all tracklists';
    scanInfo.textContent=done+' of '+total+' checked. '+(scan?'Keep this view open.':done===total?'Includes alternate releases and compilations.':'Large lists can take several minutes.');
  }
  async function checkTracks(row,model) {
    if (checked.has(row.id)) return;
    const rel=await loadRelease(row.id);
    if (!rel || rel.id!==row.id || !Array.isArray(rel.tracklist) || getModel()!==model) throw Error();
    const tracks=flattenTracks(rel.tracklist).map(t=>{
      const artist=artistString(t.artists)||artistString(rel.artists)||row.artist;
      return {title:t.title,artist,line:[artist,t.title].join(' · ')};
    });
    checked.set(row.id,tracks);
  }
  scanButton.onclick=async()=>{
    if(scan){stopScan();paint();return;}
    const model=getModel(),job={};
    scan=job;
    scanProgress(model);
    let count=0, failedReads=0;
    for(const row of model.records.values()) {
      if(!row || checked.has(row.id)) continue;
      try { await checkTracks(row,model); }
      catch { failedReads++; }
      if(scan!==job || !sheet.open || getModel()!==model) return;
      scanProgress(model);
      if(failedReads>=3) break;
      if(++count%20===0 && sheet.scrollTop<30 && !query.value) paint();
    }
    stopScan();paint();
    if(failedReads) scanInfo.textContent+=' Some lookups failed. Retry to finish.';
  };
  function switchTo(next,single=false) {
    stopScan();
    if (!single) selection=null;
    inspectedId=null;
    page=next; revision=''; query.value=''; sheet.scrollTop=0;
    query.placeholder=page==='vinyl'?'Search artist, track, shop or ID':'Search artist, track, title or ID';
    for(const b of sheet.querySelectorAll('[data-library]')) b.setAttribute('aria-pressed',String(b.dataset.library===page));
    $('#sessionBody').hidden=page!=='session'; $('#libraryBody').hidden=page==='session';
    $('#sessionTitle').textContent=page==='session'?'This session':page==='wants'?'Wantlist':'Find vinyl';
    $('#sessionKicker').textContent=page==='vinyl'?'BARCELONA & ONLINE':'THE RECORDS YOU FOUND';
    if (page==='vinyl') getStock();
    paint();
  }
  function paint() {
    if (page==='session') return;
    const model=getModel(), shopping=page==='vinyl';
    const intro=$('#libraryIntro');
    const canScan=shopping && stock && !selection && inspectedId===null && !model.isGuest && model.health==='ready' && model.records.size;
    $('#scanControls').hidden=!canScan;
    if(canScan) scanProgress(model);
    results.replaceChildren();
    query.hidden=inspectedId!==null || !!selection || (model.isGuest && !shopping);
    if (!shopping && model.isGuest) {
      intro.textContent='Connect to see your full Discogs wantlist. You can already look for vinyl using your guest likes.';
      results.append(button('Connect Discogs',connect));return;
    }
    if (!shopping && model.health!=='ready') {
      intro.textContent=model.health==='loading'?'Refreshing your wantlist…':'Refresh your wantlist in Session to try again.';
      return;
    }
    let rows=records();
    if (inspectedId!==null) {
      rows=rows.filter(r=>r.id===inspectedId);
      results.append(button('← Wantlist',()=>switchTo('wants')));
    } else if (selection) {
      const s=selection;
      const track={artist:s.artist,title:s.trackTitle||s.videoTitle};
      rows=[{id:s.releaseId,artist:s.artist,title:s.releaseTitle,catno:s.label?.split(' · ')[1],tracks:[{...track,line:track.title}]}];
      results.append(button('← All vinyl matches',()=>switchTo('vinyl')));
    }
    const term=query.value.trim().toLowerCase();
    const matches=[];
    for (const row of rows) {
      // Keep a single-track search scoped to the heart, even after a full scan.
      const tracks=selection ? row.tracks : [...row.tracks,...(checked.get(row.id)||[])];
      const offers=shopping && stock ? stock.find(row,tracks) : [];
      if (term && ![row.id,row.artist,row.title,row.catno,...tracks.map(t=>t.line),...offers.map(o=>[o.shop,o.title,o.artist].join(' '))].join(' ').toLowerCase().includes(term)) continue;
      if (shopping && !selection && inspectedId===null && stock && !offers.length && !term) continue;
      matches.push({row,offers});
    }
    if (shopping) {
      intro.textContent=loading?'Checking Barcelona listings…':failed?'Couldn’t load the shop snapshot. Use the direct searches below.':
        'Listings from '+stock.date+' · '+countRecords(matches.filter(m=>m.offers.length).length)+' with listings. Confirm stock, format and pickup with the shop.';
      if (failed) results.append(button('Retry shop lookup',()=>{getStock();paint();}));
      if (!matches.length && !loading) results.append(element('p','No matches yet. Search for a release or check its tracks from Wantlist.','small'));
      if (loading && !selection) return;
    } else intro.textContent=countRecords(matches.length)+' · Open a record to check other pressings and compilations.';
    for (const {row,offers} of matches) {
      const node=element('article',null,'wanted-row');
      node.append(element('strong',row.title||'Release #'+row.id),element('span',[row.artist,row.year,row.catno].filter(Boolean).join(' · ')));
      for (const track of row.tracks) node.append(element('p','♥ '+track.line,'liked-line'));
      if (shopping) {
        for(const offer of offers) node.append(offerCard(offer));
        if (!offers.length && (selection || inspectedId!==null) && !loading && !failed) node.append(element('p','No verified listing in the snapshot. Try a shop search.','small'));
        if (row.tracks.length>1) {
          for (const track of row.tracks) node.append(element('small','Search for '+track.title),searchLinks(row,track));
        } else node.append(searchLinks(row,row.tracks[0]));
      } else {
        const inspect=button('Check vinyl & tracks',async()=>{
          inspect.disabled=true;inspect.textContent='Checking tracks…';
          try {
            await checkTracks(row,model);
            if (!inspect.isConnected || getModel()!==model || !sheet.open) return;
            switchTo('vinyl');
            inspectedId=row.id;paint();
          } catch { inspect.disabled=false;inspect.textContent='Retry track lookup'; }
        });
        node.append(inspect,searchLinks(row));
      }
      results.append(node);
    }
  }
  for(const b of sheet.querySelectorAll('[data-library]')) b.onclick=()=>switchTo(b.dataset.library);
  query.oninput=paint;
  let previous;
  return {shopsFor,open:()=>switchTo('session'),refresh(){
    const model=getModel();
    if (model!==previous) {previous=model;selection=null;checked.clear();switchTo('session');}
    if (page==='session' || !sheet.open) return;
    const sig=[model.health,model.revision,model.records?.size,reviewItems().map(trackKey)].join('/');
    if (revision!==sig) {revision=sig;paint();}
  }};
}

// Matching stays on the device. A title alone (especially on a compilation) is not evidence.
export const key = value => String(value || '').toLowerCase().normalize('NFKD')
  .replace(/[\u0300-\u036f]/g,'').replace(/ø/g,'o').replace(/ß/g,'ss').replace(/[^a-z0-9]/g,'');
const artistKey = name => key(String(name || '').replace(/\s+\(\d+\)/g,''));
const base = title => key(String(title || '').split(/[[(]/)[0]);
const meaningful = value => value.length >= 4 && !['untitled','track','intro','outro','originalmix','interlude','instrumental','unknown'].includes(value);
const named = name => name.length >= 2 && !['various','variousartists','unknownartist','va'].includes(name);
const words = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const contains = (text,part) => (' '+text+' ').includes(' '+part+' ');

function add(map,k,value) {
  if (!k) return;
  if (!map.has(k)) map.set(k,[]);
  map.get(k).push(value);
}
export function createIndex() {
  const ids = new Map(), catalogues = new Map(), titles = new Map(), trackWords = new Map();
  function ingest(rows) {
    for (const [shop,id,release,artist,title,sku,price,status,tracks] of rows) {
      if (!Number.isSafeInteger(id) || id<=0 || !(price>0)) continue;
      const offer = {shop,artist,title,sku,price,status,release,tracks,
        url:shop==='Dancing Vinyl' ? 'https://dancingvinyl.com/item/'+id : 'https://www.discogs.com/sell/item/'+id};
      if (release) add(ids,release,offer);
      if (key(sku).length>=4 && key(sku)!=='none') add(catalogues,key(sku),offer);
      add(titles,key(title),offer);
      for (const track of tracks) {
        const text = words(track);
        const entry = {offer,text,track};
        for (const word of new Set(text.split(' '))) if (word.length>1) add(trackWords,word,entry);
      }
    }
  }
  function find(record,tracks=[],{likes=[],complete=false}={}) {
    const results = new Map();
    function hit(offer,reason,rank) {
      const row = results.get(offer.url);
      if (!row) results.set(offer.url,{...offer,reasons:[reason],rank});
      else {
        row.rank = Math.min(row.rank,rank);
        if (!row.reasons.includes(reason)) row.reasons.push(reason);
      }
    }
    for (const offer of ids.get(record.id)||[]) hit(offer,'Same Discogs release',0);
    const artist = artistKey(record.artist), title = key(record.title);
    for (const offer of catalogues.get(key(record.catno))||[]) {
      const other = artistKey(offer.artist);
      if ((title && key(offer.title)===title) || (named(artist) && named(other) &&
          (artist===other || (other.length>=5 && artist.startsWith(other))))) hit(offer,'Catalogue match · check edition',1);
    }
    if (named(artist) && meaningful(title)) {
      for (const offer of titles.get(title)||[]) if (artist===artistKey(offer.artist)) hit(offer,'Same artist and title',2);
    }
    for (const song of [...likes,...tracks]) {
      const a = artistKey(song.artist), t = words(String(song.title||'').split(/[[(]/)[0].replace(/\boriginal (mix|version)\b/ig,''));
      if (song.uncertain) continue;
      if (!named(a) || !meaningful(base(song.title))) continue;
      const tokens = t.split(' ').filter(x=>x.length>1);
      if (!tokens.length) continue;
      const rare = tokens.sort((l,r)=>(trackWords.get(l)?.length||0)-(trackWords.get(r)?.length||0))[0];
      for (const {offer,text,track} of trackWords.get(rare)||[]) {
        if (!contains(text,t)) continue;
        const sameArtist = artistKey(offer.artist)===a || text.startsWith(words(String(song.artist).replace(/\s+\(\d+\)/g,''))+' ');
        if (!sameArtist) continue;
        const exact = sameCut(song,track,offer.artist);
        hit(offer,exact ? 'Track · '+track : 'Check mix · '+track,exact?1:3);
      }
    }
    return [...results.values()].map(offer=>scoreOffer(offer,record,tracks,likes,complete)).sort(compareOffers);
  }
  return {ingest,find};
}

// Each offer track can cover at most one original position. Keep the mix/version
// in the comparison. A base-title match is a lead only, never a verified cut.
const cutKey = title => key(String(title||'').replace(/\b(?:original mix|original version)\b/ig,''));
function sameCut(song,other,artist) {
  if (!song || song.uncertain) return false;
  const a=artistKey(song.artist), title=cutKey(song.title);
  if (!named(a) || !title || ['untitled','unknown'].includes(title)) return false;
  if (typeof other==='string') {
    const t=cutKey(other);
    return (artistKey(artist)===a && t===title) || t===a+title;
  }
  return !other.uncertain && artistKey(other.artist)===a && cutKey(other.title)===title;
}
export function scoreOffer(offer,record,tracks,likes,complete) {
  const exact=offer.release===record.id && !!record.id;
  const cuts=offer.tracks || [], used=new Set();
  const matches=tracks.map(t=>{
    if (exact) return true;
    if (!cuts.length || !named(artistKey(t.artist)) || !cutKey(t.title)) return null;
    const i=cuts.findIndex((c,n)=>!used.has(n) && sameCut(t,c,offer.artist));
    if(i<0) return false;
    used.add(i);return true;
  });
  const liked=likes.map(song=>{
    if(song.uncertain)return false;
    // A liked track may have been attached to an already-wanted alternate pressing.
    if(exact)return (!song.song || song.song.releaseId===record.id) || tracks.some(c=>sameCut(song,c,record.artist));
    return cuts.some(c=>sameCut(song,c,offer.artist));
  });
  const likedCount=liked.filter(Boolean).length;
  const count=matches.filter(Boolean).length;
  const known=complete && tracks.length>0 && !matches.includes(null);
  // A different mix, or an unverified catalogue/artist hit, must not look exact.
  const percent=exact?100:known && count ? (count===tracks.length ? 100 : Math.min(99,Math.round(100*count/tracks.length))) : null;
  return {...offer,exact,percent,count,total:complete?tracks.length:0,matches,liked,likedCount};
}
export function compareOffers(a,b) {
  return b.likedCount-a.likedCount || Number(b.exact)-Number(a.exact) ||
    (b.percent??-1)-(a.percent??-1) || Number(b.status==='shop')-Number(a.status==='shop') ||
    a.rank-b.rank || a.price-b.price;
}

// A route contains only fingerprints and page numbers. Collisions can cause
// an extra fetch, but all matches are verified against the actual offer below.
export const PAGES=64, ROUTES=16;
export function fingerprint(value) {
  let hash=2166136261;
  for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
  return (hash>>>0)>>>6;
}
export function lookupKeys(record,tracks=[]) {
  const keys=new Set();
  if(record.id)keys.add('id:'+record.id);
  const sku=key(record.catno),a=artistKey(record.artist),title=key(record.title);
  if(sku.length>=4 && sku!=='none')keys.add('cat:'+sku);
  if(named(a) && meaningful(title))keys.add('title:'+a+'/'+title);
  for(const t of tracks) {
    const artist=artistKey(t.artist);
    if(!t.uncertain && named(artist))keys.add('tracks:'+artist);
  }
  return keys;
}
export function listingKeys(row){
  const [,,id,artist,title,catno,,,tracks]=row;
  const keys=lookupKeys({id,artist,title,catno},tracks.length?[{artist}]:[]);
  for(const raw of tracks){
    // A track-level credit can identify a compilation even if the sleeve says Various.
    const parts=raw.split(/\s+[-–—:/|]\s+|:\s+/);
    if(parts.length>1){
      for(let i=1;i<parts.length;i++){
        const prefix=artistKey(parts.slice(0,i).join(' '));
        if(named(prefix))keys.add('tracks:'+prefix);
      }
    }else if(!named(artistKey(artist))){
      const tokens=words(raw).split(' ');
      for(let i=1;i<tokens.length && i<=5;i++){
        const prefix=tokens.slice(0,i).join('');
        if(named(prefix))keys.add('tracks:'+prefix);
      }
    }
  }
  return keys;
}

const local='./stock/v2/';
const feed='https://raw.githubusercontent.com/clau5/crate-swipe-dev/stock-snapshots/stock/v2/';
async function json(path,file,version=''){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),path===local?8000:3500);
  try{
    // Private previews require their own sign-in cookie. Never forward it to a public feed.
    const response=await fetch(path+file+(version?'?v='+version:''),{
      credentials:path===local?'same-origin':'omit',referrerPolicy:'no-referrer',
      signal:controller.signal,cache:version?'force-cache':'no-cache'
    });
    if(!response.ok)throw Error('Inventory HTTP '+response.status);
    return await response.json();
  }finally{clearTimeout(timer);}
}
async function manifest(path){
  const data=await json(path,'lookup.json');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(data.date)||!/^\w{8,20}$/.test(data.version)
    ||data.pages?.length!==PAGES||data.routes?.length!==ROUTES||!(data.count>0))throw Error('Invalid inventory');
  return data;
}
function makeStore(path,meta){
  const pages=new Map(),routes=new Map(),queue=[];
  let active=0;
  function pump(){
    while(active<4 && queue.length){
      const {load,resolve,reject}=queue.shift();active++;
      load().then(resolve,reject).finally(()=>{active--;pump();});
    }
  }
  function part(cache,id,kind){
    if(cache.has(id))return cache.get(id);
    const load=async()=>{
      const data=await json(path,kind+'-'+id+'.json',meta.version);
      if(kind==='route'){
        const packed=atob(data);
        if(packed.length!==meta.routes[id]*4)throw Error('Invalid route');
        const view=new DataView(Uint8Array.from(packed,c=>c.charCodeAt(0)).buffer);
        return Uint32Array.from({length:meta.routes[id]},(_,i)=>view.getUint32(i*4));
      }
      if(!Array.isArray(data)||data.length!==meta.pages[id])throw Error('Incomplete inventory page');
      const index=createIndex();
      index.ingest(data);
      return index;
    };
    const pending=new Promise((resolve,reject)=>{queue.push({load,resolve,reject});pump();});
    cache.set(id,pending);
    pending.catch(()=>cache.delete(id));
    return pending;
  }
  async function search(record,tracks,{likes=[],complete=false}={}){
    const hits=new Set();
    const keys=lookupKeys(record,[...likes,...tracks]);
    await Promise.all([...keys].map(async name=>{
      const hash=fingerprint(name),first=hash*PAGES;
      const route=await part(routes,hash%ROUTES,'route');
      let lo=0,hi=route.length;
      while(lo<hi){const mid=(lo+hi)>>>1;if(route[mid]<first)lo=mid+1;else hi=mid;}
      while(lo<route.length && route[lo]<first+PAGES)hits.add(route[lo++]-first);
    }));
    const found=await Promise.all([...hits].map(async id=>{
      const idx=await part(pages,id,'page');
      return idx.find(record,tracks,{likes,complete});
    }));
    return found.flat().sort(compareOffers);
  }
  return {date:meta.date,search};
}
export async function loadIndex(){
  // Always start with this deployment. A missing or slow publisher cannot hold up a like.
  const bundled=makeStore(local,await manifest(local));
  let current=bundled;
  const refresh=async()=>{
    if(['localhost','127.0.0.1','[::1]'].includes(location.hostname)
      ||bundled.date>=new Date().toISOString().slice(0,10))return false;
    try{
      const meta=await manifest(feed);
      if(meta.date>current.date){current=makeStore(feed,meta);return true;}
    }catch{ /* Keep the co-located inventory. */ }
    return false;
  };
  return {get date(){return current.date;},refresh,scoreOffer,compareOffers,
    async search(...args){
      const snapshot=current;
      try{return {offers:await snapshot.search(...args),date:snapshot.date};}
      catch(error){
        if(snapshot===bundled)throw error;
        current=bundled;
        return {offers:await bundled.search(...args),date:bundled.date};
      }
    }};
}

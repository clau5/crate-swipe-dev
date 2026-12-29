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

// The scheduled publisher writes public data only. Local tests never call it.
const feed='https://raw.githubusercontent.com/clau5/crate-swipe-dev/stock-snapshots/stock/';
export async function loadIndex() {
  const local=await manifest('./stock/');
  if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
    try {
      const current=await manifest(feed,2200);
      if (current.date>local.date) return await readIndex(feed,current);
    } catch { /* The bundled snapshot is always available as a fallback. */ }
  }
  return readIndex('./stock/',local);
}
async function manifest(path,timeout=10000) {
  const response = await fetch(path+'index.json',{signal:AbortSignal.timeout(timeout),referrerPolicy:'no-referrer',credentials:'omit',cache:'no-cache'});
  if (!response.ok) throw Error('Shop index unavailable');
  const data=await response.json();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !Array.isArray(data.files) || !data.files.length || data.files.length>64) throw Error('Invalid inventory');
  return data;
}
async function readIndex(path,{date,files,count}) {
  let loaded=0;
  const index = createIndex();
  for (const file of files) {
    if (!/^offers-\d+\.json\.gz$/.test(file)) throw Error('Invalid shop file');
    const page = await fetch(path+file+'?v='+date,{signal:AbortSignal.timeout(15000),referrerPolicy:'no-referrer',credentials:'omit'});
    if (!page.ok) throw Error('Stock unavailable');
    const blob = await page.blob();
    const [byte] = new Uint8Array(await blob.slice(0,1).arrayBuffer());
    const body = byte===31 ? blob.stream().pipeThrough(new DecompressionStream('gzip')) : blob;
    const rows=await new Response(body).json();
    loaded+=rows.length;
    index.ingest(rows);
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  if (count && loaded!==count) throw Error('Incomplete inventory');
  return {date,find:index.find,scoreOffer,compareOffers};
}

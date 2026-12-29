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
      const offer = {shop,artist,title,sku,price,status,
        url:shop==='Dancing Vinyl' ? 'https://dancingvinyl.com/item/'+id : 'https://www.discogs.com/sell/item/'+id};
      add(ids,release,offer);
      if (key(sku).length>=4 && key(sku)!=='none') add(catalogues,key(sku),offer);
      add(titles,key(title),offer);
      for (const track of tracks) {
        const text = words(track);
        const entry = {offer,text,track};
        for (const word of new Set(text.split(' '))) if (word.length>1) add(trackWords,word,entry);
      }
    }
  }
  function find(record,tracks=[]) {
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
    for (const song of tracks) {
      const a = artistKey(song.artist), t = words(String(song.title||'').split(/[[(]/)[0]);
      if (!named(a) || !meaningful(base(song.title))) continue;
      const tokens = t.split(' ').filter(x=>x.length>1);
      if (!tokens.length) continue;
      const rare = tokens.sort((l,r)=>(trackWords.get(l)?.length||0)-(trackWords.get(r)?.length||0))[0];
      for (const {offer,text,track} of trackWords.get(rare)||[]) {
        if (!contains(text,t)) continue;
        const sameArtist = artistKey(offer.artist)===a || contains(text,words(song.artist)) ||
          (a.length>=4 && key(track).startsWith(a));
        if (!sameArtist) continue;
        const exact = key(song.title)===key(track) || a+key(song.title)===key(track);
        hit(offer,exact ? 'Track · '+track : 'Check mix · '+track,exact?1:3);
      }
    }
    return [...results.values()].sort((a,b)=>Number(b.status==='shop')-Number(a.status==='shop') || a.rank-b.rank || a.price-b.price);
  }
  return {ingest,find};
}

let pending;
export function loadIndex() {
  return pending ||= readIndex().catch(error=>{pending=null;throw error;});
}
async function readIndex() {
  const response = await fetch('./stock/index.json',{signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw Error('Shop index unavailable');
  const {date,files} = await response.json();
  const index = createIndex();
  for (const file of files) {
    if (!/^offers-\d+\.json\.gz$/.test(file)) throw Error('Invalid shop file');
    const page = await fetch('./stock/'+file,{signal:AbortSignal.timeout(15000)});
    if (!page.ok) throw Error('Stock unavailable');
    const blob = await page.blob();
    const [byte] = new Uint8Array(await blob.slice(0,1).arrayBuffer());
    const body = byte===31 ? blob.stream().pipeThrough(new DecompressionStream('gzip')) : blob;
    index.ingest(await new Response(body).json());
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  return {date,find:index.find};
}

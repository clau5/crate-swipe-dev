import {artistString,flattenTracks} from './core.js';
import {likedNotes,noteFor} from './session.js';

function fromNote(line) {
  const parts=line.split(' · ');
  return {line,title:parts.at(-1),artist:parts.at(-2),position:parts.length>2?parts[0]:'',
    uncertain:parts[0]==='Video'};
}

export function songRecord(s) {
  const line=likedNotes(noteFor(s))[0];
  const like={line,title:s.conf==='high'&&s.trackTitle?s.trackTitle:s.videoTitle||s.trackTitle||s.vid,
    artist:s.artist,position:s.position,uncertain:s.conf!=='high'||!s.trackTitle};
  return {id:s.releaseId,title:s.releaseTitle,artist:s.artist,catno:s.label?.split(' · ')[1],
    year:s.year,cover:s.thumb||s.cover,vinyl:true,likes:[{...like,song:s}]};
}

// Keep one row per wanted pressing, even with multiple likes. Session itself
// stays track-specific. Link existing notes back to their playable session item.
export function records(model,items,includeLocal) {
  const rows=new Map();
  if (!model.isGuest) for(const r of model.records.values()) {
    if (r) rows.set(r.id,{...r,likes:likedNotes(r.notes).map(fromNote)});
  }
  for(const s of items) {
    const item=songRecord(s),id=s.wantedReleaseId||s.releaseId;
    if(!rows.has(id) && includeLocal) rows.set(id,{...item,id});
    const row=rows.get(id);
    if(!row) continue;
    row.cover ||= item.cover;
    const like=item.likes[0], found=row.likes.find(t=>t.line===like.line);
    if(found) Object.assign(found,like);
    else row.likes.push(like);
  }
  return [...rows.values()];
}

export function createLookup(loadRelease,changed) {
  const details=new Map(), reading=new Map(), cache=new Map();
  let index, pending, failed=false, checkedAt=0;
  function refresh() {cache.clear();changed();}
  async function stock() {
    if(pending) return pending;
    if(index && Date.now()-checkedAt<3600000) return;
    failed=false;
    pending=import('./vinyl.js').then(m=>m.loadIndex()).then(data=>{
      index=data;checkedAt=Date.now();
    }).catch(()=>{failed=true;}).finally(()=>{pending=null;refresh();});
    return pending;
  }
  async function read(id) {
    if (details.has(id)) return details.get(id);
    if (reading.has(id)) return reading.get(id);
    if (!Number.isSafeInteger(id)||id<1) throw Error('Invalid release');
    const task=loadRelease(id).then(rel=>{
      if(rel?.id!==id || !Array.isArray(rel.tracklist)) throw Error('No tracklist');
      const tracks=flattenTracks(rel.tracklist).map(t=>({
        title:t.title,position:t.position,artist:artistString(t.artists)||artistString(rel.artists)
      }));
      if(!tracks.length)throw Error('Empty tracklist');
      const value={rel,tracks};
      details.set(id,value);cache.clear();
      return value;
    }).finally(()=>reading.delete(id));
    reading.set(id,task);
    return task;
  }
  function offers(row) {
    if(!index) return [];
    const key=JSON.stringify([row.id,row.title,row.artist,row.catno,row.likes.map(l=>l.line)]);
    if(cache.has(key)) return cache.get(key);
    const tracks=details.get(row.id)?.tracks||[];
    const complete=tracks.length>0;
    const results=index.find(row,tracks,{likes:row.likes,complete}).map(o=>{
      const other=details.get(o.release);
      if(!o.exact && other?.tracks.length) {
        return index.scoreOffer({...o,tracks:other.tracks},row,tracks,row.likes,complete);
      }
      return o;
    }).filter(o=>{
      // Avoid showing another cut on the same record as a hit on the selected track.
      if(!row.likes.length || o.exact || o.likedCount || !o.tracks.length)return true;
      return o.reasons.some(r=>r.startsWith('Check mix') || r.startsWith('Catalogue') || r==='Same artist and title');
    }).sort(index.compareOffers);
    cache.set(key,results);
    return results;
  }
  // Resolve only actual leads. Never crawl the wantlist on a single like.
  async function lookup(row) {
    await Promise.all([stock(),read(row.id).catch(()=>{})]);
    const candidates=offers(row).filter(o=>o.release && !o.exact && !o.tracks.length);
    for(const id of [...new Set(candidates.map(o=>o.release))].slice(0,3)) {
      try {await read(id);} catch { /* Leave unverified pressings unscored. */ }
    }
    changed();
  }
  return {read,stock,lookup,offers,details,reading,get date(){return index?.date;},
    get failed(){return failed;},get loading(){return !!pending&&!index;}};
}

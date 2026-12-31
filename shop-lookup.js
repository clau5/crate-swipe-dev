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

export function createLookup(loadRelease,changed,storage) {
  const details=new Map(), reading=new Map(), cache=new Map();
  let index,pending,failed=false,checkedAt=0;
  const identity=row=>JSON.stringify([row.id,row.title,row.artist,row.catno,row.likes.map(l=>l.line)]);
  const entry=row=>cache.get(identity(row));
  async function stock(force=false){
    if(pending)return pending;
    if(index && !force && Date.now()-checkedAt<3600000)return index;
    failed=false;
    pending=(async()=>{
      index ||= await (await import('./vinyl.js')).loadIndex();
      await index.refresh();
      checkedAt=Date.now();
      return index;
    })().catch(()=>{failed=true;}).finally(()=>{pending=null;changed();});
    return pending;
  }
  async function read(id,priority=0) {
    if (details.has(id)) return details.get(id);
    if (reading.has(id)) return reading.get(id);
    if (!Number.isSafeInteger(id)||id<1) throw Error('Invalid release');
    const task=loadRelease(id,priority).then(rel=>{
      if(rel?.id!==id || !Array.isArray(rel.tracklist)) throw Error('No tracklist');
      const tracks=flattenTracks(rel.tracklist).map(t=>({
        title:t.title,position:t.position,artist:artistString(t.artists)||artistString(rel.artists)
      }));
      if(!tracks.length)throw Error('Empty tracklist');
      const value={rel,tracks};
      details.set(id,value);
      return value;
    }).finally(()=>reading.delete(id));
    reading.set(id,task);
    return task;
  }
  // Views never parse an inventory. Each query has its own pending, ready or
  // retry state. Loading a tracklist invalidates only that record's search.
  function prepare(row,retry=false){
    const key=identity(row),info=details.get(row.id),existing=cache.get(key);
    if(existing && existing.info===info && !(existing.error && retry))return existing.task;
    if(failed && !retry)return Promise.resolve();
    const state={row,info,pending:true,offers:existing?.offers||[],date:existing?.date};
    cache.set(key,state);
    state.task=stock().then(async store=>{
      if(!store)throw Error('Missing shop directory');
      const tracks=info?.tracks||[];
      const data=await store.search(row,tracks,{likes:row.likes,complete:!!tracks.length});
      state.offers=data.offers;state.date=data.date;
    }).catch(()=>{state.error=true;}).finally(()=>{
      state.pending=false;
      if(cache.get(key)===state)changed();
    });
    return state.task;
  }
  function offers(row){
    const state=entry(row);
    if(!state)return [];
    // The row may render while the directory is loading or offline.
    if(state.saved || !index || !state.offers.length)return state.offers;
    const tracks=state.info?.tracks||[];
    return state.offers.map(o=>{
      const other=details.get(o.release);
      if(!o.exact && other?.tracks.length) {
        return index.scoreOffer({...o,tracks:other.tracks},row,tracks,row.likes,!!tracks.length);
      }
      return o;
    }).filter(o=>{
      if(!row.likes.length || o.exact || o.likedCount || !o.tracks.length)return true;
      return o.reasons.some(r=>r.startsWith('Check mix') || r.startsWith('Catalogue') || r==='Same artist and title');
    }).sort(index.compareOffers);
  }
  const jobs=new Map(),restored=new Set();
  const keyFor=row=>'shop-v3:'+identity(row);
  async function restore(row){
    const key=identity(row);
    if(!storage || restored.has(key) || cache.has(key))return;
    restored.add(key);
    const saved=(await storage.get(keyFor(row)))?.v;
    if(!saved || cache.has(key) || !Array.isArray(saved.offers))return;
    if(saved.info)details.set(row.id,saved.info);
    cache.set(key,{...saved,row,saved:true});changed();
  }
  async function check(row,force,updateIndex){
    const key=identity(row);
    const original=read(row.id).catch(()=>{});
    const old=cache.get(key);
    if(force||old?.saved){
      await stock(updateIndex);
      cache.delete(key);
    }
    const initial=prepare(row,true);
    await original;
    if(entry(row)?.info!==details.get(row.id))await prepare(row,true);
    else await initial;
    const candidates=offers(row).filter(o=>o.release && !o.exact && !o.tracks.length);
    for(const id of [...new Set(candidates.map(o=>o.release))].slice(0,3)){
      try{await read(id);}catch{ /* Unverified pressings remain unscored. */ }
    }
    const state=entry(row);
    if(state && !state.error){
      state.time=Date.now();
      if(storage)storage.put(keyFor(row),{time:state.time,date:state.date,offers:offers(row),info:state.info}).catch(()=>{});
    }else if(old?.time && state){
      Object.assign(state,{saved:true,offers:old.offers,date:old.date,time:old.time});
    }
  }
  function lookup(row,force=false,updateIndex=force){
    const key=identity(row);
    if(jobs.has(key))return jobs.get(key);
    const job=check(row,force,updateIndex).finally(()=>{jobs.delete(key);changed();});
    jobs.set(key,job);changed();return job;
  }
  return {read,stock,prepare,lookup,restore,offers,details,reading,
    ready:row=>!!entry(row)?.time,
    checking:row=>jobs.has(identity(row))||!!entry(row)?.pending,
    error:row=>!!entry(row)?.error,
    checked:row=>entry(row)?.date || index?.date,
    time:row=>entry(row)?.time,
    get date(){return index?.date;},get failed(){return failed;},get loading(){return !!pending&&!index;}};
}

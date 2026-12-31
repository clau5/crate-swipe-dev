// Public catalogue reads only. A marketplace floor is never a seller offer.
const idOK = id => Number.isSafeInteger(id) && id > 0;
const normal = value => String(value||'').normalize('NFKD').toLowerCase()
  .replace(/\p{M}/gu,'').replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,'');
const artist = name => normal(String(name||'').replace(/\s+\(\d+\)/g,''));
const title = name => normal(String(name||'').replace(/\boriginal (?:mix|version)\b/gi,''));
export const cutId = cut => [artist(cut.artist),title(cut.title)].join('/');
export const searchable = cut => !cut.uncertain && artist(cut.artist) && title(cut.title)
  && !['va','various','variousartists','unknown','unknownartist'].includes(artist(cut.artist))
  && !['untitled','unknown'].includes(title(cut.title));
export function edition(cut,{rel,tracks}) {
  if(!searchable(cut) || !idOK(rel.id) || !rel.formats?.some(f=>f.name==='Vinyl')
    || rel.formats.some(f=>!['Vinyl','Box Set','All Media'].includes(f.name)))return null;
  const match=tracks.find(t=>cutId(t)===cutId(cut) && !t.uncertain);
  if(!match)return null;
  const tags=rel.formats.flatMap(f=>f.descriptions||[]);
  const kind=tags.includes('Compilation')?'Compilation':tags.includes('Reissue')?'Reissue':tags.includes('Repress')?'Repress':'Vinyl';
  return {id:rel.id,title:rel.title,artist:rel.artists?.map(a=>a.anv||a.name).join(', '),
    year:rel.year||'',country:rel.country,kind,position:match.position,catno:rel.labels?.[0]?.catno};
}

export function createCatalogue({get,read,storage,changed,isCurrent=()=>true}) {
  const states=new Map(),prices=new Map(),pending=new Map();
  const key=(cut,id)=>'editions-1:'+id+':'+cutId(cut);
  const recent=(time,ttl)=>time>0 && Date.now()-time<ttl;
  async function restore(cut,id){
    const k=key(cut,id);
    if(states.has(k))return states.get(k);
    const saved=await storage?.get(k).catch(()=>null);
    if(!states.has(k)){
      const data=recent(saved?.t,86400000)?saved.v:null;
      states.set(k,data || {choices:[],ids:[],page:0,more:true,checked:0});
    }
    return states.get(k);
  }
  async function search(cut,id,{more=false,refresh=false,background=false}={}){
    if(!searchable(cut) || !idOK(id))return;
    const k=key(cut,id);
    if(pending.has(k))return pending.get(k);
    const run=async()=>{
      const state=await restore(cut,id);
      if(!isCurrent() || (!more && !refresh && state.page && !state.error))return;
      state.loading=true;state.error=false;changed();
      const old=state.choices;
      try{
        if(refresh){state.page=0;state.ids=[];state.more=true;state.checked=0;}
        if(!state.ids.length && state.more){
          // Broad text includes track credits on Various Artists compilations.
          const page=state.page+1;
          const query=new URLSearchParams({type:'release',format:'Vinyl',track:cut.title,
            q:cut.artist,per_page:'40',page:String(page)});
          const data=await get('/database/search?'+query,background?0:2);
          if(!Array.isArray(data?.results))throw Error('Missing results');
          const seen=new Set([id,...state.choices.map(e=>e.id)]);
          const candidates=data.results.filter(r=>r.type==='release' && idOK(r.id) &&
            (!r.format || r.format.includes('Vinyl')) && !seen.has(r.id));
          // Inspect different releases early instead of exhausting one master first.
          const masters=new Set(),first=[],rest=[];
          for(const r of candidates){
            if(seen.has(r.id))continue;
            seen.add(r.id);
            const group=r.master_id||normal(r.title)||r.id;
            (masters.has(group)?rest:first).push(r.id);masters.add(group);
          }
          state.ids=[...first,...rest];
          state.page=page;state.more=page<(data.pagination?.pages||1) && page<100;
        }
        const budget=background?3:6;
        for(let i=0;i<budget && state.ids.length && isCurrent();i++){
          const candidate=state.ids[0];
          let info;
          try{info=await read(candidate,background?0:2);}
          catch(e){if(e?.status!==404)throw e;}
          if(!isCurrent())return;
          state.ids.shift();state.checked++;
          const match=info && edition(cut,info);
          if(match && !state.choices.some(e=>e.id===match.id)){
            state.choices=[...state.choices,match];changed();
          }
        }
        if(isCurrent()){
          const {choices,ids,page,more,checked}=state;
          storage?.put(k,{choices,ids,page,more,checked}).catch(()=>{});
        }
      }catch{state.error=true;if(!state.choices.length)state.choices=old;}
      finally{state.loading=false;changed();}
    };
    const job=run().finally(()=>pending.delete(k));pending.set(k,job);
    return job;
  }
  async function price(id,force=false){
    if(!idOK(id))return;
    const last=prices.get(id);
    if(last?.loading || (!force && recent(last?.time,30*60e3)))return;
    const state={loading:true};prices.set(id,state);
    try{
      const data=await get('/marketplace/stats/'+id+'?curr_abbr=EUR',2);
      if(!data || !('num_for_sale' in data))throw Error('No price data');
      const p=data.lowest_price;
      if(p?.currency==='EUR' && Number(p.value)>0 && Number(data.num_for_sale)>0)
        state.cents=Math.round(Number(p.value)*100);
      else if(data.num_for_sale>0)state.unknown=true;
      else state.none=true;
    }catch{state.unknown=true;}
    finally{state.loading=false;state.time=Date.now();changed();}
  }
  return {search,restore,price,prices,state:(cut,id)=>states.get(key(cut,id))};
}

export const sellerNames={'nut_records':'NUT Records',djbrucelee:'Rhythm Control',biteitrecords:'Bite It',
  dailyrecords:'Daily Records','pentagram.musicstore':'Pentagram',ultralocal:'Ultra-Local'};
export function username(value){
  const name=value.trim().replace(/^@/,'').replace(/^https:\/\/(?:www\.)?discogs\.com\/(?:seller|user)\/([^/?#]+)(?:[/?#].*)?$/i,'$1');
  return /^[a-z0-9][a-z0-9_.-]{0,49}$/i.test(name)?name.toLowerCase():'';
}
export function inventoryPage(data,name,page){
  if(!name || username(name)!==name || !Array.isArray(data?.listings) || data.pagination?.page!==page ||
     !Number.isInteger(data.pagination.pages))throw Error('Incomplete inventory');
  const offers=[];
  for(const listing of data.listings){
    const {release:r,price:p,id}=listing;
    if(listing.seller?.username?.toLowerCase()!==name || listing.status!=='For Sale' ||
      !idOK(id) || !idOK(r?.id) || !(p?.value>0) || !/^[A-Z]{3}$/.test(p.currency))continue;
    if(!/\b(?:vinyl|LP)\b|\d+"/i.test(r.format) || /\b(?:CD|CDR|Cassette|DVD|Tape|File)\b/i.test(r.format))continue;
    offers.push({shop:sellerNames[name]||'@'+name,release:r.id,title:r.title,artist:r.artist,
      currency:p.currency,price:Number(p.value),condition:listing.condition,
      url:'https://www.discogs.com/sell/item/'+id});
  }
  return {offers,pages:data.pagination.pages};
}

// One want per source release, with independent coverage for each liked cut.
// A single compilation may cover several wants. A listing is paid for once.
export function targets(rows,choices,exactOnly=false){
  const ids=new Map(),goals=new Map();
  function add(id,goal){
    if(!idOK(id))return;
    if(!ids.has(id))ids.set(id,new Map());
    ids.get(id).set(goal.key,goal);
  }
  for(const row of rows){
    const likes=row.likes.length?row.likes:[null];
    for(const [i,t] of likes.entries()){
      const goal={key:row.id+':'+i,want:row.id,track:!!t && !!searchable(t),label:t?.title||row.title};
      goals.set(goal.key,goal);
      const original=t?.song?.releaseId||row.id;
      if(row.vinyl!==false||original!==row.id)add(original,goal);
      if(exactOnly || !goal.track)continue;
      for(const alt of choices(t,original)||[])add(alt.id,goal);
    }
  }
  return {ids,goals};
}
function choose(items){
  // Collapse duplicate copies before solving the smallest-priced cover.
  const offers=new Map();
  for(const item of items){
    const k=[...item.hits.keys()].sort().join('|');
    if(!offers.has(k)||offers.get(k).cents>item.cents)offers.set(k,item);
  }
  const pool=[...offers.values()],all=new Set(pool.flatMap(o=>[...o.hits.keys()]));
  if(pool.every(o=>o.hits.size===1))return pool;
  if(all.size<=12 && pool.length<=80){
    const bits=new Map([...all].map((k,i)=>[k,1<<i]));
    const best=new Map([[0,{cost:0,picks:[]}]]);
    for(const item of pool){
      let mask=0;for(const k of item.hits.keys())mask|=bits.get(k);
      for(const [have,basket] of [...best]){
        const next=have|mask,prev=best.get(next),cost=basket.cost+item.cents;
        if(!prev || cost<prev.cost || (cost===prev.cost && basket.picks.length+1<prev.picks.length))
          best.set(next,{cost,picks:[...basket.picks,item]});
      }
    }
    return best.get((1<<all.size)-1).picks;
  }
  // Bound work for large wantlists. Eliminate redundant selections at the end.
  const picked=[];
  while(all.size){
    let best,score=Infinity;
    for(const o of pool){
      let n=0;for(const k of o.hits.keys())if(all.has(k))n++;
      if(n && o.cents/n<score){best=o;score=o.cents/n;}
    }
    picked.push(best);for(const k of best.hits.keys())all.delete(k);
  }
  const uses=new Map();
  for(const item of picked)for(const k of item.hits.keys())uses.set(k,(uses.get(k)||0)+1);
  return picked.sort((a,b)=>b.cents-a.cents).filter(o=>{
    if([...o.hits.keys()].some(k=>uses.get(k)===1))return true;
    for(const k of o.hits.keys())uses.set(k,uses.get(k)-1);
    return false;
  });
}
export function rankSellers(target,offers,exactOnly=false){
  const groups=new Map();
  for(const o of offers){
    const hits=new Map(target.ids.get(o.release));
    if(!exactOnly && o.row){
      const ids=o.liked||[];
      for(let i=0;i<ids.length;i++){
        const key=o.row.id+':'+i,goal=target.goals.get(key);
        if(ids[i] && goal?.track)hits.set(key,goal);
      }
      if(!o.row.likes.length && o.percent===100 && o.total>0){
        const goal=target.goals.get(o.row.id+':0');
        if(goal)hits.set(goal.key,goal);
      }
    }
    if(!hits.size || !Number.isFinite(o.price) || o.price<=0)continue;
    const currency=o.currency||'EUR',key=o.shop+'|'+currency;
    if(!groups.has(key))groups.set(key,{key,shop:o.shop,currency,items:new Map()});
    const group=groups.get(key);
    if(!group.items.has(o.url))group.items.set(o.url,{...o,cents:Math.round(o.price*100),hits:new Map()});
    const item=group.items.get(o.url);
    for(const [k,v] of hits)item.hits.set(k,v);
  }
  return [...groups.values()].map(g=>{
    const picks=choose([...g.items.values()]);
    const goals=new Map(picks.flatMap(o=>[...o.hits]));
    const wants=new Set([...goals.values()].map(h=>h.want)).size;
    return {key:g.key,shop:g.shop,currency:g.currency,picks,wants,
      tracks:[...goals.values()].filter(h=>h.track).length,cents:picks.reduce((n,o)=>n+o.cents,0)};
  }).sort((a,b)=>b.wants-a.wants || b.tracks-a.tracks ||
    (a.currency===b.currency?a.cents-b.cents:0) || a.shop.localeCompare(b.shop));
}

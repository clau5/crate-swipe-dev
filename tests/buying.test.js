import test from 'node:test';
import assert from 'node:assert/strict';
import {edition,createCatalogue,inventoryPage,username,targets,rankSellers} from '../buying.js';
import {CatalogueClient} from '../catalogue-client.js';
import {createLookup} from '../shop-lookup.js';

const one={artist:'Geoff White',title:'Tried and True'},two={artist:'Geoff White',title:'Second thoughts'};
const various={rel:{id:42,title:'City Volume 2',artists:[{name:'Various'}],year:2025,
  formats:[{name:'Vinyl',descriptions:['Compilation']}]},tracks:[{...one,title:'Tried & True (Original Mix)',position:'C1'}]};
const rows=[{id:1,title:'Source 1',likes:[one,two]},{id:2,title:'Source 2',likes:[]},{id:3,title:'Source 3',likes:[{...one,title:'Third'}]}];
const alt=cut=>cut===two?[]:[{id:42}];
const offer=(shop,release,price,id=release)=>({shop,release,price,url:shop+'/'+id,title:'Release '+release});

test('same recording on a compilation requires a track credit, correct mix and vinyl-only format',()=>{
  const result=edition(one,various);
  assert.deepEqual([result.kind,result.position,result.id],['Compilation','C1',42]);
  for(const cut of [{...one,uncertain:true},{...one,title:one.title+' (Dub)'},{...one,artist:'Someone Else'},{...one,artist:'Various'}])
    assert.equal(edition(cut,various),null);
  for(const formats of [[],[{name:'CD'}],[{name:'CD'},{name:'Vinyl'}]])
    assert.equal(edition(one,{...various,rel:{...various.rel,formats}}),null);
});
test('catalogue coalesces likes, diversifies masters, verifies releases, caches and pages on demand',async()=>{
  const calls=[],checks=[],saved=new Map();
  const storage={get:async k=>saved.get(k),put:async(k,v)=>saved.set(k,{t:Date.now(),v})};
  const get=async path=>{
    calls.push(path);
    const q=new URL(path,'https://api.discogs.com').searchParams;
    assert.equal(q.get('track'),one.title);assert.equal(q.get('format'),'Vinyl');assert.equal(q.get('q'),one.artist);
    return {results:[1,14,15,16,42,19,21].map(id=>({id,type:'release',master_id:id<42?1:2})),pagination:{pages:1}};
  };
  const read=async id=>{checks.push(id);return id===42?various:{...various,tracks:[two]};};
  const options={get,read,storage,changed:()=>{}};
  const client=createCatalogue(options);
  await Promise.all([client.search(one,1,{background:true}),client.search(one,1)]);
  assert.deepEqual(checks,[14,42,15]);assert.equal(calls.length,1);
  assert.equal(client.state(one,1).choices.length,1);
  const next=createCatalogue(options);
  await next.search(one,1);assert.equal(calls.length,1);
  await next.search(one,1,{more:true});
  assert.deepEqual(checks,[14,42,15,16,19,21]);assert.equal(calls.length,1);
  await next.search({...one,uncertain:true},2);assert.equal(calls.length,1);
});
test('price floors reject missing stock and other currencies, retry missing quotes and reuse successful checks',async()=>{
  let calls=0;
  const get=async path=>{
    assert.match(path,/^\/marketplace\/stats\/\d+\?curr_abbr=EUR$/);calls++;
    if(calls===1)return {lowest_price:{currency:'USD',value:1},num_for_sale:5};
    if(calls===2)return {num_for_sale:null,lowest_price:null};
    return {lowest_price:{currency:'EUR',value:9.99},num_for_sale:2};
  };
  const c=createCatalogue({get,changed:()=>{}});
  await c.price(10);await c.price(20);assert.equal(c.prices.get(10).unknown,true);assert.equal(c.prices.get(20).none,true);
  await c.price(10,true);await c.price(10);assert.equal(c.prices.get(10).cents,999);assert.equal(calls,3);
});
test('failed verification is retryable without losing a verified release',async()=>{
  let retry=false;
  const client=createCatalogue({get:async()=>({results:[42,43].map(id=>({id,type:'release'}))}),changed:()=>{},
    read:async id=>{if(id===43&&!retry)throw Error('offline');return {...various,rel:{...various.rel,id}};}});
  await client.search(one,1);assert.equal(client.state(one,1).choices.length,1);
  assert.equal(client.state(one,1).error,true);retry=true;await client.search(one,1);
  assert.equal(client.state(one,1).choices.length,2);
});
test('ranking counts source wants, covers multiple likes, picks one copy per listing and pays once for compilations',()=>{
  const stock=[offer('A',1,21),offer('A',1,9.95,101),offer('A',42,4),offer('A',2,5),
    offer('B',1,1),offer('B',1,1,100),offer('C',42,4),offer('A',42,4)];
  const groups=rankSellers(targets(rows,alt),stock);
  assert.deepEqual(groups.map(g=>[g.shop,g.wants,g.tracks,g.picks.length,g.cents]),[
    ['A',3,3,3,1895],['C',2,2,1,400],['B',1,2,1,100]]);
  const exact=rankSellers(targets(rows,alt,true),stock,true);
  assert.deepEqual(exact.map(g=>[g.shop,g.wants,g.cents]),[['A',2,1495],['B',1,100]]);
});
test('cheaper copies, multi-track EPs, uncertain hits, shipping currencies and exact-only mode',()=>{
  const a={...offer('A',0,4,50),row:rows[0],liked:[false,true]};
  const b={...offer('A',0,6,56),row:rows[0],liked:[true,false]};
  const c=offer('A',1,8.5);
  const noise={...a,url:'test',liked:[false,false],percent:null};
  const t=targets(rows,()=>[]);
  assert.equal(rankSellers(t,[a,b,c,noise])[0].cents,850);
  assert.equal(rankSellers(t,[a,b,noise],true).length,0);
  assert.equal(rankSellers(t,[a,b,{...c,currency:'USD'}]).length,2);
  assert.equal(rankSellers(t,[{...a,row:rows[1],liked:[],percent:20,total:5}]).length,0);
});
test('aliases for other pressings must not assume a wantlist pressing contains the actual liked cut',()=>{
  const record={...rows[0],likes:[{...one,song:{releaseId:123}}]};
  const t=targets([record],()=>[]);
  assert.equal(t.ids.has(1),false);assert.equal(t.ids.has(123),true);
  assert.equal(rankSellers(t,[offer('A',1,1)]).length,0);
});
test('seller reader validates inventory, owner, format, positive amounts, currency and paging',async()=>{
  const entry={id:50,status:'For Sale',price:{value:12,currency:'EUR'},seller:{username:'Example'},
    release:{id:1,title:'City',format:'12", EP'}};
  const data={pagination:{page:1,pages:6},listings:[entry,{...entry,status:'Sold'},
    {...entry,release:{...entry.release,format:'CD'}},{...entry,seller:{username:'someone'}},{...entry,price:{value:0,currency:'EUR'}}]};
  const page=inventoryPage(data,'example',1);
  assert.equal(page.pages,6);assert.equal(page.offers.length,1);assert.equal(page.offers[0].url,'https://www.discogs.com/sell/item/50');
  assert.throws(()=>inventoryPage(data,'example',2));
  assert.equal(username('https://www.discogs.com/seller/Example/profile'),'example');
  assert.equal(username('@Example'),'example');assert.equal(username('https://example.com/seller/test'),'');
  const publicClient=new CatalogueClient('',{client:{get:async path=>path}});
  for(const path of ['/users/name/inventory?status=For%20Sale&per_page=100&page=3','/marketplace/stats/55?curr_abbr=EUR'])
    assert.equal(await publicClient.get(path),path);
  for(const path of ['/marketplace/stats/55?curr_abbr=EUR&token=x','/users/name/inventory?status=Draft','/users/../inventory?status=For%20Sale&per_page=100&page=1'])
    await assert.rejects(publicClient.get(path));
});
test('real bundled inventory produces an order from real release IDs without release requests',async t=>{
  const {readFileSync}=await import('node:fs');
  globalThis.location={hostname:'localhost'};t.after(()=>delete globalThis.location);
  const read=file=>JSON.parse(readFileSync(new URL('../stock/v2/'+file,import.meta.url)));
  const files=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const f=url.split('/').at(-1).split('?')[0];files.push(f);return Response.json(read(f));
  });
  const inventory=read('page-0.json').filter(r=>r[2]);
  const shop=inventory[0][0];
  const ids=[...new Set(inventory.filter(r=>r[0]===shop).map(r=>r[2]))].slice(0,3);
  assert.equal(ids.length,3);
  const wants=ids.map(id=>({id,likes:[]}));
  const lookup=createLookup(async()=>{assert.fail('unnecessary release read');},()=>{});
  const store=await lookup.stock(),offers=[];
  for(const row of wants)offers.push(...(await store.search(row,[])).offers);
  const best=rankSellers(targets(wants,()=>[]),offers)[0];
  assert.equal(best.wants,3);assert.equal(best.picks.length,3);
  assert.ok(files.filter(x=>x.startsWith('page-')).length<8);
});

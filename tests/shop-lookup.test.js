import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadIndex} from '../vinyl.js';
import {partition} from '../scripts/route-stock.mjs';
import {createLookup,songRecord,records} from '../shop-lookup.js';
import {songs,releases} from './fixture.js';

test('a shop row can render before the first directory loads and after a failed fetch',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('offline',{status:503}));
  const row=songRecord(songs[0]);
  const lookup=createLookup(async id=>releases.get(id),()=>{});
  const job=lookup.lookup(row);
  assert.equal(lookup.checking(row),true);
  assert.deepEqual(lookup.offers(row),[]);
  await job;
  assert.equal(lookup.checking(row),false);
  assert.equal(lookup.error(row),true);
  assert.deepEqual(lookup.offers(row),[]);
});

test('private local requests, external feed isolation, corrupt snapshot fallback and deduplication',async t=>{
  globalThis.location={hostname:'preview.example'};
  t.after(()=>delete globalThis.location);
  let state='unreachable',requests=[];
  const remote=partition([['NUT Records',101,999,'Geoff White','Checks And Balances','MORRIS5',12,'listed',[]]],'2027-01-03');
  const local=partition([['NUT Records',102,1001,'Geoff White','Checks And Balances','MORRIS5',20,'listed',[]]],'2020-12-29');
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push(url);
    const bundled=url.startsWith('./stock/');
    assert.equal(options.credentials,bundled?'same-origin':'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    if(!bundled && state==='unreachable')throw Error('offline');
    const file=url.split('?')[0].split('/').at(-1);
    if(!bundled && state==='corrupt' && file.startsWith('page-'))return new Response('bad feed');
    return Response.json((bundled?local:remote)[file]);
  });
  for(state of ['unreachable','corrupt']){
    const data=await loadIndex();
    await data.refresh();
    const got=await data.search({id:1001,artist:'Geoff White',title:'Checks And Balances'},[]);
    assert.equal(got.date,'2020-12-29');assert.equal(got.offers[0].percent,100);
  }
  state='available';requests=[];
  const reads=[];
  const lookup=createLookup(async id=>{
    reads.push(id);
    return id===999?{...releases.get(1001),id:999}:releases.get(id);
  },()=>{});
  await lookup.stock();await new Promise(r=>setImmediate(r));
  const row=songRecord(songs[0]);
  await Promise.all([lookup.lookup(row),lookup.lookup(row)]);
  assert.equal(lookup.date,'2027-01-03');
  assert.equal(lookup.offers(row)[0].percent,100);
  assert.deepEqual(reads,[1001,999]);
  assert.equal(requests.length,new Set(requests).size);
});
test('a failed page can be retried without losing unrelated results',async t=>{
  const sample=partition([['Dancing Vinyl',12,0,'Geoff White','Another pressing','TEST',18,'shop',['Tried and true']]],'2026-12-29');
  globalThis.location={hostname:'localhost'};t.after(()=>delete globalThis.location);
  let fail=true;
  t.mock.method(globalThis,'fetch',async url=>{
    const f=url.split('?')[0].split('/').at(-1);
    if(fail&&f.startsWith('page-'))return new Response('denied',{status:403});
    return Response.json(sample[f]);
  });
  const lookup=createLookup(async id=>releases.get(id),()=>{});
  const row=songRecord(songs[0]),other=songRecord(songs[2]);
  await lookup.lookup(row);
  assert.ok(lookup.error(row));
  await lookup.lookup(other);
  assert.ok(!lookup.error(other));
  fail=false;
  await lookup.lookup(row);
  assert.ok(!lookup.error(row));
  assert.equal(lookup.offers(row)[0].percent,50);
});
test('a like only requests relevant pages and every page agrees with the manifest',async t=>{
  globalThis.location={hostname:'localhost'};t.after(()=>delete globalThis.location);
  const read=file=>JSON.parse(readFileSync(new URL('../stock/v2/'+file,import.meta.url)));
  const meta=read('lookup.json');
  assert.equal(meta.count,meta.pages.reduce((a,b)=>a+b,0));
  const files=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const file=url.split('?')[0].split('/').at(-1);
    files.push(file);
    return Response.json(read(file));
  });
  const index=await loadIndex();
  const found=await index.search({id:0,artist:'The Quest',title:'Flytrap',catno:'MYTH001'},[
    {artist:'The Quest',title:'Flytrap'},{artist:'The Quest',title:'Avenue D'}
  ],{likes:[{artist:'The Quest',title:'Flytrap'}],complete:true});
  assert.ok(files.filter(f=>f.startsWith('page-')).length<8);
  if(found.offers.some(o=>o.title==='Tidal Tales EP'))assert.equal(found.offers.find(o=>o.title==='Tidal Tales EP').percent,50);
  for(const [i,n] of meta.pages.entries())assert.equal(read('page-'+i+'.json').length,n);
  for(const [i,n] of meta.routes.entries())assert.equal(Buffer.from(read('route-'+i+'.json'),'base64').length,n*4);
});
test('two likes remain individually playable under one wanted record',()=>{
  const second={...songs[0],trackTitle:'Second thoughts',position:'B1',vid:'eeeeeeeeeee'};
  const rows=records({isGuest:true},[songs[0],second],true);
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].likes.map(t=>t.song),[songs[0],second]);
});

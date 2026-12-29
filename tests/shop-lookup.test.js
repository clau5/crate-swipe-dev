import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {loadIndex} from '../vinyl.js';
import {createLookup,songRecord,records} from '../shop-lookup.js';
import {songs,releases} from './fixture.js';

test('new stock, fallback and candidate tracklists stay independent of saved accounts',async t=>{
  globalThis.location={hostname:'preview.example'};
  t.after(()=>delete globalThis.location);
  let state='unreachable',requests=0;
  const remote=[['NUT Records',101,999,'Geoff White','Checks And Balances','MORRIS5',12,'listed',[]]];
  const local=[['NUT Records',102,1001,'Geoff White','Checks And Balances','MORRIS5',20,'listed',[]]];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests++;
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    const bundled=url.startsWith('./stock/');
    if(!bundled && state==='unreachable')throw Error('offline');
    if(url.endsWith('/index.json'))return Response.json({
      date:bundled?'2026-12-29':'2027-01-03',count:1,files:['offers-0.json.gz']
    });
    if(!bundled && state==='corrupt')return new Response('bad feed');
    return new Response(gzipSync(JSON.stringify(bundled?local:remote)));
  });
  for(state of ['unreachable','corrupt']){
    const data=await loadIndex();
    assert.equal(data.date,'2026-12-29');
    assert.equal(data.find({id:1001})[0].percent,100);
  }
  state='available';requests=0;
  const reads=[];
  const lookup=createLookup(async id=>{
    reads.push(id);
    return id===999?{...releases.get(1001),id:999}:releases.get(id);
  },()=>{});
  const row=songRecord(songs[0]);
  await Promise.all([lookup.lookup(row),lookup.lookup(row)]);
  assert.equal(lookup.date,'2027-01-03');
  assert.equal(lookup.offers(row)[0].percent,100);
  assert.deepEqual(reads,[1001,999]);
  assert.equal(requests,3);
});

test('two likes remain individually playable under one wanted record',()=>{
  const second={...songs[0],trackTitle:'Second thoughts',position:'B1',vid:'eeeeeeeeeee'};
  const rows=records({isGuest:true},[songs[0],second],true);
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].likes.map(t=>t.song),[songs[0],second]);
});

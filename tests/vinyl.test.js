import test from 'node:test';
import assert from 'node:assert/strict';
import {createIndex} from '../vinyl.js';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

const record={id:88,artist:'DJ Café (2)',title:'Original EP',catno:'AB-001'};
const tracks=[{artist:'DJ Café',title:'Future Dreams'}];
test('artist and song match on a compilation, partial titles and unrelated cuts stay out',()=>{
  const idx=createIndex();
  idx.ingest([
    ['Dancing Vinyl',1,0,'Various','Compilation','LP02',15,'shop',['DJ Cafe - Future Dreams']],
    ['Dancing Vinyl',2,0,'Other','Lookalike','LP03',12,'order',['Future Dreams']],
    ['Dancing Vinyl',3,0,'DJ Cafe','Unrelated','LP04',17,'shop',['Future Dreamscape']],
    ['Dancing Vinyl',4,0,'DJ Cafe','Reissue','LP05',16,'shop',['Future Dreams (Dub)']]
  ]);
  assert.deepEqual(idx.find(record),[]);
  const rows=idx.find(record,tracks);
  assert.equal(rows.length,2);
  assert.match(rows[0].reasons[0],/^Track ·/);
  assert.match(rows[1].reasons[0],/^Check mix/);
});
test('match by Discogs ID, combine duplicate evidence and reject catalogue number collisions',()=>{
  const idx=createIndex();
  idx.ingest([
    ['Example',1001,88,'DJ Cafe','Original EP','AB001',25,'listed',[]],
    ['Example',1002,66,'Unrelated','Other','AB001',2,'listed',[]],
    ['Example',1003,12,'DJ Cafe','Original EP','XYZ',10,'listed',[]],
    ['Example',1004,11,'DJ Cafe','Original EP','XYZ',0,'listed',[]]
  ]);
  const rows=idx.find(record);
  assert.equal(rows.length,2);
  assert.equal(rows[0].url,'https://www.discogs.com/sell/item/1001');
  assert.equal(rows[0].reasons.length,3);
  assert.equal(rows[1].reasons[0],'Same artist and title');
});
test('all compressed inventory files load and match the dated manifest count',()=>{
  const read=file=>readFileSync(new URL('../stock/'+file,import.meta.url));
  const manifest=JSON.parse(read('index.json'));
  assert.match(manifest.date,/^\d{4}-\d{2}-\d{2}$/);
  let count=0;
  for (const file of manifest.files) {
    const rows=JSON.parse(gunzipSync(read(file)));
    count+=rows.length;
    for (const row of rows) {
      assert.equal(row.length,9);assert.ok(row[1]>0 && row[6]>0 && Array.isArray(row[8]));
    }
  }
  assert.equal(count,manifest.count);
});

const album=Array.from({length:10},(_,i)=>({artist:'DJ Café',title:'Night signal '+(i+1),position:'A'+(i+1)}));
const offer=(id,tracks,artist='DJ Cafe')=>['Dancing Vinyl',id,0,artist,'A different year','DIFF'+id,20,'shop',tracks];
test('a release ID or all original tracks get 100%, even in a different order with extra cuts',()=>{
  const idx=createIndex();
  idx.ingest([['NUT Records',333,88,'DJ Cafe','Original EP','AB001',26,'listed',[]],
    offer(2,['Bonus cut',...album.map(t=>t.title+' (Original Mix)').reverse()])]);
  const rows=idx.find(record,album,{likes:[album[0]],complete:true});
  assert.deepEqual(rows.map(o=>[o.exact,o.percent,o.count,o.likedCount]),[[true,100,10,1],[false,100,10,1]]);
  assert.equal(idx.find(record)[0].percent,100);
});
test('one and two of ten score 10% and 20%, ahead of a 90% match without the liked track',()=>{
  const idx=createIndex();
  idx.ingest([offer(1,album.slice(1).map(t=>t.title)),offer(2,[album[0].title]),
    offer(3,[album[0].title,album[9].title,album[9].title])]);
  const rows=idx.find(record,album,{likes:[album[0]],complete:true});
  assert.deepEqual(rows.map(o=>[o.percent,o.likedCount]),[[20,1],[10,1],[90,0]]);
  assert.equal(rows[1].matches[1],false);
});
test('the same listing position never counts twice and a missing denominator stays unknown',()=>{
  const idx=createIndex();idx.ingest([offer(12,['Future Dreams'])]);
  const partial=idx.find(record,[...tracks,...tracks],{complete:true});
  assert.equal(partial[0].percent,50);
  const unknown=idx.find(record,[],{likes:tracks});
  assert.equal(unknown[0].percent,null);assert.equal(unknown[0].likedCount,1);
});
test('a dub or similarly named track by another artist never earns coverage',()=>{
  const idx=createIndex();idx.ingest([offer(22,['Future Dreams (Dub)']),offer(23,['Future Dreams'],'Different DJ')]);
  const rows=idx.find(record,tracks,{complete:true,likes:tracks});
  assert.equal(rows.length,1);assert.equal(rows[0].percent,null);assert.equal(rows[0].likedCount,0);
  assert.match(rows[0].reasons[0],/^Check mix/);
});
test('Discogs disambiguation suffixes and compilation credits resolve to the right artist',()=>{
  const idx=createIndex();idx.ingest([offer(44,['DJ Cafe - Future Dreams'],'Various')]);
  const list=[{artist:'DJ Café (2)',title:'Future Dreams'}];
  assert.equal(idx.find(record,list,{complete:true,likes:list})[0].percent,100);
});

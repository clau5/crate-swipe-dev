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

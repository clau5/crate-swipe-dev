import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseRows,nextSlot,swipeAxis,swipeStep,recentWith} from '../listening.js';
import {songs,releases} from './fixture.js';
import {Explorer,searchLanes,strictMatch} from '../core.js';
import {createLookup,songRecord} from '../shop-lookup.js';
const rel=releases.get(1001),a=songs[0],b=songs[1];
test('order by tracklist, skip duplicate, blocked, and non-embeddable videos',()=>{
  const [v,w]=rel.videos;
  const rows=releaseRows({...rel,tracklist:[...rel.tracklist,{title:'Unavailable',position:'B2'}],
    videos:[w,v,w,{...w,embed:false}]},a);
  assert.deepEqual(rows.map(r=>r.song?.vid),[a.vid,'eeeeeeeeeee',undefined]);
  assert.equal(releaseRows(rel,a,id=>id==='eeeeeeeeeee')[1].song,null);
});
test('recent list is device-local, unique and capped, no account fields',()=>{
  let items=[];
  for(let i=0;i<30;i++)items=recentWith(items,{...a,releaseId:i,sync:{test:true},wantedReleaseId:1});
  assert.equal(items.length,20);
  assert.equal(items[0].releaseId,29);
  assert.equal(items[0].sync,undefined);
  assert.equal(recentWith(items,items[0]).length,20);
});
test('direction locks and queue moves from anchor even after unlike',()=>{
  assert.equal(swipeAxis(51,17),'x');assert.equal(swipeAxis(-20,-105),'y');
  assert.equal(swipeAxis(12,13),'');assert.equal(swipeAxis(6,0),'');
  assert.equal(nextSlot(songs,0,1,s=>s===b),1);
  assert.equal(nextSlot(songs,3,-1,s=>s===a),0);
});
test('short flicks advance once, slow drags need more travel and diagonals wait',()=>{
  assert.equal(swipeAxis(-8,2),'x');
  assert.equal(swipeAxis(4,-8),'y');
  assert.equal(swipeAxis(63,-60),'');
  assert.equal(swipeStep('',63,-60,90),0);
  for(const sign of [-1,1]){
    assert.equal(swipeStep('x',sign*11,0,100),0);
    assert.equal(swipeStep('x',sign*12,0,100),-sign);
    assert.equal(swipeStep('x',sign*17,0,300),0);
    assert.equal(swipeStep('x',sign*18,sign*200,300),-sign);
    assert.equal(swipeStep('x',sign*300,0,150),-sign);
    assert.equal(swipeStep('y',sign*160,sign*29,100),0);
    assert.equal(swipeStep('y',sign*160,sign*30,100),-sign);
    assert.equal(swipeStep('y',sign*160,sign*41,300),0);
    assert.equal(swipeStep('y',sign*160,sign*42,300),-sign);
  }
});
test('strict filters keep crossovers, mixing combines all pairings',()=>{
  const o={genres:['Electronic','Jazz'],styles:['Experimental','Tech House']};
  assert.equal(new Set(searchLanes(o).map(p=>JSON.stringify(p))).size,4);
  o.styleMode='all';
  assert.equal(strictMatch(o,{styles:['Tech House']}),false);
  assert.equal(strictMatch(o,{styles:['experimental','Tech House']}),true);
  assert.equal(searchLanes(o).length,2);
});
test('mix interleaves distinct records, using vinyl, label and year in each search',async()=>{
  const received=[],calls=[];
  const api={get:async path=>{
    if(path.startsWith('/database')){
      const q=new URL(path,'https://test.invalid').searchParams;
      calls.push(q.get('style'));
      assert.equal(q.get('label'),'Example');assert.equal(q.get('year'),'1995');assert.equal(q.get('format'),'Vinyl');
      const ids=q.get('style')==='House'?[1001,1003]:[1002,1004];
      return {pagination:{pages:1,items:2},results:ids.map(id=>({id,type:'release'}))};
    }
    return releases.get(Number(path.split('/').pop()));
  }};
  await new Explorer(api,{styles:['House','Experimental'],years:[1995],label:'Example',onSongs:s=>received.push(s[0].releaseId%2)}).run();
  assert.deepEqual(calls,['House','Experimental']);
  assert.deepEqual(received,[1,0,1,0]);
});
test('stored shop checks can be reopened offline, changed likes require a new check',async t=>{
  const cache=new Map(),storage={get:async k=>({v:cache.get(k)}),put:async(k,v)=>cache.set(k,v)};
  const {readFileSync}=await import('node:fs');
  globalThis.location={hostname:'localhost'};t.after(()=>delete globalThis.location);
  let count=0;t.mock.method(globalThis,'fetch',async path=>{count++;return Response.json(JSON.parse(readFileSync(path.split('?')[0],'utf8')));});
  const make=()=>createLookup(async()=>rel,()=>{},storage),row=songRecord(a);
  const old=make();await old.restore(row);assert.equal(count,0);
  await old.lookup(row);const n=count;assert.ok(n>0);
  const fresh=make();await fresh.restore(row);assert.ok(fresh.ready(row));assert.equal(count,n);
  row.likes.push({line:'Another cut'});await fresh.restore(row);assert.equal(fresh.ready(row),false);assert.equal(count,n);
});

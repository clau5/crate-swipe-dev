import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {gzipSync} from 'node:zlib';
import {songs} from './fixture.js';

const base = (process.env.BASE_URL || 'http://127.0.0.1:4173').replace(/\/$/,'')+'/';
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname)) throw Error('Local tests only');
const browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch({executablePath:process.env.CHROME_PATH || undefined});
const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
const errors=[],inventory=[];
p.setDefaultTimeout(10000);
p.on('pageerror',e=>errors.push(e.message));
let resume;
const stalled=new Promise(resolve=>{resume=resolve;});
await p.route('**/*',async r=>{
  const url=r.request().url();
  if (url.endsWith('/config.js')) return r.fulfill({contentType:'text/javascript',body:'export const sharedCatalogueToken="test";'});
  if(url.startsWith(base+'stock/')) {
    inventory.push(url);
    if(url.endsWith('/index.json'))return r.fulfill({json:{date:'2026-12-29',count:1,files:['offers-0.json.gz']}});
    assert.equal(new URL(url).pathname,'/stock/offers-0.json.gz');
    return r.fulfill({body:gzipSync(JSON.stringify([
      ['Dancing Vinyl',12,0,'Geoff White','The Summer EP','TT08',16.9,'shop',['Second thoughts']]
    ]))});
  }
  if(url.startsWith(base)) return r.continue();
  await stalled;
  await r.abort().catch(()=>{});
});
try {
  await p.goto(base+'?fixture=1');
  await p.waitForFunction(()=>window.crateFixture?.playing.song);
  await p.locator('.card .release-meta').first().tap();
  await p.locator('[data-track="1"]').tap();
  assert.equal(inventory.length,0);
  await p.locator('#releaseLike').tap();
  await p.waitForFunction(()=>window.crateFixture.model.session.items.length===1);
  assert.match(await p.evaluate(()=>window.crateFixture.api.calls.find(c=>c.method==='PUT').payload.notes),/B1 .*Second thoughts/i);
  await p.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.includes('/stock/offers-0')));
  assert.equal(inventory.length,2);
  await p.locator('#closeRelease').tap();
  console.log('PASS release heart follows the selected track');
  await p.evaluate(()=>document.querySelector('#pA').classList.add('unlock'));
  await p.locator('#sessionButton').tap();
  assert.equal(await p.locator('#sound').isVisible(),false);
  assert.equal(await p.locator('#pA').evaluate(el=>el.inert && getComputedStyle(el).pointerEvents==='none'),true);
  const seek=await p.locator('#seek').boundingBox();
  assert.ok(seek.height>=60);
  for (const [ratio,y] of [[.73,3],[.23,seek.height-3]]) {
    await p.touchscreen.tap(seek.x+seek.width*ratio,seek.y+y);
    const time=await p.evaluate(()=>window.crateFixture.players[0].time);
    assert.ok(Math.abs(time/229-ratio)<.015, 'Seek time '+time);
  }
  console.log('PASS no feed controls over session, top and bottom of the touch slider both seek');
  // The marker should never drift from the rail, including near either end.
  for (const fraction of [0,10/229,.5,.96,1]) {
    await p.locator('#seek').fill(String(Math.round(fraction*1000)));
    const [bar,fill,dot]=await Promise.all(['.seek-track','#seekFill','#seekDot'].map(s=>p.locator(s).boundingBox()));
    assert.ok(Math.abs(dot.x+dot.width/2-(fill.x+fill.width))<.1);
    assert.ok(Math.abs(dot.y+dot.height/2-(bar.y+bar.height/2))<.1);
    assert.ok(Math.abs(seek.y+seek.height/2-(bar.y+bar.height/2))<.1);
    assert.ok(Math.abs(dot.x+dot.width/2-(bar.x+bar.width*fraction))<.5);
  }
  console.log('PASS scrubber marker, touch area and progress fill stay aligned from start to finish');
  const session=p.locator('#sessionRows .find-row'),row=p.locator('#libraryRows .find-row');
  assert.equal(await session.locator('.score').innerText(),'50%');
  const cover=await session.locator('.find-art').boundingBox();
  await session.locator('.result').tap();
  const detail=p.locator('dialog.listing[open]');
  await detail.waitFor();
  assert.match(await detail.innerText(),/1 of 2 tracks from Checks And Balances/);
  assert.match(await detail.locator('.cut').first().innerText(),/Not listed/);
  assert.match(await detail.locator('.cut').last().innerText(),/♥.*Included/);
  assert.equal(await detail.locator('a.open-shop').getAttribute('href'),'https://dancingvinyl.com/item/12');
  await p.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.ok(await p.locator('#session').isVisible());
  console.log('PASS the first like starts a lookup before opening Session and a different release shows the exact track coverage');
  for(const name of ['wants','vinyl']){
    await p.locator('[data-library="'+name+'"]').tap();
    assert.equal(await row.count(),1);
    assert.equal(await row.locator('.score').innerText(),'50%');
    const art=await row.locator('.find-art').boundingBox();
    assert.deepEqual([art.x,art.width,art.height],[cover.x,cover.width,cover.height]);
    assert.match(await row.locator('.record-copy').innerText(), name==='wants'?/Checks And Balances[\s\S]*Liked track · Second thoughts/:/Second thoughts[\s\S]*On The Summer EP · 1 of 2 tracks/);
    await row.locator('.record-copy').tap();
    await detail.locator('.close').tap();
  }
  assert.equal(inventory.length,2);
  console.log('PASS Session, Wantlist and Find vinyl use the same record layout, price and match without repeating the request');
  await p.evaluate(async()=>{
    const {model}=window.crateFixture;
    await model.refresh(async()=>[...model.records.values(),
      {id:1002,artist:'The Other Side',title:'Night signals',notes:''},
      {id:10009,title:'Missing',notes:''}]);
  });
  await p.locator('#scanTracks').tap();
  await p.waitForFunction(()=>document.querySelector('#scanStatus').textContent.startsWith('2 of 3 checked'));
  await p.locator('[data-library="wants"]').tap();
  await p.locator('#libraryQuery').fill('tried and true');
  assert.equal(await row.count(),1);
  await row.locator('.cover-button').tap();
  await p.waitForFunction(()=>window.crateFixture.playing.song.trackTitle.toLowerCase()==='second thoughts');
  await row.locator('.like').tap();
  await p.waitForFunction(()=>window.crateFixture.model.session.items.length===0);
  assert.equal(await row.count(),0);
  console.log('PASS older wants can be scanned, searched, played and unliked even when another record is unavailable');
  await p.evaluate(s=>{
    localStorage.clear();
    localStorage.setItem('dx_opts','{}');
    localStorage.setItem('dx_next',JSON.stringify({sig:JSON.stringify(['Electronic','Techno','1995','','','']),t:Date.now()-7*864e5,songs:[s]}));
  },songs[0]);
  await p.goto(base,{waitUntil:'domcontentloaded'});
  await p.locator('.card').first().waitFor({timeout:3000});
  assert.equal(await p.locator('#track').innerText(),songs[0].trackTitle);
  assert.deepEqual(errors,[]);
  console.log('PASS week-old queue renders with every external request still stalled');
} finally { await p.close();resume();await browser.close(); }

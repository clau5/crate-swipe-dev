import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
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
  if(url.startsWith(base+'stock/')) inventory.push(url);
  if(url.startsWith(base)) return r.continue();
  await stalled;
  await r.abort().catch(()=>{});
});
try {
  await p.goto(base+'?fixture=1');
  await p.waitForFunction(()=>window.crateFixture?.playing.song);
  await p.locator('.card .release-meta').first().tap();
  await p.locator('[data-track="1"]').tap();
  await p.locator('#releaseLike').tap();
  await p.waitForFunction(()=>window.crateFixture.model.session.items.length===1);
  assert.match(await p.evaluate(()=>window.crateFixture.api.calls.find(c=>c.method==='PUT').payload.notes),/B1 .*Second thoughts/i);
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
  await p.locator('[data-library="wants"]').tap();
  assert.match(await p.locator('#libraryRows').innerText(),/Second thoughts/i);
  assert.equal(inventory.length,0);
  await p.locator('#closeSession').tap();
  await p.evaluate(async()=>{
    const s={...window.crateFixture.playing.song,artist:'Echo, Tide & Day',trackTitle:"Summer's Here",
      releaseTitle:'Another pressing',label:'Test label · TEST001',releaseId:10009,masterId:123456};
    await window.crateFixture.model.toggle(s);
  });
  // Keep the test independent of stock changes. Exercise the real gzip reader and matching logic.
  await p.route('**/stock/index.json',r=>r.fulfill({json:{date:'2026-12-29',files:['offers-0.json.gz']}}));
  const {gzipSync}=await import('node:zlib');
  await p.route('**/stock/offers-0.json.gz',r=>r.fulfill({body:gzipSync(JSON.stringify([
    ['Dancing Vinyl',12,0,'Echo Tide & Day','The Summer EP','TT08',16.9,'shop',["Summer’s Here"]]
  ]))}));
  await p.locator('#sessionButton').tap();
  await p.locator('.find-row').filter({hasText:'Summer'}).locator('[data-vinyl]').tap();
  const offer=p.locator('a.shop-offer').first();
  await offer.waitFor();
  assert.match(await offer.innerText(),/Track · Summer/);
  assert.equal(await offer.getAttribute('href'),'https://dancingvinyl.com/item/12');
  console.log('PASS a liked track finds a different vinyl release, only after opening the shop view');
  await p.locator('[data-library="vinyl"]').tap();
  await p.locator('#scanTracks').tap();
  await p.waitForFunction(()=>document.querySelector('#scanStatus').textContent.startsWith('1 of 2 checked'));
  await p.locator('[data-library="wants"]').tap();
  await p.locator('#libraryQuery').fill('tried and true');
  assert.equal(await p.locator('.wanted-row').count(),1);
  await p.locator('.wanted-row button').first().tap();
  await p.getByText('← Wantlist',{exact:true}).waitFor();
  assert.equal(await p.locator('.wanted-row').count(),1);
  console.log('PASS full scan keeps successful results, handles unavailable records and supports a single-release check');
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

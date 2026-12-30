import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {partition} from '../scripts/route-stock.mjs';
import {createServer} from 'node:http';
import {songs} from './fixture.js';

const origin = (process.env.BASE_URL || 'http://127.0.0.1:4173').replace(/\/$/,'')+'/';
if(!['localhost','127.0.0.1'].includes(new URL(origin).hostname)) throw Error('Local tests only');
const browser=await (process.env.BROWSER==='webkit'?webkit:chromium).launch({executablePath:process.env.CHROME_PATH || undefined});
const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
const errors=[],inventory=[];
const parts=partition([['Dancing Vinyl',12,0,'Geoff White','The Summer EP','TT08',16.9,'shop',['Second thoughts']]],'2026-12-29');
// Verify the cookie on the wire. WebKit omits it from Playwright's intercepted
// request headers even when it sends it to the server.
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,origin).pathname;
  if(path.startsWith('/stock/')){
    inventory.push(req.url);
    if(!req.headers.cookie?.includes('private_preview=required'))return res.writeHead(403).end('Sign in required');
    const name=path.split('/').at(-1);
    if(!Object.hasOwn(parts,name))return res.writeHead(404).end();
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(parts[name]));
  }
  if(path==='/config.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end('export const sharedCatalogueToken="test";');
  const response=await fetch(origin+path.slice(1));
  res.writeHead(response.status,{'Content-Type':response.headers.get('content-type')||'text/plain'}).end(Buffer.from(await response.arrayBuffer()));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
await p.context().addCookies([{name:'private_preview',value:'required',url:base,httpOnly:true}]);
p.setDefaultTimeout(10000);
p.on('pageerror',e=>errors.push(e.message));
let resume;
const stalled=new Promise(resolve=>{resume=resolve;});
await p.route('**/*',async r=>{
  const url=r.request().url();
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
  assert.equal(inventory.length,0);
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
  assert.equal(await session.locator('.result').count(),0);
  const cover=await session.locator('.find-art').boundingBox();
  await p.locator('[data-library="vinyl"]').tap();
  assert.equal(await p.locator('[data-library]').count(),2);
  assert.equal(inventory.length,0);
  await row.locator('.result').tap();
  await row.locator('.result-footer').waitFor();
  assert.equal(await row.locator('.score').innerText(),'50%');
  const firstLookups=inventory.length;
  assert.equal(inventory.filter(x=>x.includes('/page-')).length,1);
  assert.equal(inventory.length,new Set(inventory).size);
  await row.locator('.result').tap();
  const detail=p.locator('dialog.listing[open]');
  await detail.waitFor();
  assert.match(await detail.innerText(),/1 of 2 tracks from Checks And Balances/);
  assert.match(await detail.locator('.cut').first().innerText(),/Not listed/);
  assert.match(await detail.locator('.cut').last().innerText(),/♥.*Included/);
  assert.equal(await detail.locator('a.open-shop').getAttribute('href'),'https://dancingvinyl.com/item/12');
  await p.keyboard.press('Escape');
  await detail.waitFor({state:'hidden'});
  assert.ok(await p.locator('#session').isVisible());
  const art=await row.locator('.find-art').boundingBox();
  assert.deepEqual([art.x,art.width,art.height],[cover.x,cover.width,cover.height]);
  assert.match(await row.locator('.record-copy').innerText(),/Checks And Balances[\s\S]*Liked · Second thoughts/);
  await p.locator('[data-library="session"]').tap();
  await p.locator('[data-library="vinyl"]').tap();
  // The new tab mounts fresh rows. Verify that the cached score is painted.
  await row.locator('.score').waitFor({state:'visible'});
  assert.equal(await row.locator('.score').innerText(),'50%');
  assert.equal(inventory.length,firstLookups);
  console.log('PASS on-demand checks only, shared layout, partial coverage and cached results');
  await p.evaluate(async()=>{
    const {model}=window.crateFixture;
    await model.refresh(async()=>[...model.records.values(),
      {id:1002,artist:'The Other Side',title:'Night signals',notes:''},
      {id:10009,title:'Missing',notes:''}]);
  });
  await p.locator('#scanTracks').tap();
  await p.waitForFunction(()=>document.querySelector('#scanStatus').textContent.includes('3 checked'));

  await p.locator('#libraryQuery').fill('tried and true');
  assert.equal(await row.count(),1);
  await row.locator('.cover-button').tap();
  await p.waitForFunction(()=>window.crateFixture.playing.song.trackTitle.toLowerCase()==='second thoughts');
  await p.locator('#sessionButton').tap();
  await p.locator('[data-library="vinyl"]').tap();
  await p.locator('#libraryQuery').fill('tried and true');
  await row.locator('.like').tap();
  await p.waitForFunction(()=>window.crateFixture.model.session.items.length===0);
  assert.equal(await row.count(),0);
  console.log('PASS older wants can be scanned, searched, played and unliked even when another record is unavailable');
  const beforeCold=inventory.length;
  await p.evaluate(s=>{
    localStorage.clear();
    localStorage.setItem('dx_opts','{}');
    localStorage.setItem('dx_next',JSON.stringify({sig:JSON.stringify(['Electronic','Techno','1995','','','']),t:Date.now()-7*864e5,songs:[s]}));
  },songs[0]);
  await p.goto(base,{waitUntil:'domcontentloaded'});
  await p.locator('.card').first().waitFor({timeout:3000});
  assert.equal(await p.locator('#track').innerText(),songs[0].trackTitle);
  assert.deepEqual(errors,[]);
  assert.equal(inventory.length,beforeCold);
  console.log('PASS week-old queue renders with every external request still stalled');
  const before=inventory.length;
  await p.reload({waitUntil:'domcontentloaded'});
  await p.locator('.card').first().waitFor({timeout:3000});
  assert.equal(await p.locator('#track').innerText(),songs[0].trackTitle);
  assert.equal(inventory.length,before);
  console.log('PASS exhausted queue resumes immediately with zero catalogue requests');
  await p.evaluate(()=>{localStorage.clear();localStorage.setItem('crate_fixture_remote','[[1002,502]]');});
  await p.goto(base+'?fixture=1&buying=1');
  await p.waitForFunction(()=>window.crateFixture?.playing.song && window.crateFixture.model.health==='ready');
  await p.locator('#heart').tap();
  await p.locator('#sessionButton').tap();
  const badge=p.locator('.session-vinyl');
  await p.waitForFunction(()=>document.querySelector('.session-vinyl')?.textContent.includes('Also on 1 release'));
  assert.equal(inventory.length,before);
  await badge.tap();
  const vinyl=p.locator('dialog.compare-vinyl[open]');
  await vinyl.locator('.save-caption').waitFor();
  assert.match(await vinyl.innerText(),/€22.00 less on Midnight Sampler/);
  assert.doesNotMatch(await vinyl.innerText(),/Different mix/);
  assert.equal(await vinyl.locator('.edition-price.less').getAttribute('href'),'https://www.discogs.com/sell/release/3001');
  await vinyl.locator('.close').tap();
  await p.locator('[data-library="vinyl"]').tap();
  await p.locator('#bySeller').tap();
  await p.locator('#otherShops summary').tap();
  await p.locator('#sellerName').fill('@store');
  await p.locator('#sellerForm button').tap();
  const top=p.locator('#sellerMatches details').first();
  await p.waitForFunction(()=>document.querySelector('#sellerMatches summary')?.textContent.includes('@store'));
  assert.match(await top.innerText(),/2 of 2 wants/);
  assert.equal(await top.locator('.seller-item').count(),2);
  assert.match(await top.locator('summary').innerText(),/€16.00/);
  await top.locator('input').fill('4,50');
  assert.match(await top.locator('output').innerText(),/€20.50/);
  await p.locator('#exactOrders').check();
  await p.waitForFunction(()=>document.querySelector('.seller-card summary')?.textContent.includes('1 of 2 wants'));
  assert.doesNotMatch(await top.innerText(),/Midnight Sampler/);
  assert.equal(await p.evaluate(()=>window.crateFixture.api.calls.filter(c=>c.method!=='GET').length),1);
  assert.deepEqual(errors,[]);
  console.log('PASS cheaper alternate vinyl, seller grouping, duplicate copies, shipping and exact-only filtering');
} finally { await p.close();resume();await browser.close();server.close();server.closeAllConnections(); }

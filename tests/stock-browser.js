import assert from 'node:assert/strict';
// Browsing, liking, replay and both tabs must stay independent of inventory.
export async function assertNoStock(page) {
  const count=await page.evaluate(()=>performance.getEntriesByType('resource').filter(entry=>
    /\/(?:stock\/|vinyl\.js)/.test(new URL(entry.name).pathname)).length);
  assert.equal(count,0);
}

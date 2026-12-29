// The browser uses only the routes for relevant keys. Wait for in-flight shop
// requests before navigation so WebKit doesn't cancel the response midway.
export async function waitForCatalogue(page) {
  await page.waitForFunction(()=>performance.getEntriesByType('resource').some(entry=>
    new URL(entry.name).pathname.includes('/stock/v2/route-') && entry.responseEnd>0));
  await page.waitForFunction(()=>!document.querySelector('#session[open] #sessionRows .result.pending'));
}

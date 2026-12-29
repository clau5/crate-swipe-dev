import {readFileSync} from 'node:fs';
const manifest=JSON.parse(readFileSync(new URL('../stock/index.json',import.meta.url)));
const last='/stock/'+manifest.files.at(-1);

// A navigation during a fetch can trigger a WebKit access-control error. On
// pages that have started a lookup, exercise the complete bundled catalogue
// before navigating. Keep the error handlers active for failed stock requests.
export async function waitForCatalogue(page) {
  await page.waitForFunction(path=>performance.getEntriesByType('resource')
    .some(entry=>new URL(entry.name).pathname===path && entry.responseEnd>0),last);
}

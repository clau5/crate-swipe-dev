// Generate small, ordinary JSON files for static hosting. Run after stock.py.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {listingKeys,fingerprint,PAGES,ROUTES} from '../vinyl.js';

export function partition(rows,date) {
  const pages=Array.from({length:PAGES},()=>[]);
  const sets=Array.from({length:ROUTES},()=>new Set());
  rows.forEach((row,i)=>{
    const page=i%PAGES;
    pages[page].push(row);
    for(const key of listingKeys(row)){
      const hash=fingerprint(key);
      sets[hash%ROUTES].add(hash*PAGES+page);
    }
  });
  const routes=sets.map(s=>[...s].sort((a,b)=>a-b));
  const version=createHash('sha256').update(JSON.stringify([pages,routes])).digest('hex').slice(0,12);
  const output={'lookup.json':{date,version,count:rows.length,pages:pages.map(p=>p.length),routes:routes.map(r=>r.length)}};
  pages.forEach((p,i)=>output['page-'+i+'.json']=p);
  routes.forEach((route,i)=>{
    const bytes=Buffer.alloc(route.length*4);
    route.forEach((entry,k)=>bytes.writeUInt32BE(entry,k*4));
    output['route-'+i+'.json']=bytes.toString('base64');
  });
  return output;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const dir=fileURLToPath(new URL('../stock/',import.meta.url));
  const manifest=JSON.parse(readFileSync(join(dir,'index.json')));
  const rows=manifest.files.flatMap(file=>JSON.parse(gunzipSync(readFileSync(join(dir,file)))));
  if(rows.length!==manifest.count)throw Error('Incomplete catalogue');
  const output=partition(rows,manifest.date);
  mkdirSync(join(dir,'v2'),{recursive:true});
  for(const [name,content] of Object.entries(output))writeFileSync(join(dir,'v2',name),JSON.stringify(content)+'\n');
  console.log('Prepared',rows.length,'listings in',PAGES,'pages');
}

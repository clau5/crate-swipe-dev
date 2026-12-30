// Bundle the first screen into one module. The catalogue matcher remains lazy,
// and only ordinary JSON files go to browsers. Run with esbuild on PATH.
import {execFileSync} from 'node:child_process';
import {mkdirSync,cpSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
const out=resolve(process.argv[2]||'dist');
mkdirSync(out,{recursive:true});
const build=(file,options=[])=>execFileSync('esbuild',[file,'--minify','--target=safari16,chrome106','--outfile='+join(out,file),...options],{stdio:'inherit'});
build('app.js',['--bundle','--format=esm','--external:./config.js','--external:./vinyl.js','--external:./buying-view.js','--external:./tests/fixture.js']);
build('vinyl.js',['--format=esm']);
build('buying-view.js',['--bundle','--format=esm']);
build('styles.css');
const html=readFileSync('index.html','utf8')
  .replace(/<link rel="modulepreload" href="[^"]+">/g,'')
  .replace('<link rel="stylesheet"', '<link rel="modulepreload" href="config.js"><link rel="modulepreload" href="app.js">\n<link rel="stylesheet"');
writeFileSync(join(out,'index.html'),html);
for(const path of ['config.js','assets','stock/v2'])cpSync(path,join(out,path),{recursive:true});

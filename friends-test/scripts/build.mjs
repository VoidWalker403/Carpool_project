import {build} from 'esbuild';
import {readFileSync,mkdirSync} from 'node:fs';
const browser=readFileSync('node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js','utf8');
const license=readFileSync('node_modules/@simplewebauthn/browser/LICENSE.md','utf8');
mkdirSync('dist',{recursive:true});
await build({
  entryPoints:['worker/index.js'],outfile:'dist/worker.mjs',
  platform:'browser',conditions:['worker','browser'],format:'esm',
  bundle:true,minify:true,target:'es2022',legalComments:'inline',
  define:{PASSKEY_BROWSER_SCRIPT:JSON.stringify('/* '+license+' */\n'+browser)}
});
console.log('Built dist/worker.mjs');


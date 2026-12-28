import {build} from 'esbuild';
import {mkdir,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
await mkdir('public',{recursive:true});
await build({entryPoints:['caretaker/app.js'],bundle:true,minify:true,format:'iife',
  target:'es2021',outfile:'public/app.js',legalComments:'eof'});
await build({entryPoints:['caretaker/fork-model.mjs'],bundle:true,minify:true,format:'esm',
  target:'es2021',outfile:'public/fork-model.js',legalComments:'eof'});
for(const [name,file] of Object.entries({
  Manrope:'@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  Space:'@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',
  Plex:'@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2'
}))await copyFile('node_modules/'+file,'public/'+name);

import {mkdirSync,cpSync} from 'node:fs';
import {build} from 'esbuild';
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
cpSync('public','dist/client',{recursive:true});cpSync('.openai/hosting.json','dist/.openai/hosting.json');
await build({entryPoints:['worker.js'],outfile:'dist/server/index.js',bundle:true,platform:'browser',format:'esm',target:'es2022'});

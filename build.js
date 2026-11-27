import {mkdirSync,readFileSync,writeFileSync,cpSync} from 'node:fs';
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
cpSync('public','dist/client',{recursive:true});cpSync('.openai/hosting.json','dist/.openai/hosting.json');
const modules=['gladepay.js','payments.js','api.js','worker.js'].map(file=>readFileSync(file,'utf8').replace(/^import .*?;\r?\n/gm,''));
writeFileSync('dist/server/index.js',modules.join('\n'));
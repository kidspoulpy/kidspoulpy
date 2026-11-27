import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync,createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {api} from './api.js';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
mkdirSync('data',{recursive:true});
const sql=new DatabaseSync(process.env.DB_PATH||'data/shop.sqlite');
sql.exec('PRAGMA journal_mode=WAL;'+readFileSync('schema.sql','utf8'));
const orderColumns=new Set(sql.prepare('PRAGMA table_info(orders)').all().map(column=>column.name));
if(!orderColumns.has('shipping_status'))sql.exec('ALTER TABLE orders ADD COLUMN shipping_status TEXT');
if(!orderColumns.has('shipping_updated'))sql.exec('ALTER TABLE orders ADD COLUMN shipping_updated TEXT');
const db={first:(q,...p)=>sql.prepare(q).get(...p),all:(q,...p)=>sql.prepare(q).all(...p),run:(q,...p)=>sql.prepare(q).run(...p)};
const root=resolve('public'),mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.gif':'image/gif','.mp4':'video/mp4','.ttf':'font/ttf','.woff2':'font/woff2','.svg':'image/svg+xml'};
const port=Number(process.env.PORT||3000);
http.createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://'+req.headers.host);
 if(url.pathname.startsWith('/api/')){
  const chunks=[];let length=0;
  for await(const part of req){length+=part.length;if(length>16000){res.writeHead(413).end();return}chunks.push(part)}
  const body=Buffer.concat(chunks).toString('utf8');
  const out=await api(new Request(url,{method:req.method,headers:req.headers,...(body&&{body})}),process.env,db,req.socket.remoteAddress);
  res.writeHead(out.status,Object.fromEntries(out.headers)).end(await out.text());return;
 }
 const file=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
 if(!file.startsWith(root+sep)||!mime[extname(file)]||!statSync(file).isFile()){res.writeHead(404).end();return}
 const size=statSync(file).size,headers={'Content-Type':mime[extname(file)],'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'};
 const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
 if(range){const start=Number(range[1]),end=range[2]?Math.min(size-1,Number(range[2])):size-1;
 if(start>end){res.writeHead(416).end();return}res.writeHead(206,{...headers,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${size}`});createReadStream(file,{start,end}).pipe(res);return}
 res.writeHead(200,{...headers,'Content-Length':size});createReadStream(file).pipe(res);
 }catch{if(!res.headersSent)res.writeHead(404);res.end()}
}).listen(port,()=>console.log('Poulpy em http://localhost:'+port));

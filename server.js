import http from 'node:http';
import pg from 'pg';
import {createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {api} from './api.js';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},max:8});
const query=(sql,values=[])=>pool.query(sql.replace(/\?/g,(_,offset)=>`$${(sql.slice(0,offset).match(/\?/g)||[]).length+1}`),values);
const db={
 first:async(sql,...values)=>(await query(sql,values)).rows[0],
 all:async(sql,...values)=>(await query(sql,values)).rows,
 run:async(sql,...values)=>query(sql,values)
};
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
}).listen(port,async()=>{try{await pool.query('SELECT 1');console.log('Poulpy em http://localhost:'+port+' · Supabase conectado')}catch(error){console.error('Falha ao conectar ao banco Supabase:',error.code||'DATABASE_ERROR');process.exitCode=1}});

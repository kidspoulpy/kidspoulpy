import { api } from '../api.js';
import { db } from '../db.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  try {
    const chunks=[];let size=0;
    for await (const chunk of req) { size+=chunk.length; if(size>16000){res.writeHead(413).end();return} chunks.push(chunk); }
    const body=Buffer.concat(chunks);
    const headers=new Headers();
    for(const [key,value] of Object.entries(req.headers)) if(value) headers.set(key,Array.isArray(value)?value.join(', '):value);
    const origin=`https://${req.headers.host||'localhost'}`;
    const request=new Request(new URL(req.url,origin),{method:req.method,headers,...(body.length&&{body})});
    const result=await api(request,process.env,db,(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').toString().split(',')[0].trim());
    res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());
  } catch { if(!res.headersSent)res.writeHead(500);res.end(JSON.stringify({error:'Não foi possível concluir. Tente novamente.'})); }
}

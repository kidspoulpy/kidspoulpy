import {api} from './api.js';
export default {
  async fetch(request,env){
    if(!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const query=(sql,args)=>env.DB.prepare(sql).bind(...args);
    const db={first:(sql,...args)=>query(sql,args).first(),run:(sql,...args)=>query(sql,args).run(),
      all:async(sql,...args)=>(await query(sql,args).all()).results};
    return api(request,env,db,request.headers.get('cf-connecting-ip')||'hosted');
  }
};
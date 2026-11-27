import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {api} from './api.js';

test('Pix retomável, confirmação assinada e cartão em três parcelas sem acréscimo',async t=>{
  const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('schema.sql',import.meta.url),'utf8'));
  t.after(()=>sql.close());
  const db={first:(q,...v)=>sql.prepare(q).get(...v),run:(q,...v)=>sql.prepare(q).run(...v)};
  const env={GLADEPAY_API_KEY:'test',GLADEPAY_WEBHOOK_SECRET:'webhook-test',MP_PUBLIC_KEY:'test',MP_ACCESS_TOKEN:'test'};
  const token=randomUUID(),uid=randomUUID();
  db.run('INSERT INTO users VALUES (?,?,?,?,?)',uid,'Cliente','test@example.test','salt','hash');
  db.run('INSERT INTO sessions VALUES (?,?,?)',createHash('sha256').update(token).digest('hex'),uid,Date.now()+60000);
  function order(){
    const id=randomUUID();
    db.run("INSERT INTO orders(id,uid,quantity,total,shipping,address,created,provider) VALUES (?,?,1,9500,510,'{}',?,'gladepay')",id,uid,new Date().toISOString());
    return id;
  }
  function call(path,payload,headers={}){
    return api(new Request('https://shop.test/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',cookie:'poulpy='+token,...headers},body:JSON.stringify(payload)}),env,db,'local');
  }
  const id=order(),cardOrder=order();let deposits=0,cards=0,rate=1,remoteStatus='CREATED';
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/deposito')){
      deposits++;assert.equal(JSON.parse(options.body).amountCents,9500);
      return Response.json({ok:true,txId:'internal',publicId:'GP123',amountCents:9500,status:'CREATED',qrCodeText:'pix-code',qrCodeUrl:'https://img.test/code.png'});
    }
    if(url.endsWith('/transacoes/GP123'))return Response.json({id:'GP123',reference:id,type:'DEPOSIT',amount:95,status:remoteStatus});
    if(url.includes('/installments?'))return Response.json([{issuer:{id:10},payer_costs:[{installments:3,installment_rate:rate,total_amount:95}]}]);
    if(url.endsWith('/payment_methods'))return Response.json([{id:'visa',payment_type_id:'credit_card'}]);
    if(url.endsWith('/payments')){
      const form=JSON.parse(options.body);assert.equal(form.installments,3);cards++;
      return Response.json({id:12,currency_id:'BRL',status:'approved',...form});
    }
    throw Error('URL inesperada');
  });
  const form={payment_method_id:'pix'};
  await Promise.all([call('pay',{id,form}),call('pay',{id,form})]);assert.equal(deposits,1);
  const resumed=await(await call('status',{id})).json();assert.equal(resumed.code,'pix-code');assert.equal(resumed.qrUrl,'https://img.test/code.png');
  const event={event:'transaction.updated',type:'DEPOSIT',reference:id,id:'GP123',status:'SETTLED',amount:95};
  function notify(payload,offset=0){
    const ts=Math.floor(Date.now()/1000)+offset;
    const hash=createHmac('sha256',env.GLADEPAY_WEBHOOK_SECRET).update(ts+'.'+JSON.stringify(payload)).digest('hex');
    return call('notifications/gladepay',payload,{'X-GladePay-Signature':'t='+ts+',v1='+hash});
  }
  assert.equal((await call('notifications/gladepay',event)).status,401);
  assert.equal((await notify(event,-400)).status,401);
  assert.notEqual((await notify({...event,amount:100})).status,200);
  assert.equal((await notify(event)).status,200);
  assert.equal((await notify(event)).status,200);
  assert.equal((await(await call('status',{id})).json()).status,'pago');
  const card={payment_method_id:'visa',installments:3,bin:'411111',token:'test',issuer_id:10};
  assert.notEqual((await call('pay',{id:cardOrder,form:{...card,installments:4}})).status,200);
  assert.notEqual((await call('pay',{id:cardOrder,form:card})).status,200);assert.equal(cards,0);
  rate=0;assert.equal((await(await call('pay',{id:cardOrder,form:card})).json()).status,'pago');assert.equal(cards,1);
});
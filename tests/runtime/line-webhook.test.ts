import assert from 'node:assert/strict';
import {after,before,beforeEach,test} from 'node:test';
import {createHmac,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {createApp,nodeRuntime} from '../../apps/platform-api/src/app.js';
import {createPlatformApp} from '../../apps/platform-api/src/platform-app.js';
import {migrate} from '../../scripts/database.js';
import {seedLocal,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
const connectionString=process.env.TEST_DATABASE_URL;
if(!connectionString||!/^\/fp_[a-z0-9_]+$/.test(new URL(connectionString).pathname))throw Error('Explicit isolated fp_* TEST_DATABASE_URL required');
const schema=`fp_line_webhook_${process.pid}_${Date.now()}`,admin=new Pool({connectionString}),pool=new Pool({connectionString,options:`-c search_path=${schema}`});
const origin='http://127.0.0.1:4310',secret='synthetic-channel-secret',calls:{url:string;init:RequestInit}[]=[],queued:(()=>Promise<void>)[]=[];let fail=false;
const line={channelId:'fixture-channel',liffId:'test-liff',channelSecret:secret,accessToken:'fixture-access-token',transport:async(input:RequestInfo|URL,init?:RequestInit)=>{calls.push({url:String(input),init:init!});if(fail)throw Error('synthetic failure');return Response.json({});}};
const app=createApp(pool,origin,'local',{lineEnabled:true,line,afterResponse:work=>{queued.push(work);}});
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);await seedLocal(pool);});
beforeEach(async()=>{await pool.query('TRUNCATE line_webhook_events');calls.length=0;queued.length=0;fail=false;});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
const sign=(body:string,key=secret)=>createHmac('sha256',key).update(Buffer.from(body)).digest('base64');
const event=(type='follow',source='user')=>({webhookEventId:randomUUID(),type,replyToken:'synthetic-reply-token',source:{type:source},...(type==='message'?{message:{type:'text',text:'你好'}}:{})});
async function send(body:string,signature:string|undefined=sign(body),api=app,headers:Record<string,string>={}){return api.request(origin+'/api/v1/line/webhook',{method:'POST',headers:{'Content-Type':'application/json',...signature===undefined?{}:{'x-line-signature':signature},...headers},body});}
async function flush(){for(const work of queued.splice(0))await work();}
test('exact signed bytes accepted with no Origin, empty events return 200',async()=>{
 const body='{ "events": [] }\n';const response=await send(body);assert.equal(response.status,200);assert.deepEqual(await response.json(),{});await flush();assert.equal(calls.length,0);
});
test('tampered raw bytes, missing/malformed header and wrong secret are 401 before JSON parsing',async()=>{
 const body=JSON.stringify({events:[]});for(const signature of ['', 'invalid','a'.repeat(44),sign(body,'wrong-secret')])assert.equal((await send(body,signature)).status,401);
 const missing=await app.request(origin+'/api/v1/line/webhook',{method:'POST',body});assert.equal(missing.status,401);assert.equal((await send(body+' ',sign(body))).status,401);assert.equal((await send('not json','bad')).status,401);
});
test('raw body cap is one MiB including streaming requests',async()=>{
 const body=' '.repeat(1024*1024+1);assert.equal((await send(body)).status,413);assert.equal(calls.length,0);
});
test('follow and text events each reply once with LIFF URL, duplicates handled once and pruning on write',async()=>{
 await pool.query("INSERT INTO line_webhook_events VALUES('old',now()-interval '8 days')");const events=[event(),event('message')],body=JSON.stringify({events});assert.equal((await send(body)).status,200);assert.equal(calls.length,0,'reply deferred through afterResponse');await flush();assert.equal(calls.length,2);
 for(const call of calls){assert.equal(call.url,'https://api.line.me/v2/bot/message/reply');assert.equal(call.init.redirect,'manual');assert.ok(call.init.signal);assert.deepEqual(JSON.parse(String(call.init.body)),{replyToken:'synthetic-reply-token',messages:[{type:'text',text:'https://liff.line.me/test-liff'}]});}
 assert.equal((await send(body)).status,200);await flush();assert.equal(calls.length,2);assert.equal((await pool.query("SELECT 1 FROM line_webhook_events WHERE event_id='old'")).rowCount,0);
});
test('migration indexes LINE webhook retention by received_at',async()=>{
 const index=await pool.query("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename='line_webhook_events' AND indexname='line_webhook_events_received_at_idx'");
 assert.equal(index.rowCount,1);assert.match(index.rows[0].indexdef,/USING btree \(received_at\)$/);
});
test('one delivery prunes only the 500 oldest expired webhook events',async()=>{
 await pool.query("INSERT INTO line_webhook_events SELECT 'expired-'||i,now()-interval '8 days'-i*interval '1 second' FROM generate_series(1,501) i");
 await pool.query("INSERT INTO line_webhook_events(event_id) SELECT 'fresh-'||i FROM generate_series(1,3) i");
 assert.equal((await send(JSON.stringify({events:[]}))).status,200);
 const remaining=await pool.query('SELECT event_id FROM line_webhook_events ORDER BY event_id');
 assert.deepEqual(remaining.rows.map(row=>row.event_id),['expired-1','fresh-1','fresh-2','fresh-3']);
});
test('concurrent duplicate deliveries claim each event once',async()=>{
 const body=JSON.stringify({events:[event()]});assert.deepEqual((await Promise.all([send(body),send(body)])).map(r=>r.status),[200,200]);await flush();assert.equal(calls.length,1);
});
test('unsupported messages, group and room chats and events without a source are ignored; a missing access token makes no reply call',async()=>{
 const body=JSON.stringify({events:[{...event('message'),message:{type:'image'}},event('unfollow'),event('message','group'),event('message','room'),event('follow','group'),{...event('message'),source:undefined}]});assert.equal((await send(body)).status,200);await flush();assert.equal(calls.length,0);
 const noToken=createApp(pool,origin,'local',{lineEnabled:true,line:{...line,accessToken:undefined}});assert.equal((await send(JSON.stringify({events:[event()]}),undefined,noToken)).status,200);await flush();assert.equal(calls.length,0);
});
test('reply failure stays 200 also in the awaited no-afterResponse fallback',async()=>{
 const runtime=nodeRuntime('local',origin,{lineEnabled:true,line});runtime.afterResponse=undefined;const fallback=createPlatformApp(pool,origin,'local',runtime);fail=true;assert.equal((await send(JSON.stringify({events:[event()]}),undefined,fallback)).status,200);assert.equal(calls.length,1);
});
test('flag or messaging secret off is 404; agent bearer cannot call the webhook; lookalikes retain Origin gate',async()=>{
 const body=JSON.stringify({events:[]});for(const options of [{lineEnabled:false,line},{lineEnabled:true,line:{...line,channelSecret:undefined}}]){const disabled=createApp(pool,origin,'local',options);assert.equal((await send(body,undefined,disabled)).status,404);}
 const login=await app.request(origin+'/api/v1/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:DEMO_USERS[0].email,password:DEMO_PASSWORD})});assert.equal(login.status,200);const signed=await login.json() as {csrf_token:string};
 await pool.query('UPDATE users SET onboarding_completed_at=now() WHERE user_id=$1',[DEMO_USERS[0].user_id]);
 const issued=await app.request(origin+'/api/v1/me/agent-tokens',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:login.headers.getSetCookie()[0].split(';')[0],'X-CSRF-Token':signed.csrf_token,'Idempotency-Key':randomUUID()},body:JSON.stringify({name:'Synthetic LINE boundary test',scopes:['read','share','rsvp','react']})});assert.equal(issued.status,201);const token=(await issued.json() as {access_token:string}).access_token;
 assert.equal((await send(body,undefined,app,{Authorization:`Bearer ${token}`})).status,403);
 for(const path of ['/api/v1/line/webhook/','/api/v1/line/webhook-extra'])assert.equal((await app.request(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body})).status,403);
});

import {traceAfterResponse} from '../integration/helpers/request-drain.js';
import {getAfterResponseSignal,runAfterResponseWork} from '../../modules/agent-commerce/operations/due-work.js';
import {MAIL_SEND_LIMIT_MS} from '../../apps/platform-api/src/mail-send-limit.js';
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {createPool} from '../../packages/db/index.js';
import {migrate} from '../../scripts/database.js';
import {seedLocal} from '../../packages/testing/seed.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {sampleGuildAnswers} from '../../modules/positioning/guild-questions.js';
import {deliverMemberCardCases,openMemberCardCase} from '../../modules/identity-membership/member-card-cases.js';
import {tokenHash} from '../../modules/identity-membership/service.js';
const database=process.env.TEST_DATABASE_URL!;if(!database)throw new Error('TEST_DATABASE_URL required');
const schema=`fp_card_cases_${process.pid}_${Date.now()}`,admin=createPool(database),pool=new Pool({connectionString:database,options:`-c search_path=${schema}`,max:8});
const origin='http://127.0.0.1:4310',app=createApp(pool,origin);
type Session={cookie:string;csrf:string;id:string};
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
beforeEach(async()=>{await pool.query('TRUNCATE communities,login_attempts,auth_rate_limits CASCADE');await seedLocal(pool);});
async function request(path:string,session?:Session,body?:unknown,extra:Record<string,string>={}){
 const headers:Record<string,string>={Origin:origin,...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...extra};
 if(body!==undefined){headers['Content-Type']='application/json';headers['Idempotency-Key']=randomUUID();}
 const response=await app.request(origin+'/api/v1'+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,data:await response.json() as any,response};
}
async function member(name:string):Promise<Session>{
 const result=await request('/auth/register',undefined,{email:`${randomUUID()}@example.test`,nickname:name,password:'freedom-cases-password'});assert.equal(result.status,201);
 const session={cookie:result.response.headers.get('set-cookie')!.split(';')[0],csrf:result.data.csrf_token,id:result.data.user.user_id};
 assert.equal((await request('/me/onboarding/quick-start',session,{guild_keys:['guild_ai_vibe'],primary_guild_key:'guild_ai_vibe',confirmed:true,guild_answers:sampleGuildAnswers('guild_ai_vibe')})).status,200);return session;
}
async function opened(){const owner=await member('講師');const shared=await request('/me/member-card-share',owner,{enabled:true,include_avatar:false});return {owner,path:'/public'+shared.data.share_path+'/cases',share:shared.data};}
const input=()=>({request_id:randomUUID(),name:'新手',email:'visitor@example.test',message:'想請教如何減少每天重複整理資料的時間。',website:''});
test('guest opens case, concurrent retry is stable, only owner reads and closes',async()=>{
 const {owner,path}=await opened(),body=input();
 const results=await Promise.all([request(path,undefined,body),request(path,undefined,body)]);for(const r of results){assert.equal(r.status,201,JSON.stringify(r.data));assert.equal(r.data.case_id,body.request_id);assert.equal(r.data.notification_status,'unavailable');assert.equal('email' in r.data,false);}
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM member_card_cases')).rows[0].n,1);
 for(const result of results)assert.deepEqual(result.data,{case_id:body.request_id,status:'received',notification_status:'unavailable'});
 const card=await request(path.slice(0,-'/cases'.length));
 assert.equal(card.status,200);
 for(const field of [body.email,body.message,body.name,body.request_id])assert.equal(JSON.stringify(card.data).includes(field),false);
 assert.equal((await request('/me/member-card-cases')).status,401);
 const stranger=await member('其他人');assert.deepEqual((await request('/me/member-card-cases',stranger)).data.items,[]);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,stranger,{})).status,404);
 const inbox=await request('/me/member-card-cases',owner);assert.equal(inbox.status,200);assert.equal(inbox.data.items[0].message,body.message);assert.match(inbox.response.headers.get('cache-control')!,/no-store/);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,owner,{})).status,200);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,owner,{})).status,200);
 assert.equal((await request('/me/member-card-cases',owner)).data.items[0].state,'closed');
});
test('card case intake enforces strict field limits before persisting or charging a submission',async()=>{
 const {path}=await opened();
 for(const invalid of [
   {name:' '},{name:'a'.repeat(81)},{email:'invalid'},{email:'a'.repeat(190)+'@example.test'},
   {message:'x'.repeat(9)},{message:'x'.repeat(3001)},{request_id:'invalid'},{owner_user_id:randomUUID()},
 ])assert.equal((await request(path,undefined,{...input(),...invalid})).status,422);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM member_card_cases')).rows[0].n,0);
 for(const length of [10,100,3000]){
   const accepted={...input(),name:'名'.repeat(80),message:'字'.repeat(length)};
   assert.equal((await request(path,undefined,accepted)).status,201);
 }
});
test('disabled card rejects retries and foreign origin cannot write',async()=>{
 const {owner,path,share}=await opened(),body=input();assert.equal((await request(path,undefined,body,{Origin:'https://evil.example'})).status,403);
 assert.equal((await request(path,undefined,body)).status,201);
 assert.equal((await request('/me/member-card-share',owner,{enabled:false,include_avatar:false},{'If-Match':`"${share.aggregate_version}"`})).status,200);
 assert.equal((await request(path,undefined,body)).status,404);
});
test('hourly network limit rejects fourth submission',async()=>{
 const {path}=await opened();for(let i=0;i<3;i++)assert.equal((await request(path,undefined,input())).status,201);
 assert.equal((await request(path,undefined,input())).status,429);
});
test('one owner receives at most five cases an hour and refused cases spend no site-wide quota',async()=>{
 const first=await opened(),second=await opened(),token=first.path.split('/').at(-2)!;
 for(let i=0;i<5;i++)assert.equal((await openMemberCardCase(pool,token,input(),false,`network-${i}`)).status,'received');
 await assert.rejects(openMemberCardCase(pool,token,input(),false,'network-fresh'),(error:any)=>error.status===429&&error.code==='auth_rate_limited');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM member_card_cases WHERE owner_user_id=$1',[first.owner.id])).rows[0].n,5);
 assert.equal((await pool.query('SELECT attempts FROM auth_rate_limits WHERE bucket=$1',[tokenHash('card-case-global/global')])).rows[0].attempts,5);
 assert.equal((await request(second.path,undefined,input())).status,201);
});
test('durable email retries exclude requester data and stop after success',async()=>{
 const {owner,path}=await opened(),body=input();assert.equal((await request(path,undefined,body)).status,201);
 await pool.query('UPDATE users SET email_verified_at=now() WHERE user_id=$1',[owner.id]);
 await pool.query("UPDATE member_card_cases SET notification_status='pending'");
 await deliverMemberCardCases(pool,async()=>{throw new Error('unavailable');},origin);
 let row=(await pool.query('SELECT * FROM member_card_cases')).rows[0];assert.equal(row.notification_status,'pending');assert.equal(row.notification_attempts,1);
 await pool.query("UPDATE member_card_cases SET notification_after=now()-interval '1 minute'");
 const messages:string[]=[];await deliverMemberCardCases(pool,async(_to,subject,text)=>{messages.push(subject+' '+text);},origin);
 row=(await pool.query('SELECT * FROM member_card_cases')).rows[0];assert.equal(row.notification_status,'sent');assert.equal(messages.length,1);assert.equal(messages[0].includes(body.email),false);assert.equal(messages[0].includes(body.message),false);
 await deliverMemberCardCases(pool,async()=>{assert.fail('already delivered');},origin);
});

test('replay survives exhausted quota; changed payload conflicts; anonymous owner writes fail',async()=>{
 const {owner,path}=await opened(),body=input();
 assert.equal((await request(path,undefined,body)).status,201);
 assert.equal((await request(path,undefined,input())).status,201);
 assert.equal((await request(path,undefined,input())).status,201);
 assert.equal((await request(path,undefined,body)).status,201);
 assert.equal((await request(path,undefined,{...body,message:body.message+'changed'})).status,409);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,undefined,{})).status,401);
 assert.equal((await request(path,undefined,{...input(),website:'bot'})).status,422);
 assert.equal((await request(`/me/member-card-cases/${body.request_id}/close`,owner,{}, {'X-CSRF-Token':'wrong'})).status,403);
 assert.equal((await request('/me/member-card-cases',owner)).data.items[0].state,'open');
});

test('slow external mail never holds a case row lock or duplicates concurrent dispatch',async()=>{
 const {owner,path}=await opened(),body=input();await request(path,undefined,body);
 await pool.query('UPDATE users SET email_verified_at=now() WHERE user_id=$1',[owner.id]);
 let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>{entered=r;}),blocked=new Promise<void>(r=>{release=r;});
 const delivering=deliverMemberCardCases(pool,async()=>{entered();await blocked;},origin,1);
 await started;
 try{
  const close=await Promise.race([request(`/me/member-card-cases/${body.request_id}/close`,owner,{}),new Promise<never>((_,reject)=>{const timer=setTimeout(()=>reject(new Error('mail held DB lock')),1000);timer.unref();})]);
  assert.equal(close.status,200);
  await deliverMemberCardCases(pool,async()=>{assert.fail('active lease was dispatched twice');},origin,1);
 }finally{release();await delivering;}
 assert.equal((await pool.query('SELECT notification_status FROM member_card_cases')).rows[0].notification_status,'sent');
});

test('inbox paginates without leaking another owner records',async()=>{
 const {owner,path}=await opened(),body=input();await request(path,undefined,body);
 await pool.query(`INSERT INTO member_card_cases(case_id,community_id,owner_user_id,request_hash,requester_name,requester_email,message,notification_status)
 SELECT gen_random_uuid(),community_id,owner_user_id,'synthetic-'||n,'訪客','visitor@example.test','這是一筆足夠長度的合成測試問題。','unavailable'
 FROM member_card_cases CROSS JOIN generate_series(1,50) n WHERE case_id=$1`,[body.request_id]);
 const first=(await request('/me/member-card-cases',owner)).data;assert.equal(first.items.length,50);assert.equal(first.next_offset,50);
 const second=(await request('/me/member-card-cases?offset=50',owner)).data;assert.equal(second.items.length,1);assert.equal(second.next_offset,null);
 assert.equal(first.items.some((x:any)=>x.case_id===second.items[0].case_id),false);
});

 test('unverified owner address never receives mail',async()=>{
 const {path}=await opened();await request(path,undefined,input());
 await deliverMemberCardCases(pool,async()=>{assert.fail('unverified mail recipient');},origin);
 assert.equal((await pool.query('SELECT notification_status FROM member_card_cases')).rows[0].notification_status,'unavailable');
 });

test('after-response card stops on a blocked claim and budgets mail plus the status write',async()=>{
 const {owner,path}=await opened(),body=input(),trace=traceAfterResponse(pool);
 await pool.query('UPDATE users SET email_verified_at=now() WHERE user_id=$1',[owner.id]);
 let mails=0,job!:()=>Promise<void>;
 const send=async()=>{trace.record('send');mails++;};
 const runtime=createApp(trace.pool,origin,'local',{afterResponse:work=>{job=work;},eventEmailSender:send});
 const response=await runtime.request(origin+'/api/v1'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal(response.status,201);
 const state=async()=>(await pool.query(`SELECT notification_status,notification_attempts,notification_after>now()+interval '4 minutes' AS leased FROM member_card_cases WHERE case_id=$1`,[body.request_id])).rows[0];
 const lock=await pool.connect();
 try{
  await lock.query('BEGIN');await lock.query('LOCK TABLE member_card_cases IN ACCESS EXCLUSIVE MODE');
  await trace.expire(async()=>{
   const {pid}=(await lock.query('SELECT pg_backend_pid() AS pid')).rows[0];
   const delivery=deliverMemberCardCases(trace.pool,send,origin,1,getAfterResponseSignal());
   try{
    // Do not release the blocker until PostgreSQL has seen the claim and the run has expired.
    let waiting=false;
    for(let i=0;i<200&&!waiting;i++){
     waiting=(await pool.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting',[pid])).rows[0].waiting;
     if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.ok(waiting);
    await trace.hold();
   }finally{await lock.query('ROLLBACK');}
   await delivery;
  },['ROLLBACK','release']);
 }finally{lock.release(true);}
 assert.equal(mails,0);
 assert.deepEqual(await state(),{notification_status:'pending',notification_attempts:0,leased:false});
 let checks=0;
 await deliverMemberCardCases(trace.pool,send,origin,1,undefined,()=>++checks===1);
 assert.equal(mails,0);
 assert.deepEqual(await state(),{notification_status:'pending',notification_attempts:0,leased:false});
 assert.equal(checks,2);
 const calls=trace.calls.length;
 await runAfterResponseWork(job,MAIL_SEND_LIMIT_MS+2_999);
 assert.equal(mails,0);
 assert.equal(trace.calls.length,calls);
 assert.deepEqual(await state(),{notification_status:'pending',notification_attempts:0,leased:false});
 await runAfterResponseWork(job);await job();
 assert.equal(mails,1);assert.equal((await state()).notification_status,'sent');
});

test('after-response card records a provider acceptance across expiry without another checkout',async()=>{
 const {owner,path}=await opened(),body=input();
 assert.equal((await request(path,undefined,body)).status,201);
 await pool.query('UPDATE users SET email_verified_at=now() WHERE user_id=$1',[owner.id]);
 await pool.query("UPDATE member_card_cases SET notification_status='pending'");
 const trace=traceAfterResponse(pool);
 let mails=0;
 const send=async()=>{trace.record('send');mails++;await trace.hold();};
 const run=()=>deliverMemberCardCases(trace.pool,send,origin,1,getAfterResponseSignal());
 await trace.expire(run,[`UPDATE member_card_cases SET notification_status=$2,notification_after=now()+interval '30 minutes'
      WHERE case_id=$1 AND notification_status='pending' AND notification_attempts=$3`,'release']);
 await run();
 assert.equal(mails,1);
 const state=(await pool.query('SELECT notification_status,notification_attempts FROM member_card_cases WHERE case_id=$1',[body.request_id])).rows[0];
 assert.deepEqual(state,{notification_status:'sent',notification_attempts:1});
});

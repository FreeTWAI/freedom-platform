import {isDeepStrictEqual} from 'node:util';
import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import crypto,{randomBytes,randomUUID,hkdfSync,createHmac} from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import {Pool} from 'pg';
import {migrate} from '../../scripts/database.js';
import {seedLocal,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {tokenHash} from '../../modules/identity-membership/service.js';
import {totpCode} from '../../modules/identity-membership/totp.js';
import {mailForLoginCode} from '../../modules/identity-membership/email-code.js';

const connectionString=process.env.TEST_DATABASE_URL;
assert.ok(connectionString&&/^\/fp_[a-z0-9_]+$/.test(new URL(connectionString).pathname));
const schema='fp_email_code_'+process.pid,admin=new Pool({connectionString});
const pool=new Pool({connectionString,options:`-c search_path=${schema} -c statement_timeout=10000`});
const origin='http://127.0.0.1:18641',secure='https://email.example.test';
const key=randomBytes(32),inbox=new Map<string,string>();
const options={emailCodeLoginEnabled:true,totpEncryptionKey:key.toString('base64'),
  emailCodeSender:async(to:string,subject:string,text:string)=>{
    const digits=/^自由工坊登入驗證碼 ([0-9]{6})$/.exec(subject)?.[1];
    if(digits&&text.includes(digits)&&text.includes('10 分鐘')&&text.includes('請忽略'))inbox.set(to,digits);
  }};
const app=createApp(pool,origin,'local',options);
const closed=createApp(pool,secure,'staging',{...options,registrationCommunityId:''});
const path='/auth/email-code',email=DEMO_USERS[0].email;
before(async()=>{
  await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);await seedLocal(pool);
  await pool.query('UPDATE users SET email_verified_at=now() WHERE email IN ($1,$2)',[email,DEMO_USERS[2].email]);
});
after(async()=>{inbox.clear();await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
beforeEach(async()=>{
  inbox.clear();
  await pool.query('TRUNCATE email_login_codes,auth_rate_limits,login_attempts,member_totp CASCADE');
});
async function post(route:string,body:unknown,cookie='',host=app,headers:Record<string,string>={}) {
  const base=host===closed?secure:origin;
  const response=await host.request(base+'/api/v1'+route,{method:'POST',headers:{
    Origin:base,'Content-Type':'application/json',Cookie:cookie,...headers},body:JSON.stringify(body)});
  return {status:response.status,data:await response.json() as any,cookies:response.headers.getSetCookie(),cache:response.headers.get('Cache-Control')};
}
async function issue(address=email,previous='',host=app){
  inbox.delete(address.toLowerCase());
  const response=await post(path,{email:address},previous,host);
  assert.equal(response.status,202);assert.deepEqual(response.data,{requested:true});assert.equal(response.cache,'no-store');
  const header=response.cookies[0],cookie=header.split(';')[0],code=inbox.get(address.toLowerCase());
  assert.ok(code&&/^[0-9]{6}$/.test(code));
  return {email:address,code,header,cookie,host};
}
type Proof=Awaited<ReturnType<typeof issue>>;
function verify(p:Proof,overrides:Record<string,unknown>={}){
  return post(path+'/verify',{email:p.email,code:p.code,...overrides},p.cookie,p.host);
}
function invalid(r:Awaited<ReturnType<typeof verify>>) {
  assert.equal(r.status,400);assert.equal(r.data.code,'invalid_code');
  assert.equal(r.data.detail,'驗證碼錯誤或已過期，請重新取得。');assert.equal(r.cookies.length,0);
}
function throttled(r:Awaited<ReturnType<typeof post>>){
  assert.equal(r.status,429);assert.equal(r.data.code,'auth_rate_limited');assert.equal(r.data.detail,'操作次數過多，請稍後再試。');assert.equal(r.cookies.length,0);
}
async function wrongGuessCount(){
  const bucket=tokenHash('email-code-wrong/'+(await stored()).email_hash);
  return (await pool.query('SELECT attempts FROM auth_rate_limits WHERE bucket=$1',[bucket])).rows[0]?.attempts??0;
}
const stored=async()=> (await pool.query('SELECT *,expires_at-created_at=interval \'10 min\' AS ttl FROM email_login_codes')).rows[0];
const cooldown=()=>pool.query("UPDATE auth_rate_limits SET window_start=now()-interval '61 seconds' WHERE bucket=$1",[tokenHash('email-code-minute/'+email)]);
const wrong=(p:Proof)=>p.code==='000000'?'000001':'000000';

test('disabled by default, fail closed on incomplete injection, ordinary guest transport',async()=>{
  const off=createApp(pool,origin,'local');
  for(const [host,enabled] of [[off,false],[app,true]] as const){
    const site=await host.request(origin+'/api/v1/site');
    assert.equal((await site.json() as any).email_code_login_enabled,enabled);
    assert.equal(host.routes.some(r=>r.path==='/api/v1'+path),enabled);
  }
  for(const override of [{emailCodeSender:undefined},{totpEncryptionKey:undefined},{totpEncryptionKey:'bad'}])
    assert.throws(()=>createApp(pool,origin,'local',{...options,...override}));
  assert.equal((await post(path,{email},'',app,{Origin:secure})).status,403);
  assert.equal((await post(path,{email},'',app,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await post(path,{email,extra:true})).status,422);
  assert.equal((await post(path,{email:'invalid'})).status,422);
  assert.equal(inbox.size,0);
  assert.ok(mailForLoginCode('000003').text.includes('000003'));
});

test('private proof storage, replacement, independent browser and one-use signup race',async()=>{
  const address='signup@example.test',first=await issue(address.toUpperCase());
  assert.ok(/^freedom_local_email_code=[\w-]{43}$/.test(first.cookie));
  for(const attribute of ['HttpOnly','SameSite=Strict','Path=/','Max-Age=600'])assert.ok(first.header.includes(attribute));
  assert.ok(!/Domain|Secure/i.test(first.header));
  const row=await stored(),flow=tokenHash(first.cookie.split('=')[1]);
  const derived=Buffer.from(hkdfSync('sha256',key,'','freedom.email-code.v1',32));
  const mac=(...fields:string[])=>createHmac('sha256',derived).update(JSON.stringify(['freedom.email-code.v1',origin,...fields])).digest('hex');
  assert.ok(row.ttl&&row.flow_hash===flow&&row.email_hash===mac('email',address)&&row.code_hash===mac('code',flow,row.email_hash,first.code));
  const second=await issue('another@example.test',first.cookie);
  invalid(await verify(first));assert.ok(second.cookie!==first.cookie);
  const winners=await Promise.all([verify(second),verify(second)]);
  assert.deepEqual(winners.map(r=>r.status).sort(),[200,400]);
  const result=winners.find(r=>r.status===200)!;
  assert.ok(result.data.registered&&result.data.needs_display_name&&result.data.csrf_token);
  assert.ok(result.cookies.some(c=>c.startsWith('freedom_local_email_code=')&&c.includes('Max-Age=0')));
  const user=(await pool.query('SELECT * FROM users WHERE email=$1',[second.email])).rows[0];
  assert.ok(user.password_hash===null&&user.email_verified_at&&user.onboarding_required&&!user.onboarding_completed_at);
  assert.match(user.display_name,/^新夥伴 [0-9a-f]{8}$/);
  invalid(await verify(second));
  await pool.query('TRUNCATE auth_rate_limits');
  const next=await verify(await issue(second.email));assert.equal(next.status,200);
  assert.equal(next.data.registered,false);assert.equal(next.data.needs_display_name,false);
});

test('registration at verify, HTTPS cookie and existing account login with registration closed',async()=>{
  const pending=await issue('missing@example.test','',closed);
  assert.ok(pending.cookie.startsWith('__Host-freedom_email_code=')&&pending.header.includes('Secure'));
  invalid(await verify(pending));
  const p=await issue('existing@example.test','',closed);
  await pool.query('UPDATE users SET email=$1 WHERE user_id=$2',[p.email,DEMO_USERS[2].user_id]);
  try {
    const result=await verify(p);assert.equal(result.status,200);assert.equal(result.data.registered,false);
    assert.ok(result.cookies.some(c=>c.includes('Secure')&&c.includes('Max-Age=0')));
  }finally{await pool.query('UPDATE users SET email=$1 WHERE user_id=$2',[DEMO_USERS[2].email,DEMO_USERS[2].user_id]);}
});

test('missing, duplicate, malformed and mismatched proofs perform both MACs and comparisons without spending attempts',async t=>{
  const p=await issue();
  const mac=t.mock.method(crypto,'createHmac'),compare=t.mock.method(crypto,'timingSafeEqual');
  syncBuiltinESMExports();
  try{
    for(const candidate of [{...p,cookie:''},{...p,cookie:p.cookie+'; '+p.cookie},{...p,cookie:p.cookie+'='},
      {...p,cookie:'freedom_local_email_code='+randomBytes(32).toString('base64url')},{...p,email:'different@example.test'}]){
      mac.mock.resetCalls();compare.mock.resetCalls();invalid(await verify(candidate));
      assert.equal(mac.mock.callCount(),2);assert.equal(compare.mock.callCount(),2);
    }
  }finally{mac.mock.restore();compare.mock.restore();syncBuiltinESMExports();}
  assert.equal((await stored()).attempts,0);
  assert.equal(await wrongGuessCount(),0);
  for(const code of ['1',null,3,wrong(p)])invalid(await verify(p,{code}));
  assert.equal((await stored()).attempts,4);
  assert.equal((await verify(p)).status,200);
  assert.equal(await wrongGuessCount(),4);
});

test('fifth wrong guess burns the proof, expired proofs and login lockout reject correct digits',async()=>{
  const p=await issue();
  await Promise.all(Array.from({length:5},async()=>invalid(await verify(p,{code:wrong(p)}))));
  assert.equal((await stored()).attempts,5);assert.ok((await stored()).consumed_at);invalid(await verify(p));
  assert.equal((await pool.query('SELECT * FROM login_attempts')).rowCount,0);
  await cooldown();const expired=await issue(email,p.cookie);
  await pool.query("UPDATE email_login_codes SET created_at=now()-interval '11 minutes',expires_at=now()-interval '1 minute'");
  invalid(await verify(expired));
  await cooldown();const locked=await issue(email,expired.cookie);
  await pool.query('INSERT INTO login_attempts VALUES($1,10,now())',[tokenHash(email)]);
  invalid(await verify(locked));
});

async function spendGuesses(count:number){
  let previous='';
  while(count>0){
    if(previous)await cooldown();
    const p=await issue(email,previous);
    for(let i=0;i<Math.min(count,5);i++)invalid(await verify(p,{code:wrong(p)}));
    count-=5;previous=p.cookie;
  }
  await cooldown();
  return issue(email,previous);
}

for(const correct of [true,false])test(`20 wrong codes across four flows burn the next ${correct?'correct':'wrong'} proof for this address`,async()=>{
  const p=await spendGuesses(20);
  assert.equal(await wrongGuessCount(),20);
  throttled(await verify(p,{email:email.toUpperCase(),code:correct?p.code:wrong(p)}));
  assert.ok((await stored()).consumed_at);assert.equal((await stored()).attempts,0);
  assert.equal(await wrongGuessCount(),20);
  throttled(await verify(p));
  assert.equal((await verify(await issue(DEMO_USERS[2].email))).status,200);
  await pool.query("UPDATE auth_rate_limits SET window_start=clock_timestamp()-interval '24 hours'");
  invalid(await verify(p));
  assert.equal((await verify(await issue())).status,200);
});

test('a correct code just below the daily limit signs in without spending the last guess',async()=>{
  const p=await spendGuesses(19);
  assert.equal((await verify(p)).status,200);
  assert.equal(await wrongGuessCount(),19);
});

test('network verify limit rejects request 121 before locking the proof',async()=>{
  const p=await issue();
  for(let i=0;i<120;i++)invalid(await verify({...p,cookie:''}));
  const lock=await pool.connect();
  try{
    await lock.query('BEGIN');
    await lock.query('SELECT 1 FROM email_login_codes FOR UPDATE');
    throttled(await verify(p));
  }finally{await lock.query('ROLLBACK');lock.release();}
  assert.equal((await stored()).attempts,0);assert.equal((await stored()).consumed_at,null);
  await pool.query("UPDATE auth_rate_limits SET window_start=clock_timestamp()-interval '1 hour'");
  assert.equal((await verify(p)).status,200);
});

test('network, global, normalized minute and hour quotas and login budget only after proof',async()=>{
  const p=await issue();throttled(await post(path,{email:email.toUpperCase()},p.cookie));
  invalid(await verify(p,{code:wrong(p)}));
  assert.equal((await pool.query('SELECT * FROM auth_rate_limits')).rowCount,6);
  assert.equal(await wrongGuessCount(),1);
  for(let i=0;i<4;i++){await cooldown();await issue();}
  await cooldown();throttled(await post(path,{email}));
  await pool.query('UPDATE auth_rate_limits SET attempts=500 WHERE bucket=$1',[tokenHash('email-code-global/global')]);
  throttled(await post(path,{email:'global@example.test'}));
  await pool.query('TRUNCATE auth_rate_limits');
  await Promise.all(Array.from({length:19},(_,i)=>issue('network'+i+'@example.test')));
  const last=await Promise.all([20,21].map(i=>post(path,{email:'network'+i+'@example.test'})));
  assert.deepEqual(last.map(r=>r.status).sort(),[202,429]);throttled(last.find(r=>r.status===429)!);
  await pool.query('INSERT INTO auth_rate_limits(bucket,attempts,window_start) VALUES($1,240,now())',[tokenHash('login-global/global')]);
  throttled(await verify(p));
});

test('password session rotation, verification timestamp and provider failure privacy',async t=>{
  const info=t.mock.method(console,'info',()=>{}),failure=t.mock.method(console,'error',()=>{});
  const prior=await post('/auth/login',{email,password:DEMO_PASSWORD}),another=await post('/auth/login',{email,password:DEMO_PASSWORD});
  const p=await issue();
  const login=await verify({...p,cookie:p.cookie+'; '+prior.cookies[0].split(';')[0]});
  assert.equal(login.status,200);
  for(const [session,status] of [[prior,401],[another,200]] as const){
    const r=await app.request(origin+'/api/v1/session',{headers:{Cookie:session.cookies[0].split(';')[0]}});
    assert.equal(r.status,status);
  }
  assert.equal((await post('/auth/login',{email,password:DEMO_PASSWORD})).status,200);
  assert.ok((await pool.query('SELECT email_verified_at FROM users WHERE email=$1',[email])).rows[0].email_verified_at);
  const failing=createApp(pool,origin,'local',{...options,emailCodeSender:async()=>{throw new Error('offline');}});
  const r=await post(path,{email:'undelivered@example.test'},'',failing);
  assert.equal(r.status,202);assert.deepEqual(r.data,{requested:true});
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM email_login_codes WHERE consumed_at IS NULL')).rows[0].n,1);
  const logged=(outcome:string)=>[{event:'email_code_login',outcome}];
  assert.ok(isDeepStrictEqual(failure.mock.calls.map(c=>c.arguments),[logged('send_failed')]));
  assert.ok(isDeepStrictEqual(info.mock.calls.map(c=>c.arguments),['delivered','requested','signed_in','requested'].map(logged)));
});

test('only a correct proof discloses an unverified account and leaves its sessions untouched',async t=>{
  const address=DEMO_USERS[1].email;
  const prior=await post('/auth/login',{email:address,password:DEMO_PASSWORD});
  assert.equal(prior.status,200);
  const account=async()=> (await pool.query('SELECT * FROM users WHERE email=$1',[address])).rows[0];
  const sessions=async()=> (await pool.query('SELECT * FROM sessions ORDER BY token_hash')).rows;
  const before=await account(),active=await sessions();
  assert.equal(before.email_verified_at,null);
  const p=await issue(address);
  invalid(await verify(p,{code:wrong(p)}));
  assert.equal((await stored()).attempts,1);assert.equal((await stored()).consumed_at,null);
  const info=t.mock.method(console,'info',()=>{});
  const result=await verify({...p,cookie:p.cookie+'; '+prior.cookies[0].split(';')[0]});
  assert.equal(result.status,409);assert.equal(result.data.code,'email_unverified_account');
  assert.equal(result.data.detail,'這個 Email 的帳號還沒完成 Email 驗證。請改用密碼登入，或用「忘記密碼」重設密碼。');
  assert.equal(result.cookies.length,0);assert.ok((await stored()).consumed_at);
  assert.ok(isDeepStrictEqual(info.mock.calls.map(c=>c.arguments),[[{event:'email_code_login',outcome:'unverified_account'}]]));
  assert.ok(isDeepStrictEqual(await account(),before));
  assert.ok(isDeepStrictEqual(await sessions(),active));
  invalid(await verify(p));
});

async function enrollTotp(address:string){
  const secret='A'.repeat(32),counter=Math.floor(Date.now()/30000);
  const session=await post('/auth/login',{email:address,password:DEMO_PASSWORD});
  const enrolled=await post('/me/totp/enable',{password:DEMO_PASSWORD,secret,code:totpCode(secret,counter)},session.cookies[0].split(';')[0],app,
    {'X-CSRF-Token':session.data.csrf_token,'Idempotency-Key':randomUUID()});
  assert.equal(enrolled.status,200);
  return {secret,counter,enrolled};
}

test('a correct proof for an unverified account stops before TOTP',async()=>{
  const address=DEMO_USERS[1].email;
  await enrollTotp(address);
  const counters=async()=> (await pool.query('SELECT failures,last_counter FROM member_totp')).rows[0];
  const before=await counters();
  const result=await verify(await issue(address),{totp_code:'wrong'});
  assert.equal(result.status,409);assert.equal(result.data.code,'email_unverified_account');
  assert.ok((await stored()).consumed_at);assert.equal((await stored()).attempts,0);
  assert.deepEqual(await counters(),before);
});

test('TOTP continuation, replay, backup code and independent shared failure budget',async()=>{
  const {secret,counter,enrolled}=await enrollTotp(email);
  const encrypted=(await pool.query('SELECT secret_ciphertext FROM member_totp')).rows[0].secret_ciphertext;
  const p=await issue(),pending=await verify(p);
  assert.equal(pending.status,200);assert.deepEqual(pending.data,{totp_required:true});assert.equal(pending.cookies.length,0);
  assert.equal((await stored()).attempts,0);assert.equal((await stored()).consumed_at,null);
  const unavailable=createApp(pool,origin,'local',{...options,totpEncryptionKey:randomBytes(32).toString('base64')});
  invalid(await verify({...p,host:unavailable}));
  await pool.query('UPDATE member_totp SET secret_ciphertext=$1',[randomBytes(64).toString('base64')]);
  const badKey=await verify(p,{totp_code:'wrong'});
  assert.equal(badKey.status,503);assert.equal(badKey.data.code,'totp_unavailable');
  await pool.query('UPDATE member_totp SET secret_ciphertext=$1',[encrypted]);
  const failure=await verify(p,{totp_code:'wrong'});
  assert.equal(failure.status,401);assert.equal(failure.data.code,'invalid_totp');
  assert.equal(await wrongGuessCount(),0);
  assert.equal((await stored()).attempts,1);assert.equal((await pool.query('SELECT failures FROM member_totp')).rows[0].failures,1);
  const otp=totpCode(secret,counter+1);
  const race=await Promise.all([verify(p,{totp_code:otp}),verify(p,{totp_code:otp})]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,400]);
  await cooldown();const b=await issue(email,p.cookie);
  assert.equal((await verify(b,{totp_code:otp})).status,401);
  const backup=enrolled.data.backup_codes[0];
  assert.equal((await verify(b,{totp_code:backup})).status,200);
  await cooldown();const blocked=await issue(email,b.cookie);
  assert.equal((await verify(blocked,{totp_code:backup})).status,401);
  for(let attempt=2;attempt<=5;attempt++)assert.equal((await verify(blocked,{totp_code:'wrong'})).status,401);
  assert.equal((await stored()).attempts,5);assert.ok((await stored()).consumed_at);
  invalid(await verify(blocked,{totp_code:enrolled.data.backup_codes[1]}));
  await cooldown();const throttled=await issue(email,blocked.cookie);
  await pool.query('UPDATE member_totp SET failures=10');
  const limit=await verify(throttled,{totp_code:otp});assert.equal(limit.status,429);assert.equal(limit.data.code,'totp_rate_limited');
});

test('resend invalidates only the presented browser and two signup proofs create a single account',async()=>{
  const address='two-browsers@example.test',first=await issue(address);
  await pool.query("UPDATE auth_rate_limits SET window_start=now()-interval '61 seconds'");
  const replaced=await issue(address,first.cookie);
  invalid(await verify(first));
  await pool.query("UPDATE auth_rate_limits SET window_start=now()-interval '61 seconds'");
  const independent=await issue(address);
  const results=await Promise.all([verify(replaced),verify(independent)]);
  assert.ok(results.every(r=>r.status===200));
  assert.equal(results.filter(r=>r.data.registered).length,1);
  assert.equal(results[0].data.user.user_id,results[1].data.user.user_id);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE email=$1',[address])).rowCount,1);
});

test('expiry during a user lock wait rolls back login, verification and audit writes',async()=>{
  const address=DEMO_USERS[1].email,p=await issue(address),lock=await pool.connect();
  const counts=async()=> (await pool.query('SELECT (SELECT count(*) FROM sessions) AS sessions,(SELECT count(*) FROM transition_journal) AS journal')).rows[0];
  const before=await counts();
  await pool.query('UPDATE users SET email_verified_at=NULL WHERE email=$1',[address]);
  try{
    await lock.query('BEGIN');
    const {pid}=(await lock.query('SELECT pg_backend_pid() AS pid FROM users WHERE email=$1 FOR UPDATE',[address])).rows[0];
    await pool.query("UPDATE email_login_codes SET created_at=now()-interval '598 seconds',expires_at=now()+interval '2 seconds'");
    const pending=verify(p);
    let blocked=false;
    for(let i=0;i<100&&!blocked;i++){
      blocked=Boolean((await admin.query('SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rowCount);
      if(!blocked)await new Promise(resolve=>setTimeout(resolve,10));
    }
    await pool.query('SELECT pg_sleep(greatest(0,extract(epoch FROM expires_at-clock_timestamp()))+0.05) FROM email_login_codes');
    await lock.query('COMMIT');
    invalid(await pending);assert.ok(blocked);
    assert.deepEqual(await counts(),before);
    assert.equal((await pool.query('SELECT email_verified_at FROM users WHERE email=$1',[address])).rows[0].email_verified_at,null);
  }finally{await lock.query('ROLLBACK');lock.release();}
});

test('inactive member and exhausted signup budget refuse a correct mailbox proof',async()=>{
  const address=DEMO_USERS[1].email;
  await pool.query('UPDATE users SET active=false WHERE email=$1',[address]);
  try{
    const proof=await issue(address);
    invalid(await verify(proof));assert.ok((await stored()).consumed_at);
  }finally{await pool.query('UPDATE users SET active=true WHERE email=$1',[address]);}
  const signup=await issue('later@example.test');
  await pool.query('INSERT INTO auth_rate_limits(bucket,attempts,window_start) VALUES($1,100,now())',[tokenHash('registration-global/global')]);
  const result=await verify(signup);
  assert.equal(result.status,429);assert.equal(result.data.code,'auth_rate_limited');
  assert.equal((await pool.query('SELECT 1 FROM users WHERE email=$1',[signup.email])).rowCount,0);
});

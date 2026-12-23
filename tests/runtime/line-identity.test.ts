import assert from 'node:assert/strict';
import {after,before,beforeEach,test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {createApp,nodeRuntime} from '../../apps/platform-api/src/app.js';
import {workerRuntime,type WorkerEnv} from '../../apps/platform-api/src/worker.js';
import {migrate} from '../../scripts/database.js';
import {seedLocal,DEMO_USERS,DEMO_PASSWORD} from '../../packages/testing/seed.js';
import {googleIdentityStatus,unlinkGoogleIdentity,finishGoogleTotp,activateGoogleLogin} from '../../modules/identity-membership/google/service.js';
import {login,tokenHash} from '../../modules/identity-membership/service.js';
import {totpCode} from '../../modules/identity-membership/totp.js';
const connectionString=process.env.TEST_DATABASE_URL;
if(!connectionString||!/^\/fp_[a-z0-9_]+$/.test(new URL(connectionString).pathname))throw Error('Explicit isolated fp_* TEST_DATABASE_URL required');
const schema=`fp_line_identity_${process.pid}_${Date.now()}`,admin=new Pool({connectionString}),pool=new Pool({connectionString,options:`-c search_path=${schema}`});
const origin='http://127.0.0.1:4310',subject='U'+'a'.repeat(32),key=Buffer.alloc(32,0x74).toString('base64');
let payload:Record<string,unknown>,verifyStatus=200,throws=false,oversized=false,malformed=false,calls=0;
const line={channelId:'line-test-channel',liffId:'test-liff',transport:async(input:RequestInfo|URL,init?:RequestInit)=>{
 calls++;assert.equal(String(input),'https://api.line.me/oauth2/v2.1/verify');assert.equal(init?.redirect,'manual');assert.ok(init?.signal);assert.equal(new URLSearchParams(String(init?.body)).get('client_id'),line.channelId);
 if(throws)throw Error('synthetic transport failure');return new Response(oversized?' '.repeat(65537):malformed?'{':JSON.stringify(payload),{status:verifyStatus});
}};
const app=createApp(pool,origin,'local',{lineEnabled:true,line,totpEncryptionKey:key});
const off=createApp(pool,origin,'local',{lineEnabled:false,line});
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrate(pool);await seedLocal(pool);});
beforeEach(async()=>{await pool.query('TRUNCATE member_login_identities CASCADE');await pool.query('TRUNCATE member_totp CASCADE');await pool.query('TRUNCATE auth_rate_limits,login_attempts');payload={aud:line.channelId,iss:'https://access.line.me',exp:Math.floor(Date.now()/1000)+300,sub:subject};verifyStatus=200;throws=false;oversized=false;malformed=false;calls=0;});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
async function req(path:string,body?:unknown,headers:Record<string,string>={},api=app){const response=await api.request(origin+'/api/v1'+path,{method:body===undefined?'GET':'POST',headers:{Origin:origin,...body===undefined?{}:{'Content-Type':'application/json','Idempotency-Key':randomUUID()},...headers},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,data:await response.json() as any,response};}
async function member(index=0){const r=await req('/auth/login',{email:DEMO_USERS[index].email,password:DEMO_PASSWORD});assert.equal(r.status,200);return {Cookie:r.response.headers.getSetCookie().find(x=>x.startsWith('freedom_local_session='))!.split(';')[0],'X-CSRF-Token':r.data.csrf_token};}
async function identity(provider='line',index=0,sub=subject){return (await pool.query('INSERT INTO member_login_identities(provider,subject,user_id,community_id) SELECT $1,$2,user_id,community_id FROM users WHERE user_id=$3 RETURNING identity_id',[provider,sub,DEMO_USERS[index].user_id])).rows[0].identity_id;}
test('flag off hides every LINE route and site reports false; config exposes only public LIFF ID',async()=>{
 for(const [path,body] of [['/auth/line/config',undefined],['/auth/line/session',{id_token:'opaque'}],['/me/line',undefined],['/me/line/link',{}],['/me/line/unlink',{}],['/line/webhook',{}]] as const)assert.equal((await req(path,body,{},off)).status,404,path);
 assert.equal((await req('/site',undefined,{},off)).data.line_enabled,false);assert.deepEqual((await req('/auth/line/config')).data,{enabled:true,liff_id:line.liffId});assert.equal(calls,0);
});
test('linked session uses ordinary cookie and sessionView, revokes old cookie; unlinked is 404',async()=>{
 assert.equal((await req('/auth/line/session',{id_token:'opaque'})).data.code,'line_not_linked');await identity();const old=await member(1);
 const r=await req('/auth/line/session',{id_token:'opaque'},old);assert.equal(r.status,200);assert.equal(r.data.user.user_id,DEMO_USERS[0].user_id);assert.equal(typeof r.data.csrf_token,'string');assert.match(r.response.headers.get('set-cookie')!,/HttpOnly/);assert.match(r.response.headers.get('set-cookie')!,/SameSite=Strict/);assert.equal((await req('/session',undefined,old)).status,401);
 const cookie=r.response.headers.getSetCookie().find(x=>x.startsWith('freedom_local_session='))!.split(';')[0];assert.equal((await req('/session',undefined,{Cookie:cookie})).status,200);
});
test('verified claims reject wrong aud, iss, expired exp and malformed subject without a session',async()=>{
 await identity();for(const change of [{aud:'wrong'},{iss:'https://evil.example'},{exp:Math.floor(Date.now()/1000)-1},{sub:'bad'},{sub:subject+'\n'},{exp:'9999999999'}]){const saved={...payload};Object.assign(payload,change);const r=await req('/auth/line/session',{id_token:'opaque'});assert.equal(r.status,401);assert.equal(r.data.code,'invalid_line_token');assert.equal(r.response.headers.get('set-cookie'),null);payload=saved;}
});
test('non-200 verifier, transport failure, oversized and malformed answers are bounded and sanitized',async()=>{
 verifyStatus=400;assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,401);verifyStatus=503;assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,503);verifyStatus=200;
 for(const mode of ['throw','oversized','malformed']){throws=mode==='throw';oversized=mode==='oversized';malformed=mode==='malformed';const r=await req('/auth/line/session',{id_token:'opaque'});assert.equal(r.status,503);assert.equal(r.data.code,'line_unavailable');assert.equal(r.data.detail,'目前無法連線到 LINE，請稍後再試。');}
});
test('link requires current password and CSRF, conflicts retain revoked ownership; unlink and status',async()=>{
 const a=await member(),b=await member(1);assert.equal((await req('/me/line/link',{id_token:'opaque',password:DEMO_PASSWORD},{Cookie:a.Cookie})).status,403);
 assert.equal((await req('/me/line/link',{id_token:'opaque',password:'wrong'},a)).status,403);
 assert.equal((await req('/me/line/link',{id_token:'opaque',password:DEMO_PASSWORD},a)).status,200);
 const {identity_id}=(await pool.query("SELECT identity_id FROM member_login_identities WHERE provider='line' AND revoked_at IS NULL")).rows[0];
 assert.deepEqual((await req('/me/line',undefined,a)).data,{enabled:true,linked:true,identity_id});
 assert.equal((await req('/me/line/link',{id_token:'opaque',password:DEMO_PASSWORD},a)).status,409);assert.equal((await req('/me/line/link',{id_token:'opaque',password:DEMO_PASSWORD},b)).data.code,'line_identity_in_use');
 assert.equal((await req('/me/line/unlink',{password:'wrong',identity_id},a)).status,403);assert.equal((await req('/me/line/unlink',{password:DEMO_PASSWORD,identity_id},a)).status,200);assert.deepEqual((await req('/me/line',undefined,a)).data,{enabled:true,linked:false,identity_id:null});assert.equal((await req('/me/line/link',{id_token:'opaque',password:DEMO_PASSWORD},b)).status,409);assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,404);
});
test('replaying a LINE unlink cannot revoke the replacement identity',async()=>{
 const headers=await member(),password=DEMO_PASSWORD;
 const status=async()=>(await req('/me/line',undefined,headers)).data;
 const link=async()=>{
  assert.equal((await req('/me/line/link',{id_token:'opaque',password},headers)).status,200);
  const current=await status();assert.ok(current.identity_id);return current;
 };
 const first=await link(),body={password,identity_id:first.identity_id};
 assert.equal((await req('/me/line/unlink',body,headers)).status,200);
 payload.sub='U'+'b'.repeat(32);
 const second=await link();assert.notEqual(second.identity_id,first.identity_id);
 const stale=await req('/me/line/unlink',body,headers);
 assert.equal(stale.status,409);
 assert.deepEqual(stale.data,{type:'about:blank',title:'line_identity_changed',status:409,code:'line_identity_changed',detail:'LINE 連結已變更，請重新讀取目前狀態；不會解除較新的連結。'});
 assert.deepEqual(await status(),second);
 const missing=await req('/me/line/unlink',{password},headers);
 assert.equal(missing.status,422);assert.equal(missing.data.code,'validation_failed');
 assert.equal((await req('/me/line/unlink',{password,identity_id:second.identity_id},headers)).status,200);
 assert.deepEqual(await status(),{enabled:true,linked:false,identity_id:null});
});
test('LINE and Google lookups/unlink are isolated by provider at every identity read',async()=>{
 const a=await login(pool,DEMO_USERS[0].email,DEMO_PASSWORD),lineId=await identity();assert.equal((await googleIdentityStatus(pool,a.actor)).linked,false);
 await assert.rejects(unlinkGoogleIdentity(pool,a.actor,DEMO_PASSWORD,lineId),{code:'google_identity_changed'});assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,200);
 await pool.query('DELETE FROM member_login_identities');const googleId=await identity('google');assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,404);const headers=await member();assert.equal((await req('/me/line',undefined,headers)).data.linked,false);assert.equal((await req('/me/line/unlink',{password:DEMO_PASSWORD,identity_id:googleId},headers)).status,409);assert.equal((await googleIdentityStatus(pool,a.actor)).linked,true);
});
test('Google MFA and activation proofs cannot promote a LINE identity generation',async()=>{
 const identityId=await identity(),userId=DEMO_USERS[0].user_id;
 const user=(await pool.query('SELECT password_hash FROM users WHERE user_id=$1',[userId])).rows[0];
 const credential=tokenHash(user.password_hash),verifier='v'.repeat(43),challenge='c'.repeat(43),activation='a'.repeat(43),cookie='s'.repeat(43);
 const options={enabled:true,clientId:'synthetic-google',clientSecret:'synthetic-secret'};
 await pool.query('INSERT INTO google_login_challenges(challenge_hash,origin_state_hash,identity_id,user_id,browser_hash,credential_hash) VALUES($1,$2,$3,$4,$5,$6)',[tokenHash(challenge),'synthetic-state',identityId,userId,tokenHash(verifier),credential]);
 await assert.rejects(finishGoogleTotp(pool,options,{challenge,verifier,code:'123456'},key),{code:'google_flow_expired'});
 await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at,last_seen_at) VALUES($1,$2,$3,clock_timestamp(),NULL,NULL)',[tokenHash(cookie),userId,'synthetic-csrf']);
 await pool.query('INSERT INTO google_login_activations(activation_hash,session_hash,identity_id,browser_hash,origin_state_hash,credential_hash,account_version,registered) SELECT $1,$2,$3,$4,$5,$6,aggregate_version,false FROM member_accounts WHERE user_id=$7',[tokenHash(activation),tokenHash(cookie),identityId,tokenHash(verifier),'synthetic-state',credential,userId]);
 await assert.rejects(activateGoogleLogin(pool,options,{activation,verifier,rawSession:cookie}),{code:'google_flow_expired'});
 assert.equal((await pool.query('SELECT created_at FROM sessions WHERE token_hash=$1',[tokenHash(cookie)])).rows[0].created_at,null);
});
test('TOTP and backup codes use the password-login refusal codes and persisted failure budget',async()=>{
 const a=await member();await identity();const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';const enrolled=await req('/me/totp/enable',{password:DEMO_PASSWORD,secret,code:totpCode(secret,Math.floor(Date.now()/30000))},a);assert.equal(enrolled.status,200);
 assert.equal((await req('/auth/line/session',{id_token:'opaque'})).data.code,'totp_required');assert.equal((await req('/auth/line/session',{id_token:'opaque',code:'000000'})).data.code,'invalid_totp');
 const success=await req('/auth/line/session',{id_token:'opaque',code:enrolled.data.backup_codes[0]});assert.equal(success.status,200);
 assert.equal((await req('/auth/line/session',{id_token:'opaque',code:enrolled.data.backup_codes[0]})).data.code,'invalid_totp');await pool.query('UPDATE member_totp SET failures=10 WHERE user_id=$1',[DEMO_USERS[0].user_id]);assert.equal((await req('/auth/line/session',{id_token:'opaque',code:'123456'})).data.code,'totp_rate_limited');
});
test('session network rate limit runs before the verifier',async()=>{
 for(let i=0;i<60;i++)assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,404);assert.equal((await req('/auth/line/session',{id_token:'opaque'})).status,429);assert.equal(calls,60);
});
test('Node and Worker flags are exact, require both settings, and never borrow host environment',()=>{
 const saved={...process.env};try{process.env.FREEDOM_LINE_ENABLED='true';process.env.LINE_LOGIN_CHANNEL_ID='node';process.env.LINE_LIFF_ID='node-liff';assert.equal(nodeRuntime('local',origin).line?.channelId,'node');assert.equal(nodeRuntime('local',origin,{lineEnabled:false,line}).line,undefined);
 const config={freedomEnv:'local' as const,origin,release:null,trustConnectingIp:false};assert.equal(workerRuntime({} as WorkerEnv,config).line,undefined);
 for(const flag of ['false','TRUE','1',' true'])assert.equal(workerRuntime({FREEDOM_LINE_ENABLED:flag,LINE_LOGIN_CHANNEL_ID:'worker',LINE_LIFF_ID:'liff'} as WorkerEnv,config).line,undefined);
 assert.equal(workerRuntime({FREEDOM_LINE_ENABLED:'true',LINE_LOGIN_CHANNEL_ID:'worker',LINE_LIFF_ID:'liff'} as WorkerEnv,config).line?.channelId,'worker');assert.equal(workerRuntime({FREEDOM_LINE_ENABLED:'true',LINE_LOGIN_CHANNEL_ID:'worker'} as WorkerEnv,config).line,undefined);
 }finally{for(const name of ['FREEDOM_LINE_ENABLED','LINE_LOGIN_CHANNEL_ID','LINE_LIFF_ID']){if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];}}
});

import type {Pool} from 'pg';
import {z} from 'zod';
import {transaction} from '../../packages/db/index.js';
import {assertCurrentSessionClock,lockMemberSession,readWithMemberSession} from '../../packages/db/member-session.js';
import {Problem,requireCondition} from '../../packages/shared/problem.js';
import {createMemberSession,verifyMemberPassword,type Actor} from '../identity-membership/service.js';
import {consumeTotp,lockTotp} from '../identity-membership/totp.js';

export type LineOptions={channelId:string;liffId:string;channelSecret?:string;accessToken?:string;transport?:typeof fetch};
export function lineAvailable(line:LineOptions|undefined):line is LineOptions{return Boolean(line?.channelId&&line.liffId);}
const unavailable=()=>new Problem(503,'line_unavailable','目前無法連線到 LINE，請稍後再試。');
const invalid=()=>new Problem(401,'invalid_line_token','LINE 登入已失效，請重新開啟。');
/** Bound the bytes before decoding. Neither remote errors nor tokens enter logs. */
export async function lineResponseBytes(response:Response,limit:number){
 const reader=response.body?.getReader();if(!reader)return new Uint8Array();
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});throw unavailable();}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
export async function verifyLineIdentity(line:LineOptions,idToken:string){
 let answer:unknown;
 try{
  const response=await (line.transport??fetch)('https://api.line.me/oauth2/v2.1/verify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({id_token:idToken,client_id:line.channelId}).toString(),signal:AbortSignal.timeout(5000),redirect:'manual'});
  if(response.status!==200){void response.body?.cancel().catch(()=>{});if(response.status>=400&&response.status<500)throw invalid();throw unavailable();}
  answer=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await lineResponseBytes(response,65536)));
 }catch(error){if(error instanceof Problem&&error.code==='invalid_line_token')throw error;console.error('line_verify_failed');throw unavailable();}
 const verified=z.object({aud:z.literal(line.channelId),iss:z.literal('https://access.line.me'),exp:z.number().int().refine(value=>value>Math.floor(Date.now()/1000)),sub:z.string().length(33).regex(/^U[0-9a-f]{32}$/)}).safeParse(answer);
 if(!verified.success)throw invalid();return verified.data.sub;
}
export async function lineSession(pool:Pool,line:LineOptions,idToken:string,code?:string,encryptionKey?:string){
 const subject=await verifyLineIdentity(line,idToken);
 const result=await transaction(pool,async q=>{
  const candidate=(await q.query("SELECT user_id,identity_id FROM member_login_identities WHERE provider='line' AND subject=$1 AND revoked_at IS NULL",[subject])).rows[0];
  requireCondition(candidate,404,'line_not_linked','請先登入自由工坊並連結 LINE。');
  const user=(await q.query('SELECT * FROM users WHERE user_id=$1 AND active FOR UPDATE',[candidate.user_id])).rows[0];
  const linked=await q.query("SELECT 1 FROM member_login_identities WHERE provider='line' AND identity_id=$1 AND user_id=$2 AND subject=$3 AND revoked_at IS NULL FOR SHARE",[candidate.identity_id,candidate.user_id,subject]);
  requireCondition(user&&linked.rowCount,404,'line_not_linked','請先登入自由工坊並連結 LINE。');
  // Identical password-login check, locks, persisted budget and one-use code consumer.
  const configured=(await q.query('SELECT enabled FROM member_totp WHERE user_id=$1',[user.user_id])).rows[0];
  if(configured?.enabled){
   if(!code)return {totpRequired:true} as const;
   const row=await lockTotp(q,user.user_id);
   if(row.failures>=10)return {totpBlocked:true} as const;
   if(!await consumeTotp(q,user.user_id,row,code,encryptionKey)){
    await q.query('UPDATE member_totp SET failures=failures+1 WHERE user_id=$1',[user.user_id]);return {totpInvalid:true} as const;
   }
   await q.query('UPDATE member_totp SET failures=0 WHERE user_id=$1',[user.user_id]);
  }
  return createMemberSession(q,user);
 });
 if('totpRequired' in result)throw new Problem(401,'totp_required','請輸入驗證器的一次性驗證碼或備援碼。');
 if('totpBlocked' in result)throw new Problem(429,'totp_rate_limited','驗證嘗試過多，請稍後再試。');
 if('totpInvalid' in result)throw new Problem(401,'invalid_totp','驗證碼不正確或已使用。');
 return result;
}
export async function lineIdentityStatus(pool:Pool,actor:Actor){return readWithMemberSession(pool,actor,async q=>{
 const row=(await q.query("SELECT identity_id FROM member_login_identities WHERE provider='line' AND user_id=$1 AND community_id=$2 AND revoked_at IS NULL",[actor.user_id,actor.community_id])).rows[0];
 return {enabled:true,linked:Boolean(row),identity_id:row?.identity_id??null};
});}
export async function linkLineIdentity(pool:Pool,line:LineOptions,actor:Actor,idToken:string,password:string){
 const subject=await verifyLineIdentity(line,idToken);
 try{return await transaction(pool,async q=>{
  await lockMemberSession(q,actor,true);
  requireCondition(await verifyMemberPassword(q,actor.user_id,password),403,'password_verification_failed','目前密碼不正確。');
  const subjectRow=(await q.query("SELECT user_id FROM member_login_identities WHERE provider='line' AND subject=$1",[subject])).rows[0];
  requireCondition(!subjectRow||subjectRow.user_id===actor.user_id,409,'line_identity_in_use','這個 LINE 已連結其他會員。');
  const active=await q.query("SELECT 1 FROM member_login_identities WHERE provider='line' AND user_id=$1 AND revoked_at IS NULL",[actor.user_id]);
  requireCondition(!active.rowCount,409,'line_already_linked','此會員已連結 LINE，請先解除連結。');
  // Only this owner can explicitly create a new generation of their retained subject.
  await q.query("DELETE FROM member_login_identities WHERE provider='line' AND subject=$1 AND user_id=$2 AND revoked_at IS NOT NULL",[subject,actor.user_id]);
  await q.query("INSERT INTO member_login_identities(provider,subject,user_id,community_id) VALUES('line',$1,$2,$3)",[subject,actor.user_id,actor.community_id]);
  await assertCurrentSessionClock(q,actor);return {linked:true};
 });}catch(error){if((error as {code?:string}).code==='23505')throw new Problem(409,'line_identity_in_use','這個 LINE 已連結其他會員。');throw error;}
}
export async function unlinkLineIdentity(pool:Pool,actor:Actor,password:string,identityId:string){return transaction(pool,async q=>{
 await lockMemberSession(q,actor,true);requireCondition(await verifyMemberPassword(q,actor.user_id,password),403,'password_verification_failed','目前密碼不正確。');
 const changed=await q.query("UPDATE member_login_identities SET revoked_at=clock_timestamp() WHERE provider='line' AND identity_id=$3 AND user_id=$1 AND community_id=$2 AND revoked_at IS NULL",[actor.user_id,actor.community_id,identityId]);
 requireCondition(changed.rowCount===1,409,'line_identity_changed','LINE 連結已變更，請重新讀取目前狀態；不會解除較新的連結。');
 await assertCurrentSessionClock(q,actor);return {unlinked:true};
});}

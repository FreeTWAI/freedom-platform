import {createHmac,hkdfSync,randomBytes,randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {journal,transaction} from '../../packages/db/index.js';
import {Problem} from '../../packages/shared/problem.js';
import {assertRegistrationEmailAllowed,authRateLimitInTransaction,createRegisteredMember,emptyContacts,
  normalizeRegistrationEmail,registrationNickname,RegistrationInput} from './members.js';
import {finishLoginFactor,issueLoginSession,lockLoginAttempt,lockLoginUser,tokenHash} from './service.js';
import {keyBytes} from './totp.js';

const domain='freedom.email-code.v1';
const issueInput=RegistrationInput.pick({email:true});
const addressInput=issueInput.strip();
const verifyInput=issueInput.extend({code:z.string().regex(/^[0-9]{6}$/),totp_code:z.string().max(64).optional()});
const dummy=Buffer.alloc(32);
type Sender=(to:string,subject:string,text:string)=>Promise<void>;

type Outcome='requested'|'throttled'|'delivered'|'send_failed'|'invalid'|'unverified_account'|'totp_required'|'totp_failed'|'registered'|'signed_in'|'internal_failure';
export function logEmailCodeOutcome(outcome:Outcome) {
  const event={event:'email_code_login',outcome};
  if(outcome==='send_failed'||outcome==='internal_failure')console.error(event);
  else console.info(event);
}

export function createEmailCodeLogin(send:Sender|undefined,encryptionKey:string|undefined) {
  if(typeof send!=='function')throw new Error('email_code_login_unavailable');
  const key=Buffer.from(hkdfSync('sha256',keyBytes(encryptionKey),'',domain,32));
  function proof(origin:string,flowHash:string,email:string,code:string) {
    const mac=(...fields:string[])=>createHmac('sha256',key).update(JSON.stringify([domain,origin,...fields])).digest('hex');
    const emailHash=mac('email',email);
    return {emailHash,codeHash:mac('code',flowHash,emailHash,code)};
  }
  return {send,proof};
}
export type EmailCodeLogin=ReturnType<typeof createEmailCodeLogin>;
type CodeContext={
  login:EmailCodeLogin;origin:string;network:string;flow?:string;totpKey?:string;
  registration:boolean;communityId?:string;allowSingleCommunity:boolean;publicMode:boolean;
  afterResponse?:(job:()=>Promise<void>)=>void;
};
export function mailForLoginCode(code:string) {
  return {subject:`自由工坊登入驗證碼 ${code}`,text:`你的自由工坊登入驗證碼是 ${code}。\n驗證碼在 10 分鐘內有效，只能使用一次。\n如果不是你提出申請，請忽略這封信。`};
}

export async function requestEmailCode(pool:Pool,raw:unknown,ctx:CodeContext) {
  const email=normalizeRegistrationEmail(issueInput.parse(raw).email);
  const flow=randomBytes(32).toString('base64url'),flowHash=tokenHash(flow);
  const code=randomInt(1_000_000).toString().padStart(6,'0');
  const {emailHash,codeHash}=ctx.login.proof(ctx.origin,flowHash,email,code);
  await transaction(pool,async q=>{
    await authRateLimitInTransaction(q,'email-code-network',ctx.network,20,3600);
    await authRateLimitInTransaction(q,'email-code-minute',email,1,60);
    await authRateLimitInTransaction(q,'email-code-hour',email,5,3600);
    await authRateLimitInTransaction(q,'email-code-global','global',500,3600);
    await q.query('DELETE FROM email_login_codes WHERE flow_hash=$1',[ctx.flow?tokenHash(ctx.flow):null]);
    await q.query('INSERT INTO email_login_codes(flow_hash,email_hash,code_hash) VALUES($1,$2,$3)',[flowHash,emailHash,codeHash]);
  });
  // Never branch on account existence or expose delivery status to the caller.
  const deliver=async()=>{
    if(!ctx.allowSingleCommunity&&email.endsWith('@local.test'))return;
    const {subject,text}=mailForLoginCode(code);
    try {await ctx.login.send(email,subject,text);}
    catch {logEmailCodeOutcome('send_failed');return;}
    logEmailCodeOutcome('delivered');
  };
  if(ctx.afterResponse)ctx.afterResponse(deliver);
  else await deliver();
  return flow;
}

const invalid=()=>new Problem(400,'invalid_code','驗證碼錯誤或已過期，請重新取得。');
type StoredProof={email_hash:string;code_hash:string;consumed_at:Date|null};
function compareEmailProof(expected:{emailHash:string;codeHash:string},row?:StoredProof) {
  // Compare both tags even for a missing flow, malformed input or a wrong mailbox.
  const emailMatches=timingSafeEqual(Buffer.from(expected.emailHash,'hex'),row?Buffer.from(row.email_hash,'hex'):dummy);
  const codeMatches=timingSafeEqual(Buffer.from(expected.codeHash,'hex'),row?Buffer.from(row.code_hash,'hex'):dummy);
  return {emailMatches,codeMatches};
}
async function failedAttempt(q:PoolClient,flowHash:string) {
  await q.query(`UPDATE email_login_codes SET attempts=attempts+1,
    consumed_at=CASE WHEN attempts=4 THEN clock_timestamp() END
    WHERE flow_hash=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp()`,[flowHash]);
}

async function checkGuessLimit(q:PoolClient,flowHash:string,emailHash:string,charge:boolean) {
  try{
    await authRateLimitInTransaction(q,'email-code-wrong',emailHash,20,86400,charge?'charge':'check');
  }catch(error){
    if(!(error instanceof Problem&&error.code==='auth_rate_limited'))throw error;
    // Return the denial so the transaction commits consumption of this browser's proof.
    await q.query('UPDATE email_login_codes SET consumed_at=clock_timestamp() WHERE flow_hash=$1 AND consumed_at IS NULL',[flowHash]);
    return error;
  }
}

async function registerWithCode(q:PoolClient,email:string,ctx:CodeContext) {
  if(!ctx.registration)throw invalid();
  assertRegistrationEmailAllowed(email,ctx.publicMode);
  await authRateLimitInTransaction(q,'registration-network',ctx.network,8);
  await authRateLimitInTransaction(q,'registration-global','global',100,60);
  await authRateLimitInTransaction(q,'registration-email',email,3);
  return createRegisteredMember(q,{email,nickname:registrationNickname(),passwordHash:null,contacts:emptyContacts()},ctx);
}

async function proofUnexpired(q:PoolClient,flowHash:string) {
  return (await q.query('SELECT 1 FROM email_login_codes WHERE flow_hash=$1 AND expires_at>clock_timestamp()',[flowHash])).rowCount===1;
}

async function consumeProof(q:PoolClient,flowHash:string) {
  // Recheck after all lock waits. Expiry rolls back registration, MFA and session together.
  const consumed=await q.query(`UPDATE email_login_codes SET consumed_at=clock_timestamp()
    WHERE flow_hash=$1 AND consumed_at IS NULL AND expires_at>clock_timestamp()`,[flowHash]);
  if(!consumed.rowCount)throw invalid();
}

async function finishVerifiedCode(q:PoolClient,flowHash:string,email:string,totp:string|undefined,ctx:CodeContext) {
  const attemptKey=tokenHash(email);
  if((await lockLoginAttempt(q,attemptKey)).blocked)throw invalid();
  const existing=await lockLoginUser(q,email);
  if(existing){
    if(!existing.active)throw invalid();
    if(existing.email_verified_at===null){
      await consumeProof(q,flowHash);
      return new Problem(409,'email_unverified_account','這個 Email 的帳號還沒完成 Email 驗證。請改用密碼登入，或用「忘記密碼」重設密碼。');
    }
    const factor=await finishLoginFactor(q,existing.user_id,totp,ctx.totpKey);
    if(factor instanceof Problem){
      if(factor.code==='invalid_totp')await failedAttempt(q,flowHash);
      return factor;
    }
    if(factor?.totpRequired)return {totp_required:true} as const;
  }
  const user=existing??await registerWithCode(q,email,ctx);
  if(!existing)await q.query('UPDATE users SET email_verified_at=clock_timestamp() WHERE user_id=$1',[user.user_id]);
  const session=await issueLoginSession(q,user,attemptKey);
  await journal(q,session.actor,'email_code_login',randomUUID(),1,existing?'login_email_code':'register_email_code',{});
  await consumeProof(q,flowHash);
  return {session,registered:!existing};
}

export async function verifyEmailCode(pool:Pool,raw:unknown,ctx:CodeContext) {
  const parsed=verifyInput.safeParse(raw);
  const address=addressInput.safeParse(raw);
  const email=address.success?normalizeRegistrationEmail(address.data.email):'';
  const flowHash=tokenHash(ctx.flow??'');
  const expected=ctx.login.proof(ctx.origin,flowHash,email,parsed.data?.code??'');
  const result=await transaction(pool,async q=>{
    const row=(await q.query<StoredProof>(`SELECT email_hash,code_hash,consumed_at FROM email_login_codes
      WHERE flow_hash=$1 FOR UPDATE`,[flowHash])).rows[0];
    const {emailMatches,codeMatches}=compareEmailProof(expected,row);
    if(!ctx.flow||!row||!email||!emailMatches)return invalid();
    const live=!row.consumed_at&&await proofUnexpired(q,flowHash);
    const wrong=!parsed.success||!codeMatches;
    const denied=await checkGuessLimit(q,flowHash,row.email_hash,live&&wrong);
    if(denied)return denied;
    if(!live)return invalid();
    if(wrong){
      await failedAttempt(q,flowHash);
      return invalid();
    }
    await authRateLimitInTransaction(q,'login-network',ctx.network,60);
    await authRateLimitInTransaction(q,'login-global','global',240,60);
    await q.query('SAVEPOINT email_code_completion');
    try {
      const result=await finishVerifiedCode(q,flowHash,email,parsed.data.totp_code,ctx);
      if(!('session' in result)&&!await proofUnexpired(q,flowHash))throw invalid();
      return result;
    }
    catch(error){
      if(error instanceof Problem&&['invalid_code','account_unavailable','reserved_email_domain','registration_unavailable'].includes(error.code)){
        await q.query('ROLLBACK TO SAVEPOINT email_code_completion');
        await q.query('UPDATE email_login_codes SET consumed_at=clock_timestamp() WHERE flow_hash=$1',[flowHash]);
        return invalid();
      }
      throw error;
    }
  });
  // Commit failed guesses before turning them into HTTP errors.
  if(result instanceof Problem)throw result;
  return result;
}

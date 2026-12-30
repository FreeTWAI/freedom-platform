import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {requireCondition} from '../../packages/shared/problem.js';
import {readWithMemberSession} from '../../packages/db/member-session.js';
import {authRateLimitInTransaction} from './members.js';
import type {Actor} from './service.js';
import type {EventEmailSender} from '../community/events.js';
const tokenSchema=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const inputSchema=z.object({request_id:z.uuid(),name:z.string().trim().min(1).max(80),email:z.email().max(200).transform(value=>value.toLowerCase()),message:z.string().trim().min(10).max(3000),website:z.literal('').optional()}).strict();
const publicReceipt=(row:{case_id:string;notification_status:string})=>({case_id:row.case_id,status:'received' as const,notification_status:row.notification_status});
export async function openMemberCardCase(pool:Pool,token:string,raw:unknown,emailAvailable:boolean,network:string){
  token=tokenSchema.parse(token);const input=inputSchema.parse(raw);
  const fingerprint=createHash('sha256').update(JSON.stringify([token,input.name,input.email,input.message])).digest('hex');
  const q=await pool.connect();
  try{
    await q.query('BEGIN');
    const owner=(await q.query(`SELECT u.user_id,u.community_id,u.email_verified_at FROM member_card_shares s JOIN users u ON u.user_id=s.user_id
      WHERE s.share_token=$1 AND s.enabled AND u.active AND (NOT u.onboarding_required OR u.onboarding_completed_at IS NOT NULL)
      AND NOT is_verification_test_account(u.user_id) FOR SHARE OF s,u`,[token])).rows[0];
    requireCondition(owner,404,'member_card_unavailable','這張公開名片目前無法接收聯絡。');
    await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`card-case:${input.request_id}`]);
    const previous=(await q.query('SELECT case_id,notification_status,request_hash,owner_user_id FROM member_card_cases WHERE case_id=$1',[input.request_id])).rows[0];
    if(previous){requireCondition(previous.request_hash===fingerprint&&previous.owner_user_id===owner.user_id,409,'case_request_conflict','這次聯絡內容已變更，請重新開始。');await q.query('COMMIT');return publicReceipt(previous);}
    // One card owner first: a refused case rolls back every charge, so one card cannot flood its owner or spend the
    // site-wide hour.
    await authRateLimitInTransaction(q,'card-case-owner',owner.user_id,5,3600);
    await authRateLimitInTransaction(q,'card-case-network',network,3,3600);
    await authRateLimitInTransaction(q,'card-case-global','global',100,3600);
    const inserted=await q.query(`INSERT INTO member_card_cases(case_id,community_id,owner_user_id,request_hash,requester_name,requester_email,message,notification_status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(case_id) DO NOTHING RETURNING case_id,notification_status`,
      [input.request_id,owner.community_id,owner.user_id,fingerprint,input.name,input.email,input.message,emailAvailable&&owner.email_verified_at?'pending':'unavailable']);
    const receipt=inserted.rows[0];
    await q.query('COMMIT');return publicReceipt(receipt);
  }catch(error){await q.query('ROLLBACK');throw error;}finally{q.release();}
}
export async function memberCardCases(pool:Pool,actor:Actor,rawOffset:unknown=0){
  const offset=z.coerce.number().int().min(0).max(10000).parse(rawOffset);
  return readWithMemberSession(pool,actor,async q=>{const rows=(await q.query(`SELECT case_id,requester_name,requester_email,message,state,notification_status,created_at
    FROM member_card_cases WHERE owner_user_id=$1 AND community_id=$2 ORDER BY created_at DESC,case_id LIMIT 51 OFFSET $3`,[actor.user_id,actor.community_id,offset])).rows;return {items:rows.slice(0,50),next_offset:rows.length>50?offset+50:null};});
}
export async function closeMemberCardCase(pool:Pool,actor:Actor,id:string){
  id=z.uuid().parse(id);
  return readWithMemberSession(pool,actor,async q=>{
    const row=(await q.query(`UPDATE member_card_cases SET state='closed',updated_at=now() WHERE case_id=$1 AND owner_user_id=$2 AND community_id=$3 RETURNING case_id,state`,[id,actor.user_id,actor.community_id])).rows[0];
    requireCondition(row,404,'case_not_found','找不到這筆聯絡。');return row;
  });
}
async function claimMemberCardCase(q:PoolClient,signal:AbortSignal|undefined,canSend:()=>boolean){
  let row:{case_id:string;email:string;share_token:string|null;attempt:number}|undefined;
  if(signal?.aborted)return;
  try{
    await q.query('BEGIN');
    signal?.throwIfAborted();
    const candidate=(await q.query(`SELECT c.case_id,u.email,s.share_token,c.notification_attempts FROM member_card_cases c JOIN users u ON u.user_id=c.owner_user_id
        LEFT JOIN member_card_shares s ON s.user_id=u.user_id AND s.enabled
        WHERE ((c.notification_status='pending' AND c.notification_after<=now()) OR c.notification_status='unavailable') AND u.active AND u.email_verified_at IS NOT NULL
        ORDER BY c.notification_after,c.case_id LIMIT 1 FOR UPDATE OF c SKIP LOCKED`)).rows[0];
    signal?.throwIfAborted();
    if(candidate){
      row={...candidate,attempt:candidate.notification_attempts+1};
      await q.query("UPDATE member_card_cases SET notification_status='pending',notification_attempts=notification_attempts+1,notification_after=now()+interval '5 minutes' WHERE case_id=$1",[candidate.case_id]);
    }
    if(signal?.aborted||!canSend()){await q.query('ROLLBACK');return;}
    await q.query('COMMIT');
    return row;
  }catch(error){
    await q.query('ROLLBACK');
    if(signal?.aborted&&error===signal.reason)return;
    throw error;
  }
}
/** Durable at-least-once delivery. Claim briefly, then release every DB lock before mail I/O. */
export async function deliverMemberCardCases(pool:Pool,send:EventEmailSender,origin:string,limit=10,signal?:AbortSignal,canSend=()=>true){
  for(let index=0;index<limit;index++){
    if(signal?.aborted||!canSend())return;
    const q=await pool.connect();
    let released=false;
    try{
      const row=await claimMemberCardCase(q,signal,canSend);
      // A bounded run keeps its client (without locks) to record the result even during pool shutdown.
      if(!signal){q.release();released=true;}
      if(!row||signal?.aborted||!canSend())return;
      const link=row.share_token?`${origin}/member-cards/${row.share_token}#help`:`${origin}/#account`;
      let sent=false;
      try{await send(row.email,'自由工坊：名片收到一筆聯絡',`你的名片收到一筆聯絡。登入本人帳號後即可查看及回覆。\n${link}\n若名片連結已關閉，請到「設定」查看「名片收到的聯絡」。\n案件編號：${row.case_id}`);sent=true;}catch{/* Persist retry without provider payload or requester data. */}
      await (signal?q:pool).query(`UPDATE member_card_cases SET notification_status=$2,notification_after=now()+interval '30 minutes'
      WHERE case_id=$1 AND notification_status='pending' AND notification_attempts=$3`,[row.case_id,sent?'sent':'pending',row.attempt]);
    }finally{if(!released)q.release();}
  }
}

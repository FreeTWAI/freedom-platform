import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { command, digest, type Command } from '../../packages/db/index.js';
import { listingTitleLimit, type ShareListingPromptData } from '../../packages/shared/community-discovery.js';
import { requireCondition } from '../../packages/shared/problem.js';
import { resolvePublicCommunity } from '../community/member-services.js';
import type { Actor } from '../identity-membership/service.js';
import { eligibleSql } from './public-listing.js';
import type { AdapterContext, ShareKind } from './types.js';

export function initialListing(actor:Actor,enabled:boolean|undefined,kind:ShareKind,requested?:boolean){
  const candidate=!actor.agent && (kind==='link'||kind==='repository') && requested!==false;
  const list=candidate && enabled===true && requested===true;
  return {list,prompt:candidate && !list};
}

async function policy(q:PoolClient,actor:Actor,context:AdapterContext) {
  requireCondition(context.communityDiscoveryEnabled && context.origin,404,'not_found','找不到分享。');
  requireCondition(!actor.agent,403,'scope_required','請以會員身分操作。');
  const community=await resolvePublicCommunity(q,context.publicCommunity??undefined);
  return [community,new URL(context.origin).hostname,actor.community_id,actor.user_id] as const;
}

const owned=`x.community_id=$3 AND x.first_sharer_user_id=$4 AND x.share_id=$5 AND x.kind IN ('link','repository')`;
const ownerJoin='FROM shares x JOIN users leader ON leader.user_id=x.first_sharer_user_id';

export async function readListing(q:PoolClient,actor:Actor,id:string,context:AdapterContext) {
  const args=await policy(q,actor,context);
  const row=(await q.query(`SELECT x.public_listed_at IS NOT NULL AS public_listed, (${eligibleSql}) IS TRUE AS can_list
    ${ownerJoin} WHERE ${owned}`,[...args,id])).rows[0];
  requireCondition(row,404,'not_found','找不到分享。');
  return {public_listed:row.public_listed,can_list:row.can_list,visible:row.public_listed && row.can_list};
}

export async function setListing(pool:Pool,input:Command,id:string,context:AdapterContext) {
  const {public_listed}=z.object({public_listed:z.boolean()}).strict().parse(input.body);
  return command(pool,input,async q=>{
    const args=await policy(q,input.actor,context);
    const locked=await q.query(`SELECT x.share_id,(${eligibleSql}) IS TRUE AS can_list
      ${ownerJoin} WHERE ${owned} FOR UPDATE OF x`,[...args,id]);
    requireCondition(locked.rowCount,404,'not_found','找不到分享。');
    requireCondition(!public_listed||locked.rows[0].can_list,409,'listing_unavailable','目前無法公開列出。');
  },async q=>{
    const args=await policy(q,input.actor,context);
    const changed=await q.query(`UPDATE shares x SET listing_prompt_eligible=false,
      public_listed_at=CASE WHEN $6 THEN COALESCE(x.public_listed_at,now()) END
      FROM users leader WHERE leader.user_id=x.first_sharer_user_id AND ${owned}
      AND (NOT $6::boolean OR (${eligibleSql}))`,[...args,id,public_listed]);
    requireCondition(changed.rowCount,409,'listing_unavailable','目前無法公開列出。');
    return readListing(q,input.actor,id,context);
  });
}

const pending=`x.community_id=$3 AND x.first_sharer_user_id=$4 AND leader.share_listing_prompt_decided_at IS NULL
  AND x.listing_prompt_eligible AND x.public_listed_at IS NULL AND (${eligibleSql})`;
type Policy=Awaited<ReturnType<typeof policy>>;

async function candidates(q:PoolClient,args:Policy,lock=false) {
  const {rows}=await q.query<{share_id:string;title:string;created_at:string}>(`
    SELECT x.share_id,x.title,(x.created_at AT TIME ZONE 'UTC')::text AS created_at
    ${ownerJoin} WHERE ${pending} ORDER BY x.share_id ${lock?'FOR UPDATE OF x':''}`,[...args]);
  return {rows,snapshot:rows.length?digest(rows.map(r=>[r.share_id,r.title,r.created_at])):null};
}

async function decided(q:PoolClient,actor:Actor) {
  return (await q.query(`SELECT share_listing_prompt_decided_at FROM users WHERE community_id=$1 AND user_id=$2`,
    [actor.community_id,actor.user_id])).rows[0].share_listing_prompt_decided_at!==null;
}

export async function readListingPrompt(q:PoolClient,actor:Actor,context:AdapterContext):Promise<ShareListingPromptData> {
  const args=await policy(q,actor,context);
  if(await decided(q,actor))return {pending_count:0,pending_titles:[],snapshot:null};
  const {rows,snapshot}=await candidates(q,args);
  // The snapshot and row locks keep their share_id order. Only the preview uses recency.
  const newest=rows.toSorted((a,b)=>b.created_at.localeCompare(a.created_at)||b.share_id.localeCompare(a.share_id));
  return {pending_count:rows.length,pending_titles:newest.slice(0,listingTitleLimit).map(row=>row.title),snapshot};
}

const decision=z.discriminatedUnion('decision',[
  z.object({decision:z.literal('later')}).strict(),
  z.object({decision:z.literal('list_all'),snapshot:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
]);

export async function decideListingPrompt(pool:Pool,input:Command,context:AdapterContext) {
  const body=decision.parse(input.body);
  const {actor}=input;
  return command(pool,{...input,lockUser:true},async q=>{
    const [scope]=await policy(q,actor,context);
    requireCondition(scope===actor.community_id,404,'not_found','找不到分享。');
  },async q=>{
    requireCondition(!await decided(q,actor),409,'listing_prompt_decided','已經完成選擇。');
    const args=await policy(q,actor,context);
    const {rows,snapshot}=await candidates(q,args,body.decision==='list_all');
    const ids=rows.map(row=>row.share_id);
    requireCondition(ids.length && (body.decision==='later'||body.snapshot===snapshot),
      409,'listing_prompt_changed','待列出的分享有變動，請重新確認。');
    if(body.decision==='list_all'){
      const changed=await q.query(`UPDATE shares x SET public_listed_at=now(),listing_prompt_eligible=false
        FROM users leader WHERE leader.user_id=x.first_sharer_user_id AND x.share_id=ANY($5::uuid[]) AND ${pending}`,[...args,ids]);
      requireCondition(changed.rowCount===ids.length,409,'listing_prompt_changed','待列出的分享有變動，請重新確認。');
    }
    const saved=await q.query(`UPDATE users SET share_listing_prompt_decided_at=now()
      WHERE community_id=$1 AND user_id=$2 AND share_listing_prompt_decided_at IS NULL`,[actor.community_id,actor.user_id]);
    requireCondition(saved.rowCount===1,409,'listing_prompt_decided','已經完成選擇。');
    return {decided:true,listed_count:body.decision==='list_all'?ids.length:0};
  });
}

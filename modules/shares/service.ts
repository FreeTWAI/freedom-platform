import { initialListing } from './listing.js';
import {requireSharePublicationQuota} from './publication-quota.js';
import {createEvent} from '../community/events.js';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { command, journal, type Command } from '../../packages/db/index.js';
import { memberReceiptOperation } from '../../packages/db/member-command.js';
import { readWithMemberSession } from '../../packages/db/member-session.js';
import { requireCondition } from '../../packages/shared/problem.js';
import { authRateLimit } from '../identity-membership/members.js';
import type { Actor } from '../identity-membership/service.js';
import { githubCoordinate } from '../opensource-marketing/github.js';
import { repositoryPage } from './repository-cache.js';
import { shareAdapter } from './adapters/registry.js';
import { preparedRepositoryShare } from './adapters/repository.js';
import { manualShareLink } from './adapters/link.js';
import { existingTitle,existingReadableSql,feedShareSql,hiddenEventReadableSql } from './adapters/existing.js';
import { endorseShare, creditEventRegistrations } from './credit.js';
import { assertPromotionTarget, createPromotionLinkRow } from '../community/promotion.js';
import { readPublicWork } from '../opportunity-project-work/public-sharing.js';
import { SHARE_KINDS, SHARE_LINK_TYPES, SHARE_OBJECT_TYPES } from './types.js';
import type { AdapterContext, PreparedShare, RepositoryFacts, ShareRow } from './types.js';
export const shareInput=z.object({kind:z.enum(SHARE_KINDS).optional(),link_type:z.enum(SHARE_LINK_TYPES).optional(),url:z.string().trim().max(2048).optional(),ref_id:z.uuid().optional(),text:z.string().trim().max(500).optional(),guild_key:z.string().max(100).optional(),event:z.record(z.string(),z.unknown()).optional(),source:z.object({tool_id:z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),guild_key:z.string().regex(/^guild_[a-zA-Z0-9_]+$/),ref:z.string().max(200).optional()}).strict().optional()}).strict();
const shareCreateInput=shareInput.extend({public_listed:z.boolean().optional(),manual_title:z.string().trim().min(1).max(120).optional()}).strict();
type ShareCommandBody=z.infer<typeof shareCreateInput>;
async function lockEventSource(q:PoolClient,actor:Actor,id:string){
 await q.query(`SELECT e.event_id FROM community_events e JOIN shares s ON s.ref_id=e.event_id AND s.kind='event' WHERE s.share_id=$1 AND s.community_id=$2 FOR UPDATE OF e`,[id,actor.community_id]);
}
type ShareAudience = 'default' | 'object-community';
export async function readShare(q:PoolClient,actor:Actor,id:string,lock=false,audience:ShareAudience='default'):Promise<ShareRow> {
  const s=(await q.query<ShareRow>(`SELECT * FROM shares WHERE share_id=$1 AND community_id=$2 AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM share_endorsements e WHERE e.share_id=shares.share_id AND e.user_id=$3)) ${lock?'FOR UPDATE':''}`,[id,actor.community_id,actor.agent&&audience==='default'?actor.user_id:null])).rows[0];
  requireCondition(s,404,'not_found','找不到分享。');
  if(s.ref_id)requireCondition(await existingTitle(q,actor,s.kind,s.ref_id),404,'not_found','找不到分享。');
  return s;
}
export async function visibleShare(q:PoolClient,actor:Actor,id:string,lock=false,audience:ShareAudience='default') {
  const s=await readShare(q,actor,id,lock,audience);requireCondition(s.state==='published',404,'not_found','分享已停止公開。');return s;
}
const cachedRepositoryMetrics=z.object({
  stargazers_count:z.number().int().nonnegative().safe(),
  forks_count:z.number().int().nonnegative().safe(),
  open_issues_count:z.number().int().nonnegative().safe(),
  subscribers_count:z.number().int().nonnegative().safe(),
  pushed_at:z.string().nullable(),
  language:z.string().max(100).nullable(),
  archived:z.literal(false),
  repository_identity:z.object({id:z.string().min(1),full_name:z.string().min(1),owner_id:z.string().min(1)}).optional(),
});
const cachedRepositoryFacts=z.object({
  metrics:cachedRepositoryMetrics.optional(),
  id:z.string().min(1),
  full_name:z.string().min(1),
  url:z.string().min(1),
  description:z.string(),
  archived:z.literal(false),
  fork:z.literal(false),
  owner_id:z.string().min(1),
  owner_login:z.string().min(1),
  default_branch:z.string().min(1),
  stars:z.number().int().nonnegative().safe(),
  topics:z.array(z.string()),
  homepage:z.string().nullable(),
  license_spdx:z.string().nullable(),
  head_sha:z.string().nullable().optional(),
});
function repositoryUrlKey(url?:string):string|null {
  if(!url)return null;
  try {
    return createHash('sha256').update(githubCoordinate(url).toLowerCase()).digest('hex');
  } catch {
    return null;
  }
}
async function prepare(pool:Pool,input:Command,context:AdapterContext,allowManual=false,reusePreview=false) {
  const body=(allowManual&&!input.actor.agent?shareCreateInput:shareInput).parse(input.body) as ShareCommandBody,adapter=shareAdapter(body);
  requireCondition(body.link_type===undefined||adapter.kind==='link',422,'link_type_not_allowed','只有外部連結可以標示類型。');
  requireCondition(body.manual_title===undefined||(allowManual&&!input.actor.agent&&(!body.kind||body.kind==='link')),422,'invalid_share_url','請貼上公開 HTTPS 網址。');
  const urlKey=body.manual_title===undefined&&adapter.kind==='repository'?repositoryUrlKey(body.url):null;
  let cached:RepositoryFacts|null=null;
  await readWithMemberSession(pool,input.actor,async q=>{
    if(!reusePreview||!urlKey)return;
    const row=(await q.query<{facts:unknown}>(
      `SELECT facts FROM share_preview_facts WHERE user_id=$1 AND url_key=$2 AND created_at > now() - interval '15 minutes'`,
      [input.actor.user_id,urlKey],
    )).rows[0];
    const parsed=row?cachedRepositoryFacts.safeParse(row.facts):null;
    if(parsed?.success)cached=parsed.data;
  });
  await authRateLimit(pool,'share-preview-member',input.actor.user_id,120,3600);
  const prepared=body.manual_title===undefined
    ?(cached?preparedRepositoryShare(cached):await adapter.prepare(body,context))
    :manualShareLink(body.url??'',body.manual_title);
  requireCondition(body.link_type===undefined||prepared.kind==='link',422,'link_type_not_allowed','只有外部連結可以標示類型。');
  if(adapter.authorize)await readWithMemberSession(pool,input.actor,q=>adapter.authorize!(q,input.actor,prepared));
  return {prepared,urlKey};
}
export async function previewShare(pool:Pool,input:Command,context:AdapterContext={}) {
  const {prepared:p,urlKey}=await prepare(pool,input,context);
  if(p.kind==='repository'&&p.repository&&urlKey){
    await readWithMemberSession(pool,input.actor,async q=>{
      await q.query(
        `INSERT INTO share_preview_facts(user_id,url_key,facts,created_at)
         VALUES($1,$2,$3::jsonb,now())
         ON CONFLICT(user_id,url_key) DO UPDATE SET facts=EXCLUDED.facts,created_at=now()`,
        [input.actor.user_id,urlKey,JSON.stringify(p.repository)],
      );
    });
  }
  return {kind:p.kind,title:p.title,url:p.canonical_url,description:p.repository?.description??'',original_author:p.repository?.owner_login??null,...(p.event?{event:p.event}:{})};
}
async function saveRepository(q:PoolClient,p:PreparedShare) {
  if(!p.repository)return null;
  const r=p.repository;
  return (await q.query(`INSERT INTO canonical_repositories(repo_id,provider,provider_repo_id,full_name,current_url,facts,description,topics,homepage,license_spdx)
    VALUES($1,'github',$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(provider,provider_repo_id) DO UPDATE SET full_name=EXCLUDED.full_name,current_url=EXCLUDED.current_url,observed_at=now()
    RETURNING repo_id`,[randomUUID(),r.id,r.full_name,r.url,JSON.stringify(r),r.description,r.topics,r.homepage,r.license_spdx])).rows[0].repo_id as string;
}
export async function createShare(pool:Pool,input:Command,context:AdapterContext={},onRepositoryPrepared?:(facts:RepositoryFacts)=>void) {
  const body=(input.actor.agent?shareInput:shareCreateInput).parse(input.body) as ShareCommandBody;
  requireCondition(body.link_type===undefined||shareAdapter(body).kind==='link',422,'link_type_not_allowed','只有外部連結可以標示類型。');
  requireCondition(body.manual_title===undefined||!body.kind||body.kind==='link',422,'invalid_share_url','請貼上公開 HTTPS 網址。');
  if(body.kind==='event'&&body.event){const e=await createEvent(pool,input,{...body.event,...(body.url?{source_url:body.url}:{})});return {...(input.actor.agent?{via_agent:true}:{}),share_id:e.share_id,created:true,url:`/events/${e.event_id}`};}
  requireCondition(body.kind!=='event'||body.ref_id,422,'event_details_required','請確認活動名稱、時間和地點。');
  // A completed retry never depends on upstream availability. command still validates the digest and current authority.
  const receipt=async(q:PoolClient)=>(await q.query('SELECT response FROM command_receipts WHERE user_id=$1 AND operation=$2 AND idempotency_key=$3',[input.actor.user_id,memberReceiptOperation(input),input.key])).rows[0]?.response as {share_id:string}|undefined;
  const prior=await readWithMemberSession(pool,input.actor,receipt);
  const prepared=prior?null:await prepare(pool,input,context,true,true);
  const p=prepared?.prepared??null;
  if(p?.repository)onRepositoryPrepared?.(p.repository);
  requireCondition(!p?.event,422,'event_details_required','請確認活動名稱、時間和地點。');
  return command(pool,input,async q=>{
    if(body.source)requireCondition((await q.query("SELECT 1 FROM guild_tools WHERE guild_key=$1 AND tool_id=$2 AND community_id=$3 AND state='enabled' AND scopes ? 'share:compose' FOR SHARE",[body.source.guild_key,body.source.tool_id,input.actor.community_id])).rowCount,403,'tool_unavailable','工具已停用或未允許分享。');
    const current=await receipt(q);
    if(current){await lockEventSource(q,input.actor,current.share_id);await readShare(q,input.actor,current.share_id,true);}
    if(p?.kind==='event')await q.query('SELECT 1 FROM community_events WHERE event_id=$1 AND community_id=$2 FOR UPDATE',[p.ref_id,input.actor.community_id]);
    if(p)await shareAdapter(body).authorize?.(q,input.actor,p);
    if(body.guild_key)requireCondition((await q.query('SELECT 1 FROM positioning_guild_catalog WHERE guild_key=$1',[body.guild_key])).rowCount,422,'guild_not_found','找不到公會。');
  },async q=>{
    requireCondition(p,409,'share_retry_required','請重新載入。');
    await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`share/member/${input.actor.user_id}`]);
    await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`share/${input.actor.community_id}/${p.kind}/${p.canonical_key}`]);
    let s=(await q.query<ShareRow>('SELECT * FROM shares WHERE community_id=$1 AND kind=$2 AND canonical_key=$3 FOR UPDATE',[input.actor.community_id,p.kind,p.canonical_key])).rows[0];
    const created=!s;
    if(!s){
      await requireSharePublicationQuota(q,input.actor.user_id);
      const repoId=await saveRepository(q,p);
      const listing=initialListing(input.actor,context.communityDiscoveryEnabled,p.kind,body.public_listed);
      s=(await q.query<ShareRow>(`INSERT INTO shares(community_id,kind,canonical_key,canonical_url,repo_id,ref_table,ref_id,title,first_sharer_user_id,guild_key,editor_notes,link_type,public_listed_at,listing_prompt_eligible)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CASE WHEN $13::boolean THEN now() END,$14) RETURNING *`,[input.actor.community_id,p.kind,p.canonical_key,p.canonical_url,repoId,p.ref_table??null,p.ref_id??null,p.title,input.actor.user_id,body.guild_key??null,JSON.stringify(body.text?{intro:body.text}:{}),body.link_type??null,listing.list,listing.prompt])).rows[0];
    }
    requireCondition(s.state!=='hidden',409,'share_unavailable','這份分享已停止公開。');
    if(!created&&p.repository){
      await saveRepository(q,p);
      await q.query('UPDATE shares SET title=$2,canonical_url=$3 WHERE share_id=$1',[s.share_id,p.title,p.canonical_url]);
    }
    if(s.state==='retracted'){
      await q.query("UPDATE shares SET state='published' WHERE share_id=$1",[s.share_id]);
      s.state='published';
    }
    await endorseShare(q,s,input.actor.user_id);
    if(s.kind==='event')await creditEventRegistrations(q,s.ref_id!);
    if(body.source)await q.query('INSERT INTO guild_tool_share_sources(share_id,tool,revision,member) SELECT $1,id,revision,$2 FROM guild_tools WHERE guild_key=$3 AND tool_id=$4 ON CONFLICT DO NOTHING',[s.share_id,input.actor.user_id,body.source.guild_key,body.source.tool_id]);
    if(created)await journal(q,input.actor,'share',s.share_id,1,'publish',{kind:s.kind});
    return {share_id:s.share_id,created,url:`/#shares/${s.share_id}`};
  });
}
export async function retractShare(pool:Pool,input:Command,id:string) {
  z.object({}).strict().parse(input.body);
  return command(pool,input,async q=>{
    await lockEventSource(q,input.actor,id);
    // Withdrawing one's retained endorsement remains possible while event moderation hides its source.
    const share=(await q.query(`SELECT * FROM shares WHERE share_id=$1 AND community_id=$2
      AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM share_endorsements WHERE share_id=$1 AND user_id=$3)) FOR UPDATE`,[id,input.actor.community_id,input.actor.agent?input.actor.user_id:null])).rows[0];
    requireCondition(share,404,'not_found','找不到分享。');
    if(share.kind!=='event')await readShare(q,input.actor,id);
    requireCondition((await q.query('SELECT 1 FROM share_endorsements WHERE share_id=$1 AND user_id=$2',[id,input.actor.user_id])).rowCount,403,'share_owner_required','只能撤回自己的分享。');
  },async q=>{
    const withdrawn=await q.query('UPDATE share_endorsements SET withdrawn_at=now() WHERE share_id=$1 AND user_id=$2 AND withdrawn_at IS NULL RETURNING endorsement_id',[id,input.actor.user_id]);
    await q.query(`INSERT INTO share_credit_events(share_id,community_id,user_id,role,basis,units,source_ref,actor_user_id,reverses_event_id)
      SELECT share_id,community_id,user_id,role,basis,-1,source_ref,actor_user_id,event_id FROM share_credit_events
      WHERE share_id=$1 AND user_id=$2 AND role IN ('sharer','co_sharer') AND units=1 ON CONFLICT DO NOTHING`,[id,input.actor.user_id]);
    // A moderation hold survives even the last endorsement being withdrawn.
    const s=(await q.query(`UPDATE shares SET state=CASE WHEN state='published' AND NOT EXISTS(
      SELECT 1 FROM share_endorsements WHERE share_id=$1 AND withdrawn_at IS NULL) THEN 'retracted' ELSE state END,
      public_listed_at=CASE WHEN first_sharer_user_id=$2 AND $3 THEN NULL ELSE public_listed_at END,
      listing_prompt_eligible=CASE WHEN first_sharer_user_id=$2 AND $3 THEN false ELSE listing_prompt_eligible END
      WHERE share_id=$1 RETURNING state`,[id,input.actor.user_id,Boolean(withdrawn.rowCount)])).rows[0];
    if(withdrawn.rowCount)await journal(q,input.actor,'share_endorsement',withdrawn.rows[0].endorsement_id,1,'retract',{share_id:id});
    return {share_id:id,state:s.state};
  });
}
export async function reportShare(pool:Pool,input:Command,id:string) {
  const body=z.object({reason:z.string().trim().min(1).max(500)}).strict().parse(input.body);
  return command(pool,input,async q=>{await lockEventSource(q,input.actor,id);await readShare(q,input.actor,id,true);},async q=>{
    const test=(await q.query('SELECT is_verification_test_account($1) AS test',[input.actor.user_id])).rows[0].test;
    requireCondition(!test,403,'test_report','測試帳號不計入檢舉。');
    await q.query(`INSERT INTO share_reports(share_id,user_id,reason,eligible)
      SELECT $1,$2,$3,u.created_at<=now()-interval '7 days' AND NOT EXISTS(
        SELECT 1 FROM share_endorsements WHERE share_id=$1 AND user_id=$2 AND withdrawn_at IS NULL)
      FROM users u WHERE user_id=$2 ON CONFLICT DO NOTHING`,[id,input.actor.user_id,body.reason]);
    await q.query(`UPDATE shares SET state='hidden' WHERE share_id=$1 AND state='published' AND
      (SELECT count(*) FROM share_reports r WHERE r.share_id=$1 AND r.eligible AND r.dismissed_at IS NULL AND r.confirmed_at IS NULL
        AND NOT is_verification_test_account(r.user_id) AND NOT EXISTS(
          SELECT 1 FROM share_endorsements e WHERE e.share_id=$1 AND e.user_id=r.user_id AND e.withdrawn_at IS NULL))>=3`,[id]);
    return {recorded:true};
  });
}
const ORIGINAL_PROMOTION_KIND = {
  event: 'event',
  post: 'social_post',
  service: 'member_service',
} as const;

export async function shareLink(pool:Pool,input:Command,id:string,publicCommunity?:string|null) {
  z.object({}).strict().parse(input.body);
  return command(pool,input,q=>visibleShare(q,input.actor,id,true),async q=>{
    const s=await visibleShare(q,input.actor,id);
    let linkKind: 'share' | 'event' | 'social_post' | 'member_service' = 'share';
    let targetKey = id;
    if (s.kind === 'event' || s.kind === 'post' || s.kind === 'service') {
      requireCondition(s.ref_id, 404, 'not_found', '找不到分享。');
      linkKind = ORIGINAL_PROMOTION_KIND[s.kind];
      targetKey = (await assertPromotionTarget(q, input.actor, linkKind, s.ref_id, publicCommunity)).key;
    } else {
      const workPublic=s.kind==='work'&&s.ref_id?Boolean(await readPublicWork(q,s.ref_id,input.actor.community_id)):false;
      requireCondition(['repository','link'].includes(s.kind)||workPublic,422,'work_not_public','這件作品尚未開放公開閱讀。');
    }
    const {row}=await createPromotionLinkRow(q,{community_id:input.actor.community_id,user_id:input.actor.user_id,kind:linkKind,target_key:targetKey});
    return {path:`/go/${row.code}`,code:row.code};
  });
}
export async function listShares(q:PoolClient,actor:Actor,raw:unknown) {
  const query=z.object({type:z.enum(SHARE_OBJECT_TYPES).optional(),guild_key:z.string().max(100).optional(),limit:z.coerce.number().int().min(1).max(50).default(20),offset:z.coerce.number().int().min(0).max(10000).default(0)}).strict().parse(raw);
  const rows=(await q.query<ShareRow & {readable:boolean}>(`SELECT s.*,${existingReadableSql('s','$2')} AS readable FROM shares s WHERE s.community_id=$1 AND s.state='published' AND ($6::text IS NULL OR COALESCE(s.link_type,s.kind)=$6) AND ($7::text IS NULL OR s.guild_key=$7) AND ${feedShareSql('s')} AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM share_endorsements e WHERE e.share_id=s.share_id AND e.user_id=$5 AND e.withdrawn_at IS NULL)) AND (s.first_sharer_user_id IS NULL OR NOT is_verification_test_account(s.first_sharer_user_id)) ORDER BY s.created_at DESC,s.share_id LIMIT $3 OFFSET $4`,[actor.community_id,actor.user_id,query.limit,query.offset,actor.agent?actor.user_id:null,query.type??null,query.guild_key??null])).rows;
  const items=rows.filter(s=>s.readable).map(s=>({share_id:s.share_id,kind:s.kind,object_type:s.link_type??s.kind,guild_key:s.guild_key,title:s.title,url:`/#shares/${s.share_id}`}));
  return {items,next_offset:rows.length===query.limit?query.offset+query.limit:null};
}
/** The share page: public fields, its sharers (first 50) and the repository card. */
export async function sharePage(q:PoolClient,actor:Actor,id:string) {
  const s=await visibleShare(q,actor,id);
  const sharers=(await q.query(`SELECT u.display_name,CASE WHEN e.user_id=$2 THEN 'sharer' ELSE 'co_sharer' END AS role
    FROM share_endorsements e JOIN users u USING(user_id) WHERE e.share_id=$1 AND e.withdrawn_at IS NULL AND NOT is_verification_test_account(e.user_id)
    UNION ALL SELECT u.display_name,e.role FROM share_credit_events e JOIN users u USING(user_id)
    WHERE e.share_id=$1 AND e.basis='claim_verified' AND e.units=1 AND NOT EXISTS(SELECT 1 FROM share_credit_events r WHERE r.reverses_event_id=e.event_id)
    LIMIT 50`,[s.share_id,s.first_sharer_user_id])).rows;
  const {share_id,community_id,kind,canonical_key,canonical_url,repo_id,ref_table,ref_id,title,first_sharer_user_id,
    state,guild_key,created_at,link_type,legacy_ref,reports_confirmed_at}=s;
  return {share_id,community_id,kind,canonical_key,canonical_url,repo_id,ref_table,ref_id,title,first_sharer_user_id,
    state,guild_key,created_at,link_type,legacy_ref,reports_confirmed_at,object_type:s.link_type??s.kind,sharers,repository:s.repo_id?await repositoryPage(q,s.repo_id):null};
}
const perObjectCreditSql=`SELECT s.share_id,s.title,s.kind,s.state,s.ref_id,e.role,e.basis,sum(e.units)::int AS count,
    (${existingReadableSql('s','$2')} OR ${hiddenEventReadableSql('s','$2')}) AS readable
    FROM share_credit_events e JOIN shares s USING(share_id,community_id)
    WHERE e.community_id=$1 AND e.user_id=$2 GROUP BY s.share_id,e.role,e.basis`;

export async function myCreditSummary(q:PoolClient,actor:Actor,queries:unknown){
  requireCondition(!actor.agent,403,'forbidden','僅限會員本人查看。');
  z.object({view:z.tuple([z.literal('summary')])}).strict().parse(queries);
  const {rows}=await q.query<{basis:string;role:string;count:string}>(`
    WITH per_object AS (${perObjectCreditSql})
    SELECT basis,role,sum(CASE WHEN readable THEN count ELSE 0 END)::bigint AS count
    FROM per_object GROUP BY basis,role ORDER BY basis,role`,[actor.community_id,actor.user_id]);
  return {credits:rows.map(({basis,role,count})=>({basis,role,count:z.coerce.number().int().parse(count)}))};
}

export async function myCredit(q:PoolClient,actor:Actor,raw:unknown={}) {
  const query=z.object({offset:z.coerce.number().int().min(0).max(10000).default(0)}).strict().parse(raw);
  const rows=(await q.query(`${perObjectCreditSql} ORDER BY s.share_id,e.role,e.basis LIMIT 50 OFFSET $3`,[actor.community_id,actor.user_id,query.offset])).rows;
  return {items:rows.map(({ref_id:_,readable,...row})=>readable?row:{...row,title:'已停止分享',count:0}),next_offset:rows.length===50?query.offset+50:null};
}

import type { Pool } from 'pg';
import { z } from 'zod';
import { wallBook, wallEvent, wallShare, wallCursor, type PublicObjectWall } from '../../packages/shared/community-discovery.js';
import { isKeysetTimestamp } from '../../packages/shared/keyset-timestamp.js';
import { requireCondition } from '../../packages/shared/problem.js';
import { normalizeShareUrl } from '../../packages/shared/share-url.js';
import { communityCatalog } from '../community/catalog.js';
import { designatedGuildKeys } from '../community/discovery.js';
import { discoveryEventSql, publicMemberSql } from '../community/discovery-visibility.js';
import { resolvePublicCommunity } from '../community/member-services.js';
import { githubCoordinate } from '../opensource-marketing/github.js';
import { guildTitles } from '../positioning/assessment.js';
import { eligibleSql, listedSql, publicGroupCountsSql } from './public-listing.js';

function parseQuery(query:URLSearchParams) {
  for(const key of query.keys())requireCondition((key==='limit'||key==='cursor')&&query.getAll(key).length===1,
    422,'validation_failed','請確認查詢參數。');
  const limit=Number(z.string().regex(/^([1-9]|1[0-9]|2[0-4])$/).parse(query.get('limit')??'12'));
  const value=query.get('cursor');
  if(value===null)return {limit,cursor:null};
  const raw=wallCursor.safeParse(value).success?Buffer.from(value,'base64url').toString():'';
  const [time,id,...extra]=raw.split('\n');
  requireCondition(isKeysetTimestamp(time)&&z.uuid().safeParse(id).success&&id===id.toLowerCase()&&!extra.length
    &&Buffer.from(raw).toString('base64url')===value,422,'invalid_cursor','請重新載入分享。');
  return {limit,cursor:{time,id}};
}

const firstPageWindow=64;
function wallCandidatesSql(hasCursor:boolean) {
  const order='x.created_at DESC,x.share_id DESC';
  const position=`row_number() OVER (PARTITION BY x.first_sharer_user_id ORDER BY ${order}) AS position`;
  const fields=`x.share_id,x.community_id,x.first_sharer_user_id,x.created_at,x.title,
      coalesce(x.link_type,x.kind) AS object_type,x.canonical_url,leader.display_name AS leader_name`;
  const listed=(source:string)=>`FROM ${source} x JOIN users leader ON leader.user_id=x.first_sharer_user_id
    WHERE ${listedSql}`;
  const page=(source:string)=>`SELECT * FROM ${source} x WHERE x.position<=3 ${hasCursor?'AND (x.created_at,x.share_id)<($4::timestamptz,$5::uuid)':''}
    ORDER BY ${order} LIMIT $3`;
  if(hasCursor)return `ranked AS (
    SELECT ${fields},
      ${position}
    ${listed('shares')}
  ), candidates AS MATERIALIZED (
    ${page('ranked')}
  )`;

  // Older rows cannot change any rank in the prefix. Only rank the full set if the capped page is short.
  // Reading that fallback in sharer order keeps it as fast as the old full ranking (measured with 5,000 shares).
  const bySharer=`(SELECT * FROM shares x ORDER BY x.first_sharer_user_id,${order})`;
  return `prefix AS MATERIALIZED (
    SELECT ${fields} ${listed('shares')} ORDER BY ${order} LIMIT ${firstPageWindow}
  ), recent AS MATERIALIZED (
    ${page(`(SELECT x.*,${position} FROM prefix x)`)}
  ), enough AS (
    SELECT count(*)=$3 AS ok FROM recent
  ), ranked AS (
    SELECT ${fields},${position} ${listed(bySharer)} AND NOT (SELECT ok FROM enough)
  ), candidates AS MATERIALIZED (
    SELECT * FROM recent WHERE (SELECT ok FROM enough)
    UNION ALL (${page('ranked')})
  )`;
}

async function listShares(db:Pool,community:string,host:string,{limit,cursor}:ReturnType<typeof parseQuery>) {
  const member=publicMemberSql('u','c.community_id');
  const {rows}=await db.query(`WITH ${wallCandidatesSql(!!cursor)}
  SELECT c.share_id,c.title,c.object_type,c.canonical_url,c.leader_name,
    to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
    ${publicGroupCountsSql('c')},
    (SELECT count(*)::int FROM share_endorsements a JOIN users u ON u.user_id=a.user_id
       WHERE a.share_id=c.share_id AND a.withdrawn_at IS NULL
         AND a.user_id<>c.first_sharer_user_id AND ${member}) AS reshare_count
  FROM candidates c ORDER BY c.created_at DESC,c.share_id DESC`,
  // Allow one invalid row in addition to the next-page lookahead.
  [community,host,limit+2,...(cursor?[cursor.time,cursor.id]:[])]);
  const items:z.infer<typeof wallShare>[]=[];
  let last='';
  for(const row of rows){
    const url=normalizeShareUrl(row.canonical_url);
    const card=wallShare.safeParse({path:`/s/${row.share_id}`,title:row.title,domain:url.ok?url.host:null,
      object_type:row.object_type,leader_name:row.leader_name,member_count:row.member_count,
      topic_count:row.topic_count,reshare_count:row.reshare_count,created_at:row.created_at,preview_image_url:null});
    if(!card.success)continue;
    if(items.length===limit)return {items,next_cursor:Buffer.from(last).toString('base64url')};
    items.push(card.data);
    last=`${card.data.created_at}\n${row.share_id}`;
  }
  return {items,next_cursor:null};
}

async function listEvents(db:Pool,community:string) {
  const {rows}=await db.query(`SELECT e.event_id,e.title,e.starts_at FROM community_events e JOIN users u ON u.user_id=e.organizer_ref
    WHERE e.community_id=$1 AND ${discoveryEventSql} AND e.starts_at>now() ORDER BY e.starts_at,e.event_id LIMIT 3`,[community]);
  return rows.map(row=>wallEvent.parse({path:`/events/${row.event_id}`,title:row.title,starts_at:new Date(row.starts_at).toISOString()}));
}

type Binding={guild_key:string;name:string;book_id:string|null;suppressed:boolean};
async function listBooks(db:Pool,community:string|null,host:string) {
  const standard=Object.keys(guildTitles);
  const bindings=community?(await db.query<Binding>(`SELECT g.guild_key,g.name,b.book_id,
    b.share_id IS NOT NULL AND (x.kind IS DISTINCT FROM 'repository' OR x.state IS DISTINCT FROM 'published' OR x.reports_confirmed_at IS NOT NULL
      OR r.fetch_state='unavailable' OR r.source_repo_id IS NOT NULL OR r.facts->>'fork'='true'
      OR r.facts->>'archived'='true' OR (x.first_sharer_user_id IS NOT NULL AND (${eligibleSql}) IS NOT TRUE)) AS suppressed
    FROM positioning_guild_catalog g
    LEFT JOIN guild_skill_book_bindings b ON b.community_id=$1 AND b.guild_key=g.guild_key
    LEFT JOIN shares x ON x.share_id=b.share_id AND x.community_id=b.community_id
    LEFT JOIN users leader ON leader.user_id=x.first_sharer_user_id
    LEFT JOIN canonical_repositories r ON r.repo_id=x.repo_id
    WHERE g.guild_key=ANY($3::text[]) OR EXISTS (SELECT 1 FROM guild_creation_applications a WHERE a.community_id=$1
      AND a.approved_guild_key=g.guild_key AND a.state='approved') ORDER BY g.guild_key,b.book_id`,[community,host,standard])).rows:[];
  const hidden=new Set(bindings.filter(b=>b.suppressed).map(b=>b.book_id));
  for(const row of (await db.query('SELECT book_id FROM skill_publications WHERE published_at>now()')).rows)hidden.add(row.book_id);
  const names=new Map(bindings.map(row=>[row.guild_key,row.name]));
  const queues=new Map<string,z.infer<typeof wallBook>[]>();
  for(const book of communityCatalog.skill_books) {
    if(hidden.has(book.id))continue;
    let repository:string;
    try{repository=githubCoordinate(book.upstream_url);}catch{continue;}
    const keys=designatedGuildKeys(book.id,bindings.filter(b=>b.book_id===book.id).map(b=>b.guild_key));
    for(const key of keys){
      const card=wallBook.safeParse({path:`/development/skills/${book.id}`,title:book.title,repository,guild_name:names.get(key)??guildTitles[key]});
      if(!card.success)continue;
      if(!queues.has(key))queues.set(key,[]);
      queues.get(key)!.push(card.data);
    }
  }
  const picked=new Map<string,z.infer<typeof wallBook>>();
  while(queues.size){
    for(const [key,queue] of queues){
      const book=queue.find(item=>!picked.has(item.repository.toLowerCase()));
      if(!book)queues.delete(key);
      else picked.set(book.repository.toLowerCase(),book);
      if(picked.size===6)return [...picked.values()];
    }
  }
  return [...picked.values()];
}

async function section<T>(read:()=>Promise<T>,fallback:T) {
  try{return {state:'ready' as const,...await read()};}
  catch{return {state:'unavailable' as const,...fallback};}
}

export async function publicObjectWall(db:Pool,configured:string|undefined,origin:string,query:URLSearchParams):Promise<PublicObjectWall> {
  const page=parseQuery(query),host=new URL(origin).hostname;
  const scope=resolvePublicCommunity(db,configured);
  const empty={items:[],next_cursor:null};
  const [events,repositories,shares]=await Promise.all([
    page.cursor?null:section(async()=>{const id=await scope;return {items:id?await listEvents(db,id):[]};},{items:[]}),
    page.cursor?null:section(async()=>({items:await listBooks(db,await scope,host)}),{items:[]}),
    section(async()=>{const id=await scope;return id?listShares(db,id,host,page):empty;},empty),
  ]);
  return {events,repositories,shares};
}

import {randomUUID} from 'node:crypto';
import type {Pool,QueryResultRow} from 'pg';
import {z} from 'zod';
import {checkVersion,command,digest,journal,type Command} from '../../packages/db/index.js';
import {Problem,requireCondition} from '../../packages/shared/problem.js';
import {text} from '../../packages/shared/validation.js';
import type {Actor} from '../identity-membership/service.js';
import {squadOutcomeSourceReader} from '../identity-membership/squad-outcomes.js';
import {publishedWorkFrom,publishedWorkPayload} from '../skill-submissions/public.js';
import {publicPath} from '../skill-submissions/service.js';
import {communityCatalog} from './catalog.js';
import {getSkillCollaboration} from './skill-collaboration.js';

type Query=Pick<Pool,'query'>;
export type EventOutcomeViewer={communityId:string;userId:string};
export type EventOutcomeRef={kind:'work'|'skill_book'|'squad_outcome';id:string};
const refInput=z.object({kind:z.enum(['work','skill_book','squad_outcome']),id:z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/).transform(id=>z.uuid().safeParse(id).success?id.toLowerCase():id)}).strict();
const draftInput=z.object({title:text(120),summary:text(4000),audience:z.enum(['public','community','guild']),refs:z.array(refInput).max(8).default([])}).strict().refine(b=>new Set(b.refs.map(r=>`${r.kind}/${r.id}`)).size===b.refs.length,'來源不可重複。');
const publishInput=z.object({consent_to_share:z.literal(true)}).strict();
const viewerOf=(actor:Actor):EventOutcomeViewer=>({communityId:actor.community_id,userId:actor.user_id});
const activeMember='active AND (NOT onboarding_required OR onboarding_completed_at IS NOT NULL)';
async function member(q:Query,v:EventOutcomeViewer){return (await q.query(`SELECT user_id,display_name FROM users WHERE user_id=$1 AND community_id=$2 AND ${activeMember}`,[v.userId,v.communityId])).rows[0];}
function checkEvent(row:QueryResultRow|undefined,v:EventOutcomeViewer|null):asserts row is QueryResultRow{
 requireCondition(row&&row.state==='published'&&new Date(row.ends_at).getTime()<=Date.now()&&(!row.hidden||v?.userId===row.organizer_ref),404,'not_found','找不到這場活動成果。');
 requireCondition(v?v.communityId===row.community_id:['open','referral'].includes(row.visibility),404,'not_found','找不到這場活動成果。');
}
const needsGuild=(row:QueryResultRow,v:EventOutcomeViewer)=>row.visibility==='guild'&&row.organizer_ref!==v.userId;
const eventSelection='SELECT e.*,is_verification_test_account(e.organizer_ref) AS hidden FROM community_events e';
async function event(q:Query,id:string,v:EventOutcomeViewer|null,lock=false){
 const row=(await q.query(`${eventSelection} WHERE event_id=$1${lock?' FOR UPDATE OF e':''}`,[z.uuid().parse(id)])).rows[0];
 checkEvent(row,v);
 if(v){
  requireCondition(await member(q,v),404,'not_found','找不到這場活動成果。');
  if(needsGuild(row,v))requireCondition((await q.query(`SELECT 1 FROM positioning_profession_memberships WHERE community_id=$1 AND user_id=$2 AND guild_key=$3 AND state='active'`,[row.community_id,v.userId,row.guild_key])).rowCount===1,404,'not_found','找不到這場活動成果。');
 }
 return row;
}

// Resolve from one reader's facts only. A catalog book can have backlinks from several communities.
async function sourceReader(q:Query,refs:EventOutcomeRef[],v:EventOutcomeViewer|null){
 const ids=(kind:EventOutcomeRef['kind'])=>[...new Set(refs.filter(r=>r.kind===kind).map(r=>r.id.toLowerCase()))].filter(id=>z.uuid().safeParse(id).success);
 const works=ids('work'),squads=ids('squad_outcome'),submissions=ids('skill_book');
 const workRows=v&&works.length?(await q.query(`SELECT s.*,u.display_name FROM showcases s JOIN users u ON u.user_id=s.owner_ref AND u.community_id=s.community_id WHERE s.showcase_id=ANY($1::uuid[]) AND s.community_id=$2 AND s.status='published' AND s.visibility='community' AND s.consent_recorded_at IS NOT NULL AND u.active AND (NOT u.onboarding_required OR u.onboarding_completed_at IS NOT NULL) AND (s.owner_ref=$3 OR NOT is_verification_test_account(s.owner_ref))`,[works,v.communityId,v.userId])).rows:[];
 const workById=new Map(workRows.map(row=>[row.showcase_id,row]));
 const readSquad=squads.length?await squadOutcomeSourceReader(q,squads,v):null;
 const submissionRows=submissions.length?(await q.query(`SELECT s.community_id,s.submission_id,s.owner_ref,u.display_name,(${publishedWorkPayload}) AS public_payload,s.aggregate_version,s.project_version_id,s.published_at,v.repository_url ${publishedWorkFrom} AND s.submission_id=ANY($1::uuid[])`,[submissions])).rows:[];
 const submissionById=new Map(submissionRows.map(({community_id,...row})=>[row.submission_id,{communityId:community_id,row}]));
 return (ref:EventOutcomeRef,communityId:string)=>{
  const id=ref.id.toLowerCase();
  if(ref.kind==='work'){
   const row=workById.get(id);
   requireCondition(row&&row.community_id===communityId,404,'not_found','找不到來源。');
   return {...ref,title:String(row.title),path:`#showcase/${row.showcase_id}`,author:{user_id:row.owner_ref,display_name:row.display_name},audience:'community',version:digest(row)};
  }
  if(ref.kind==='squad_outcome'){
   requireCondition(readSquad,404,'not_found','找不到來源。');
   const row=readSquad(id,communityId);
   return {...ref,title:row.title,path:v?`#squad-outcomes/${row.outcome_id}`:`/squad-outcomes/${row.outcome_id}`,author:row.author,audience:row.audience,version:digest(row)};
  }
  const book=communityCatalog.skill_books.find(b=>b.id===ref.id);
  if(book&&getSkillCollaboration(book.id))return {...ref,title:book.title,path:`/development/skills/${book.id}`,author:book.guide?.author_name?{user_id:null,display_name:book.guide.author_name}:null,author_role:'source_attribution',repository_url:book.repository_url,audience:'public',version:digest(book)};
  const entry=submissionById.get(id);
  requireCondition(entry&&entry.communityId===communityId,404,'not_found','找不到來源。');
  const row=entry.row;
  return {...ref,title:String(row.public_payload.title),path:publicPath(row.submission_id),author:{user_id:row.owner_ref,display_name:row.display_name},author_role:'submitter',relationship:row.public_payload.relationship,relationship_verification:'self_declared',repository_url:row.repository_url,audience:'public',version:digest(row)};
 };
}
async function source(q:Query,ref:EventOutcomeRef,communityId:string,v:EventOutcomeViewer|null){
 if(v)requireCondition(v.communityId===communityId&&await member(q,v),404,'not_found','找不到來源。');
 return (await sourceReader(q,[ref],v))(ref,communityId);
}
async function refs(q:Query,id:string):Promise<EventOutcomeRef[]>{return (await q.query('SELECT source_kind AS kind,source_id AS id FROM community_event_outcome_refs WHERE outcome_id=$1 ORDER BY ordinal',[id])).rows;}
const outcomeSelection='SELECT o.*,u.display_name FROM community_event_outcomes o JOIN users u ON u.user_id=o.author_user_id';
async function rowById(q:Query,id:string,lock=false){const row=(await q.query(`${outcomeSelection} WHERE o.outcome_id=$1${lock?' FOR UPDATE OF o':''}`,[z.uuid().parse(id)])).rows[0];requireCondition(row,404,'not_found','找不到這份活动成果。');return row;}
async function own(q:Query,actor:Actor,id:string,lock=false){const row=await rowById(q,id,lock);requireCondition(row.author_user_id===actor.user_id&&row.community_id===actor.community_id&&await member(q,viewerOf(actor)),404,'not_found','找不到這份活動成果。');return row;}
function dto(row:any,resolved:any[],mediaIds:string[]){const iso=(value:any)=>value?new Date(value).toISOString():null;return {outcome_id:row.outcome_id,event_id:row.event_id,title:row.title,summary:row.summary,audience:row.audience as 'public'|'community'|'guild',state:row.state as 'draft'|'published'|'withdrawn',aggregate_version:Number(row.aggregate_version),author:{user_id:row.author_user_id,display_name:row.display_name},refs:resolved.map(({version:_version,audience:_audience,...ref})=>ref),media_ids:mediaIds,consent_recorded_at:iso(row.consent_recorded_at),published_at:iso(row.published_at),withdrawn_at:iso(row.withdrawn_at),created_at:iso(row.created_at),updated_at:iso(row.updated_at)};}
function append<K,V>(groups:Map<K,V[]>,key:K,value:V){
 const list=groups.get(key);
 if(list)list.push(value);
 else groups.set(key,[value]);
}
async function mediaByOutcome(q:Query,ids:string[]){
 const media=new Map<string,string[]>();
 if(ids.length){
  const rows=(await q.query(`SELECT b.outcome_id,b.media_id FROM community_event_outcome_media b JOIN community_event_highlights h USING(media_id) WHERE b.outcome_id=ANY($1::uuid[]) AND h.state='active' ORDER BY h.created_at,h.media_id`,[ids])).rows;
  for(const row of rows)append(media,row.outcome_id,row.media_id);
 }
 return media;
}
async function media(q:Query,id:string){return (await mediaByOutcome(q,[id])).get(id.toLowerCase())??[];}

async function eventReader(q:Query,rows:QueryResultRow[],v:EventOutcomeViewer|null){
 const eventIds=[...new Set(rows.map(row=>row.event_id))];
 const events=(await q.query(`${eventSelection} WHERE event_id=ANY($1::uuid[])`,[eventIds])).rows;
 const byId=new Map(events.map(e=>[e.event_id,e]));
 const users=new Set(rows.map(row=>row.author_user_id));
 if(v)users.add(v.userId);
 const members=(await q.query(`SELECT user_id,community_id,is_verification_test_account(user_id) AS hidden FROM users
  WHERE user_id=ANY($1::uuid[]) AND ${activeMember}`,[[...users]])).rows;
 const active=new Map(members.map(m=>[m.user_id,m]));
 const guildEvents=new Set(rows.filter(row=>row.audience==='guild').map(row=>row.event_id));
 const guilds=events.filter(e=>e.visibility==='guild'||guildEvents.has(e.event_id)).map(e=>e.guild_key);
 const memberships=guilds.length?(await q.query(`SELECT community_id,user_id,guild_key FROM positioning_profession_memberships
  WHERE user_id=ANY($1::uuid[]) AND guild_key=ANY($2::text[]) AND state='active'`,[[...users],guilds])).rows:[];
 const keys=new Set(memberships.map(m=>`${m.community_id}/${m.user_id}/${m.guild_key}`));
 return (row:QueryResultRow,reader:EventOutcomeViewer|null,allowDraft:boolean)=>{
  const ownDraft=allowDraft&&row.state==='draft'&&reader?.userId===row.author_user_id&&reader?.communityId===row.community_id;
  requireCondition(row.state==='published'||ownDraft,404,'not_found','找不到這份活動成果。');
  const e=byId.get(row.event_id);
  checkEvent(e,reader);
  const inGuild=(userId:string)=>keys.has(`${row.community_id}/${userId}/${e.guild_key}`);
  const checkMember=(viewer:EventOutcomeViewer)=>{
   const user=active.get(viewer.userId);
   requireCondition(user&&user.community_id===viewer.communityId&&(!needsGuild(e,viewer)||inGuild(viewer.userId)),404,'not_found','找不到這場活動成果。');
   return user;
  };
  if(reader)checkMember(reader);
  if(ownDraft)return e;
  const author={communityId:row.community_id,userId:row.author_user_id};
  checkEvent(e,author);
  requireCondition(!checkMember(author).hidden||reader?.userId===author.userId,404,'not_found','找不到這份活動成果。');
  if(row.audience!=='public')requireCondition(reader,404,'not_found','找不到這份活動成果。');
  if(row.audience==='guild')requireCondition(e.guild_key&&reader&&inGuild(author.userId)&&inGuild(reader.userId),404,'not_found','找不到這份活動成果。');
  requireCondition(row.audience!=='public'||['open','referral'].includes(e.visibility),404,'not_found','找不到這份活動成果。');
  return e;
 };
}

type Candidate={row:QueryResultRow;event:QueryResultRow};
type ReadableOutcome=Candidate&{reader:EventOutcomeViewer|null;resolved:Awaited<ReturnType<typeof source>>[];authorizationVersion:string};
// One fresh projection per pass. The ordered candidate IDs, never fetched facts, survive a recheck.
async function visibilityPass(q:Query,ids:string[],v:EventOutcomeViewer|null,scope:'list'|'backlinks'|'media'|'detail'){
 const result=new Map<string,ReadableOutcome>();
 if(!ids.length)return result;
 const rows=(await q.query(`${outcomeSelection} WHERE o.outcome_id=ANY($1::uuid[])`,[ids])).rows;
 if(scope==='detail')requireCondition(rows.length,404,'not_found','找不到這份活动成果。');
 if(!rows.length)return result;
 const readEvent=await eventReader(q,rows,v);
 const groups=new Map<EventOutcomeViewer|null,Candidate[]>();
 const candidates:string[]=[];
 function skipMissing(error:unknown){
  if(scope==='detail'||!(error instanceof Problem&&error.status===404))throw error;
 }
 for(const row of rows){
  const reader=scope==='backlinks'&&v?.communityId!==row.community_id?null:v;
  try{
   const event=readEvent(row,reader,scope==='media');
   append(groups,reader,{row,event});
   candidates.push(row.outcome_id);
  }catch(error){skipMissing(error);}
 }
 if(!candidates.length)return result;
 const refs=(await q.query(`SELECT outcome_id,source_kind AS kind,source_id AS id FROM community_event_outcome_refs WHERE outcome_id=ANY($1::uuid[]) ORDER BY ordinal`,[candidates])).rows;
 const byOutcome=new Map<string,EventOutcomeRef[]>();
 for(const {outcome_id,kind,id} of refs)append(byOutcome,outcome_id,{kind,id});
 // Only a catalog backlink can mix the signed-in community and anonymous readers.
 for(const [reader,entries] of groups){
  const resolve=await sourceReader(q,entries.flatMap(({row})=>byOutcome.get(row.outcome_id)??[]),reader);
  for(const {row,event} of entries){
   try{
    const resolved=(byOutcome.get(row.outcome_id)??[]).map(ref=>resolve(ref,row.community_id));
    result.set(row.outcome_id,{row,event,reader,resolved,authorizationVersion:digest({row,event,viewer:reader,refs:resolved})});
   }catch(error){skipMissing(error);}
  }
 }
 return result;
}
async function publishedOutcomes(q:Query,ids:string[],v:EventOutcomeViewer|null,scope:'list'|'detail'){
 const first=await visibilityPass(q,ids,v,scope);
 const visible=ids.filter(id=>first.has(id));
 const media=await mediaByOutcome(q,visible);
 const current=await visibilityPass(q,visible,v,scope);
 return visible.flatMap(id=>{
  const entry=first.get(id)!;
  return current.get(id)?.authorizationVersion===entry.authorizationVersion?[dto(entry.row,entry.resolved,media.get(id)??[])]:[];
 });
}
export async function readPublishedEventOutcome(q:Query,id:string,v:EventOutcomeViewer|null){
 const [result]=await publishedOutcomes(q,[z.uuid().parse(id).toLowerCase()],v,'detail');
 requireCondition(result,404,'not_found','成果權限已變更。');
 return result;
}
export async function readOwnEventOutcome(q:Query,actor:Actor,id:string){const row=await own(q,actor,id);const resolved=[];for(const ref of await refs(q,id)){try{resolved.push(await source(q,ref,row.community_id,viewerOf(actor)));}catch(error){if(!(error instanceof Problem&&error.status===404))throw error;resolved.push({...ref,unavailable:true});}}return dto(row,resolved,await media(q,id));}
export async function listEventOutcomes(q:Query,eventId:string,v:EventOutcomeViewer|null){
 await event(q,eventId,v);
 const rows=(await q.query(`SELECT outcome_id FROM community_event_outcomes WHERE event_id=$1 AND state='published' ORDER BY created_at,outcome_id LIMIT 100`,[eventId])).rows;
 return {items:await publishedOutcomes(q,rows.map(row=>row.outcome_id),v,'list')};
}
export async function listOwnEventOutcomes(q:Query,actor:Actor,eventId:string){requireCondition(await member(q,viewerOf(actor)),404,'not_found','找不到內容。');const rows=(await q.query('SELECT outcome_id FROM community_event_outcomes WHERE event_id=$1 AND community_id=$2 AND author_user_id=$3 ORDER BY created_at,outcome_id LIMIT 100',[z.uuid().parse(eventId),actor.community_id,actor.user_id])).rows;const items=[];for(const row of rows)items.push(await readOwnEventOutcome(q,actor,row.outcome_id));return {items};}
async function validateDraft(q:Query,actor:Actor,e:any,body:z.infer<typeof draftInput>){
 requireCondition(body.audience!=='public'||['open','referral'].includes(e.visibility),422,'outcome_audience_invalid','此活動不能公開成果。');
 requireCondition(body.audience!=='guild'||e.guild_key,422,'outcome_audience_invalid','此活動沒有指定公會。');
 if(body.audience==='guild')requireCondition((await q.query(`SELECT 1 FROM positioning_profession_memberships WHERE community_id=$1 AND user_id=$2 AND guild_key=$3 AND state='active'`,[e.community_id,actor.user_id,e.guild_key])).rowCount===1,404,'not_found','找不到可發布的公會成果。');
 for(const ref of body.refs){
  const resolved=await source(q,ref,e.community_id,viewerOf(actor));
  if(body.audience==='public')await source(q,ref,e.community_id,null);
  if(body.audience==='community')requireCondition(['public','community'].includes(resolved.audience),422,'outcome_source_audience','來源不對全社群開放。');
 }
}
async function replaceRefs(q:Query,id:string,values:EventOutcomeRef[]){await q.query('DELETE FROM community_event_outcome_refs WHERE outcome_id=$1',[id]);for(const [index,ref] of values.entries())await q.query('INSERT INTO community_event_outcome_refs(outcome_id,ordinal,source_kind,source_id) VALUES($1,$2,$3,$4)',[id,index,ref.kind,ref.id]);}
// Mutation receipts contain authored data and source identities, never source title/path snapshots.
async function mutationResult(q:Query,actor:Actor,id:string){
 const row=await own(q,actor,id);
 return dto(row,await refs(q,id),await media(q,id));
}
export async function createEventOutcome(pool:Pool,input:Command,eventId:string){
 const body=draftInput.parse(input.body);
 return command(pool,input,q=>event(q,eventId,viewerOf(input.actor)),async q=>{
  const e=await event(q,eventId,viewerOf(input.actor),true);
  await validateDraft(q,input.actor,e,body);
  requireCondition(Number((await q.query('SELECT count(*) AS count FROM community_event_outcomes WHERE event_id=$1',[eventId])).rows[0].count)<100,409,'outcome_limit','此活動已達成果數量上限。');
  const id=randomUUID();
  await q.query('INSERT INTO community_event_outcomes(outcome_id,event_id,community_id,author_user_id,title,summary,audience) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,eventId,e.community_id,input.actor.user_id,body.title,body.summary,body.audience]);
  await replaceRefs(q,id,body.refs);
  await journal(q,input.actor,'event_outcome',id,1,'draft',{});
  return mutationResult(q,input.actor,id);
 });
}
export async function updateEventOutcome(pool:Pool,input:Command,id:string){
 const body=draftInput.parse(input.body);
 return command(pool,input,q=>own(q,input.actor,id),async q=>{
  const initial=await own(q,input.actor,id);
  const e=await event(q,initial.event_id,viewerOf(input.actor),true);
  const row=await own(q,input.actor,id,true);
  checkVersion(String(row.aggregate_version),input.expected);
  requireCondition(row.state!=='published',409,'withdraw_first','請先撤下再編輯。');
  await validateDraft(q,input.actor,e,body);
  await q.query(`UPDATE community_event_outcomes SET title=$2,summary=$3,audience=$4,state='draft',consent_recorded_at=NULL,published_at=NULL,withdrawn_at=NULL,aggregate_version=aggregate_version+1,updated_at=now() WHERE outcome_id=$1`,[id,body.title,body.summary,body.audience]);
  await replaceRefs(q,id,body.refs);
  await journal(q,input.actor,'event_outcome',id,Number(row.aggregate_version)+1,'update_draft',{});
  return mutationResult(q,input.actor,id);
 });
}
export async function publishEventOutcome(pool:Pool,input:Command,id:string){
 publishInput.parse(input.body);
 const authorize=async(q:Query)=>{
  const row=await own(q,input.actor,id);
  const e=await event(q,row.event_id,viewerOf(input.actor));
  await validateDraft(q,input.actor,e,{title:row.title,summary:row.summary,audience:row.audience,refs:await refs(q,id)});
 };
 return command(pool,input,authorize,async q=>{
  const initial=await own(q,input.actor,id);
  await event(q,initial.event_id,viewerOf(input.actor),true);
  const row=await own(q,input.actor,id,true);
  checkVersion(String(row.aggregate_version),input.expected);
  requireCondition(row.state!=='published',409,'already_published','成果已發布。');
  await authorize(q);
  await q.query(`UPDATE community_event_outcomes SET state='published',consent_recorded_at=now(),published_at=now(),withdrawn_at=NULL,aggregate_version=aggregate_version+1,updated_at=now() WHERE outcome_id=$1`,[id]);
  await journal(q,input.actor,'event_outcome',id,Number(row.aggregate_version)+1,'publish',{consent_to_share:true});
  return mutationResult(q,input.actor,id);
 },authorize);
}
export async function withdrawEventOutcome(pool:Pool,input:Command,id:string){
 z.object({}).strict().parse(input.body);
 return command(pool,input,q=>own(q,input.actor,id),async q=>{
  const initial=await own(q,input.actor,id);
  // Withdrawal remains available after event/source revocation.
  await q.query('SELECT event_id FROM community_events WHERE event_id=$1 FOR UPDATE',[initial.event_id]);
  const row=await own(q,input.actor,id,true);
  checkVersion(String(row.aggregate_version),input.expected);
  requireCondition(row.state!=='withdrawn',409,'already_withdrawn','成果已撤下。');
  await q.query(`UPDATE community_event_outcomes SET state='withdrawn',withdrawn_at=now(),aggregate_version=aggregate_version+1,updated_at=now() WHERE outcome_id=$1`,[id]);
  await journal(q,input.actor,'event_outcome',id,Number(row.aggregate_version)+1,'withdraw',{});
  return mutationResult(q,input.actor,id);
 });
}
export async function validateAndBindEventOutcomeMedia(q:Query,actor:Actor,eventId:string,entryId:string,mediaId:string){
 const e=await event(q,eventId,viewerOf(actor),true);
 const row=await own(q,actor,entryId,true);
 requireCondition(row.event_id===eventId&&row.state!=='withdrawn',404,'not_found','找不到可綁定的成果。');
 await validateDraft(q,actor,e,{title:row.title,summary:row.summary,audience:row.audience,refs:await refs(q,entryId)});
 const item=(await q.query(`SELECT 1 FROM community_event_highlights WHERE media_id=$1 AND event_id=$2 AND community_id=$3 AND uploader_user_id=$4 AND state='active' FOR UPDATE`,[z.uuid().parse(mediaId),eventId,actor.community_id,actor.user_id])).rows[0];
 requireCondition(item,404,'not_found','找不到可綁定的媒體。');
 requireCondition(Number((await q.query('SELECT count(*) AS count FROM community_event_outcome_media WHERE outcome_id=$1',[entryId])).rows[0].count)<30,409,'outcome_media_limit','成果媒體已達上限。');
 await q.query('INSERT INTO community_event_outcome_media(media_id,outcome_id,event_id,community_id,author_user_id) VALUES($1,$2,$3,$4,$5)',[mediaId,entryId,eventId,actor.community_id,actor.user_id]);
}
export async function readEventOutcomeMediaAuthorizations(q:Query,mediaIds:string[],v:EventOutcomeViewer|null){
 const result=new Map<string,{authorized:boolean;authorizationVersion:string}>();
 if(!mediaIds.length)return result;
 const bindings=(await q.query('SELECT media_id,outcome_id FROM community_event_outcome_media WHERE media_id=ANY($1::uuid[])',[mediaIds])).rows;
 const entries=await visibilityPass(q,[...new Set(bindings.map(b=>String(b.outcome_id)))],v,'media');
 for(const binding of bindings){
  const entry=entries.get(binding.outcome_id);
  result.set(binding.media_id,{authorized:!!entry,authorizationVersion:entry?.authorizationVersion??`denied:${binding.outcome_id}`});
 }
 return result;
}
export async function readEventOutcomeMediaAuthorization(q:Query,mediaId:string,v:EventOutcomeViewer|null){
 return (await readEventOutcomeMediaAuthorizations(q,[mediaId],v)).get(mediaId.toLowerCase())??null;
}
export async function listEventOutcomeBacklinks(q:Query,ref:EventOutcomeRef,v:EventOutcomeViewer|null){
 ref=refInput.parse(ref);
 let communities:string[]|null=null;
 if(v)requireCondition(await member(q,v),404,'not_found','找不到來源。');
 if(ref.kind==='work'){
  requireCondition(v,404,'not_found','找不到來源。');
  await source(q,ref,v.communityId,v);
  communities=[v.communityId];
 }else if(ref.kind==='skill_book'&&communityCatalog.skill_books.some(book=>book.id===ref.id&&getSkillCollaboration(book.id))){
  communities=null;
 }else{
  const row=ref.kind==='squad_outcome'
   ?(await q.query('SELECT community_id FROM member_squad_outcomes WHERE outcome_id=$1',[z.uuid().parse(ref.id)])).rows[0]
   :(await q.query(`SELECT s.community_id ${publishedWorkFrom} AND s.submission_id=$1`,[z.uuid().parse(ref.id)])).rows[0];
  requireCondition(row,404,'not_found','找不到來源。');
  await source(q,ref,row.community_id,v?.communityId===row.community_id?v:null);
  communities=[row.community_id];
 }
 const rows=(await q.query(`SELECT o.outcome_id FROM community_event_outcome_refs r JOIN community_event_outcomes o USING(outcome_id) WHERE r.source_kind=$1 AND r.source_id=$2 AND ($3::uuid[] IS NULL OR o.community_id=ANY($3::uuid[])) AND o.state='published' ORDER BY o.created_at DESC,o.outcome_id LIMIT 100`,[ref.kind,ref.id,communities])).rows;
 const ids=rows.map(row=>String(row.outcome_id));
 const first=await visibilityPass(q,ids,v,'backlinks');
 const current=await visibilityPass(q,ids.filter(id=>first.has(id)),v,'backlinks');
 const items=[];
 for(const id of ids){
  const entry=first.get(id),checked=current.get(id);
  if(!entry||!checked||checked.authorizationVersion!==entry.authorizationVersion||!checked.resolved.some(r=>r.kind===ref.kind&&r.id===ref.id))continue;
  const {row,reader,event}=entry;
  items.push({outcome_id:row.outcome_id,event_id:row.event_id,title:row.title,event_title:event.title,path:reader?`#highlights/${row.event_id}`:`/highlights/${row.event_id}`});
 }
 return {items};
}
export async function listEventOutcomeReferences(q:Query,actor:Actor,eventId:string){const e=await event(q,eventId,viewerOf(actor));const candidates:EventOutcomeRef[]=[];for(const row of (await q.query(`SELECT showcase_id FROM showcases WHERE community_id=$1 AND status='published' ORDER BY created_at DESC LIMIT 30`,[e.community_id])).rows)candidates.push({kind:'work',id:row.showcase_id});for(const book of communityCatalog.skill_books)candidates.push({kind:'skill_book',id:book.id});for(const row of (await q.query(`SELECT submission_id FROM skill_submissions WHERE community_id=$1 AND status='published' ORDER BY published_at DESC LIMIT 30`,[e.community_id])).rows)candidates.push({kind:'skill_book',id:row.submission_id});for(const row of (await q.query(`SELECT outcome_id FROM member_squad_outcomes WHERE community_id=$1 AND state='published' ORDER BY published_at DESC LIMIT 30`,[e.community_id])).rows)candidates.push({kind:'squad_outcome',id:row.outcome_id});const items=[];for(const ref of candidates){try{const {version:_version,...resolved}=await source(q,ref,e.community_id,viewerOf(actor));items.push(resolved);}catch(error){if(!(error instanceof Problem&&error.status===404))throw error;}}return {items:items.slice(0,100)};}

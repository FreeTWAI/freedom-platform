import {parseRoute} from '../../../portal-web/src/journal/routes.js';
import {PLATFORM_PREVIEW,publicPageMeta} from '../../../../packages/shared/html.js';
import {journalActivity} from '../../../../modules/community-journal/activity.js';
import {journalMedia} from '../../../../modules/community-journal/media.js';
import {createHash} from 'node:crypto';
import {Hono,type Context} from 'hono';
import type {Pool} from 'pg';
import {Problem,requireCondition} from '../../../../packages/shared/problem.js';
import {readWithMemberSession} from '../../../../packages/db/member-session.js';
import {moduleCommand,type PlatformEnv} from '../module-context.js';
import {authRateLimit} from '../../../../modules/identity-membership/members.js';
import {snapshotSchema} from '../../../../modules/community-journal/payload.js';
import {communityLabel,communitySnapshot,journalCommunities,type JournalCommunity} from '../../../../modules/community-journal/community.js';
import * as journal from '../../../../modules/community-journal/service.js';
const base='/agent-api/v1/journal-submissions';
const memberSubmitPath='/api/v1/me/community-journal/submissions';
export const JOURNAL_MAX_BYTES=journal.MAX_BYTES;
export const isAgentJournalPath=(method:string,path:string)=>method==='POST'&&path===base;
export const isMemberJournalSubmitPath=(method:string,path:string)=>method==='POST'&&path===memberSubmitPath;
async function body(request:Request){
 requireCondition(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json',415,'json_required','請傳送 JSON。');
 const length=request.headers.get('content-length');requireCondition(length===null||(/^\d+$/.test(length)&&Number(length)<=journal.MAX_BYTES),413,'body_too_large','日誌快照最多 2 MiB。');
 const reader=request.body?.getReader();requireCondition(reader,400,'invalid_json','缺少 JSON。');let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>journal.MAX_BYTES)throw new Problem(413,'body_too_large','日誌快照最多 2 MiB。');chunks.push(value);}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const bytes=Buffer.concat(chunks,size);let raw:unknown;try{raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new Problem(400,'invalid_json','JSON 格式不正確。');}
 return {payload:snapshotSchema.parse(raw),sha256:createHash('sha256').update(bytes).digest('hex')};
}
export function createJournalAgentRoutes(pool:Pool,network:(c:Context)=>string){
 const app=new Hono();
 app.use('/journal-submissions*',async(c,next)=>{c.header('Cache-Control','no-store');requireCondition(!new URL(c.req.url).search,422,'query_unsupported','投稿端點不接受查詢參數。');await authRateLimit(pool,'journal-agent-network',network(c),120,3600);await next();});
 app.post('/journal-submissions',async c=>{const hash=journal.credentialHash(c.req.header('Authorization'));const key=await journal.findKey(pool,hash);await authRateLimit(pool,'journal-agent-owner',key.user_id,60,3600);const idem=journal.idempotency(c.req.header('Idempotency-Key'));const data=await body(c.req.raw);return c.json(await journal.submitDraft(pool,{kind:'key',hash,idem,payload:data.payload,sha256:data.sha256}),201);});
 app.get('/journal-submissions/receipts/:key',async c=>c.json(await journal.receipt(pool,journal.credentialHash(c.req.header('Authorization')),journal.idempotency(c.req.param('key')))));
 return app;
}
export function createJournalMemberRoutes(pool:Pool){
 const app=new Hono<PlatformEnv>();const path='/me/community-journal';
 app.use(path+'*',async(c,next)=>{c.header('Cache-Control','private, no-store');c.header('Vary','Cookie');await next();});
 app.get(path,async c=>c.json(await readWithMemberSession(pool,c.get('actor'),q=>journal.editorState(q,c.get('actor')))));
 app.post(path+'/keys',async c=>{await authRateLimit(pool,'journal-key-issue',c.get('actor').user_id,20,3600);return c.json(await journal.createKey(pool,await moduleCommand(c)),201);});
 app.post(path+'/keys/:id/revoke',async c=>c.json(await journal.revokeKey(pool,await moduleCommand(c),c.req.param('id')!)));
 app.post(path+'/submissions',async c=>{
  await authRateLimit(pool,'journal-agent-owner',c.get('actor').user_id,60,3600);
  const sha256=createHash('sha256').update(await c.req.text(),'utf8').digest('hex');
  return c.json(await journal.submitDraft(pool,{kind:'member',input:await moduleCommand(c),sha256}),201);
 });
 app.get(path+'/submissions/:id',async c=>c.json(await readWithMemberSession(pool,c.get('actor'),q=>journal.readSubmission(q,c.get('actor'),c.req.param('id')!))));
 app.post(path+'/submissions/:id/publish',async c=>c.json(await journal.publish(pool,await moduleCommand(c),c.req.param('id')!)));
 app.post(path+'/submissions/:id/discard',async c=>c.json(await journal.discard(pool,await moduleCommand(c),c.req.param('id')!)));
 app.post(path+'/withdraw',async c=>c.json(await journal.withdraw(pool,await moduleCommand(c))));return app;
}
const journalTitle='自由工坊共創誌';
const intro='記下那些一起想、一起做的時刻。讓每場討論，都有機會長成下一步。';
const peopleIntro='有人發現問題，有人動手試試。每一種參與，都在這裡留下自己的顏色。';
function shell(head:string){
 return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<link rel="stylesheet" href="/journal-assets/journal.css"><script type="module" src="/assets/journal.js"></script></head><body><div id="journal-root"></div></body></html>`;
}
async function journalDocument(pool:Pool,origin:string,path:string){
 const route=parseRoute(path);
 if(route.page==='not-found')return shell(`<title>${journalTitle}</title>`);
 const community=route.community??'freedom';
 const name=community==='freedom'?journalTitle:communityLabel(community)+'｜'+journalTitle;
 const render=(title:string,description:string,type:'website'|'article'='website')=>
  shell(publicPageMeta({origin,path,title,documentTitle:title,description,type,wholeWords:true,imagePath:PLATFORM_PREVIEW.image}));
 // The page itself needs no database: if the preview read fails, serve the generic card.
 const preview=(target:{date:string}|{person:string})=>journal.publicJournalPreview(pool,community,target).catch(()=>undefined);
 if(route.date){
  const entry=await preview({date:route.date});
  if(entry)return render(entry.title,entry.description??intro,'article');
 }else if(route.person){
  const person=await preview({person:route.person});
  if(person)return render(person.title+'｜'+name,peopleIntro);
 }else if(route.page==='people')return render('共創者｜'+name,peopleIntro);
 return render(name,intro);
}
function publicQuery(c:Context,activity=false){
 const params=new URL(c.req.url).searchParams,community=params.get('community'),period=params.get('period')??'week';
 requireCondition([...params.keys()].every(k=>k==='community'||activity&&k==='period')&&params.getAll('community').length<=1&&params.getAll('period').length<=1,422,'invalid_query','查詢參數不正確。');
 requireCondition(community===null||journalCommunities.includes(community as JournalCommunity),422,'invalid_community','請選擇自由工坊、Claude 或 Codex。');
 requireCondition(!activity||period==='week'||period==='month',422,'invalid_period','請選擇近 7 天或近 30 天。');
 return {community:community as JournalCommunity|null,period:period as 'week'|'month'};
}
export function createJournalPublicRoutes(pool:Pool,origin:string){
 const app=new Hono();
 app.get('/api/v1/public/journal/media-manifest',c=>c.json({filenames:[...journalMedia],communities:journalCommunities}));
 app.get('/api/v1/public/journal/activity',async c=>{
  const {community,period}=publicQuery(c,true);c.header('Cache-Control','no-store');
  const snapshot=await journal.publicSnapshot(pool);
  return c.json({data:journalActivity(snapshot.data,period,new Date(),community??'freedom')});
 });
 app.get('/api/v1/public/journal',async c=>{
  const {community}=publicQuery(c);c.header('Cache-Control','no-store');
  const snapshot=await journal.publicSnapshot(pool);
  return c.json(community?{...snapshot,data:communitySnapshot(snapshot.data,community)}:snapshot);
 });
 const page=async(c:Context)=>c.html(await journalDocument(pool,origin,c.req.path.replace(/\/+$/,'')));
 // Both patterns stay registered, so the pinned route table keeps GET /journal.
 app.get('/journal',page);app.get('/journal/*',page);
 return app;
}

import {guildToolGuide} from '../../../../modules/guild-tools/guide.js';
import {agentDiscovery} from '../../../../modules/client-connections/agent-discovery.js';
import {agentGuide} from '../../../../modules/client-connections/agent-guide.js';
import {agentContract} from '../../../../modules/client-connections/agent-contract.js';
import {Hono,type Context} from 'hono';
import {LIVE_SITE_ORIGIN,developmentMap,developmentPage,pageMarkdown,skillMarkdown,llmsIndex,developmentCss,collaborationCss,skillPageCss,developmentShareJs,pageHtml,indexHtml,skillAgentMarkdown,pageAgentMarkdown} from '../../../../modules/development/service.js';
import {communityCatalog} from '../../../../modules/community/catalog.js';
import {getSkillCollaboration,type SkillEditorial} from '../../../../modules/community/skill-collaboration.js';
import type {SkillDiscoveryBook} from '../../../../modules/community/discovery.js';
import type {GitHubMetrics} from '../../../../modules/github-social/service.js';
import type {BookOriginalCache} from '../../../../modules/shares/repository-cache.js';
import {getSkillShareContent,skillShareContentVersion} from '../../../../modules/community/skill-share-content.js';
import {githubSocialCss} from '../generated/runtime-text.js';
import type {PublicAuthorClaim} from '../../../../modules/community/repo-author-claims.js';
function optionalReadFailed(reader:'editorial'|'original_cache'|'metrics'|'discovery'|'author_claim'){
 console.error('development_optional_read_failed',reader);
 return undefined;
}
export function createDevelopmentRoutes(readMetrics?:(id:string)=>Promise<GitHubMetrics>,readEditorial?:(id:string)=>Promise<SkillEditorial|null>,readDiscovery?:(id:string)=>Promise<SkillDiscoveryBook|undefined>,publicOrigin=LIVE_SITE_ORIGIN,readAuthorClaim?:(id:string)=>Promise<PublicAuthorClaim>,discoveryEnabled=false,readEventBacklinks?:(id:string,c:Context)=>Promise<string>,readOriginalCache?:(id:string)=>Promise<BookOriginalCache|undefined>,enabled?:Parameters<typeof agentGuide>[1]){
 const app=new Hono();
 app.get('/api/v1/skills/:id/share-content',c=>{
   const content=getSkillShareContent(c.req.param('id'));
   return content?c.json({...content,version:skillShareContentVersion}):c.json({error:'skill_not_found'},404);
 });
 app.get('/api/v1/development-map',c=>c.json(developmentMap()));
 app.get('/.well-known/freedom-development.json',c=>c.json(developmentMap()));
 app.get('/.well-known/freedom-agent.json',c=>c.json(agentDiscovery(new URL(c.req.url).origin)));
 app.get('/api/v1/skills/:id/detail',async c=>{
   const id=c.req.param('id');
   const book=communityCatalog.skill_books.find(item=>item.id===id);
   if(!book?.guide)return c.json({error:'skill_not_found'},404);
   const [editorial,original_cache]=await Promise.all([
     readEditorial?readEditorial(id).catch(()=>optionalReadFailed('editorial')):null,
     readOriginalCache?.(id).catch(()=>optionalReadFailed('original_cache')),
   ]);
   // A missing row (null) uses the catalog defaults. An unavailable reader omits both strings.
   const collaboration=editorial===undefined?null:getSkillCollaboration(id,editorial);
   return c.json({book_id:id,guide:book.guide,original_cache:original_cache??null,
     purpose:collaboration?.purpose,summary:collaboration?.intent.summary});
 });
 app.get('/api/v1/skills/:id/collaboration',async c=>{
   const id=c.req.param('id');const editorial=await readEditorial?.(id);
   const data=getSkillCollaboration(id,editorial);
   if(!data)return c.json({error:'skill_not_found'},404);
   const originalCache=readOriginalCache?await readOriginalCache(id).catch(()=>undefined):undefined;
   return c.json(originalCache?{...data,original_cache:originalCache}:data);
 });
 app.get('/guild-tool.md',c=>{c.header('Content-Type','text/markdown; charset=utf-8');return c.body(guildToolGuide(new URL(c.req.url).origin));});
 app.get('/agent.md',c=>{c.header('Content-Type','text/markdown; charset=utf-8');return c.body(agentGuide(new URL(c.req.url).origin,enabled));});
 app.get('/agent/openapi.json',c=>c.json({...agentContract,servers:[{url:new URL(c.req.url).origin+'/api/v1'}]}));
 app.get('/llms.txt',c=>c.text(llmsIndex()));
 app.get('/development.css',c=>{c.header('Content-Type','text/css; charset=utf-8');return c.body(developmentCss+collaborationCss+skillPageCss+githubSocialCss);});
 app.get('/development-share.js',c=>{c.header('Content-Type','text/javascript; charset=utf-8');return c.body(developmentShareJs);});
 app.get('/development',c=>c.html(indexHtml(publicOrigin)));
 app.get('/development/',c=>c.html(indexHtml(publicOrigin)));
 app.get('/development/skills/:id/SKILL.md',async c=>{
   const id=c.req.param('id');if(!getSkillCollaboration(id))return c.text('找不到這本技能書。',404);
   const [editorial,originalCache]=await Promise.all([readEditorial?.(id),readOriginalCache?.(id).catch(()=>undefined)]);
   const text=skillAgentMarkdown(id,editorial,publicOrigin,originalCache);
   c.header('Content-Type','text/markdown; charset=utf-8');return c.body(text!);
 });
 app.get('/development/:id/SKILL.md',c=>{
   const page=developmentPage(c.req.param('id'));if(!page)return c.text('找不到這個開發指引。',404);
   c.header('Content-Type','text/markdown; charset=utf-8');return c.body(pageAgentMarkdown(page,publicOrigin));
 });
 app.get('/development/skills/:id',async c=>{
   const raw=c.req.param('id'),markdown=raw.endsWith('.md'),id=markdown?raw.slice(0,-3):raw;
   if(!getSkillCollaboration(id))return c.text('找不到這本技能書。',404);
   const [editorial,originalCache]=await Promise.all([readEditorial?.(id),readOriginalCache?.(id).catch(()=>optionalReadFailed('original_cache'))]);
   const text=skillMarkdown(id,editorial,originalCache)!;
   // Public guidance never fetches GitHub or reads member credentials.
   const metrics=markdown?undefined:await readMetrics?.(id).catch(()=>optionalReadFailed('metrics'));
   const discovery=markdown?undefined:await readDiscovery?.(id).catch(()=>optionalReadFailed('discovery'));
   const authorClaim=markdown?undefined:await readAuthorClaim?.(id).catch(()=>optionalReadFailed('author_claim'));
   const eventBacklinks=markdown?'':await readEventBacklinks?.(id,c)??'';
   if(!markdown&&readEventBacklinks){c.header('Cache-Control','no-store');c.header('Vary','Cookie');}
   return markdown?c.text(text):c.html(pageHtml(text.split('\n')[0].slice(2),text,`/development/skills/${encodeURIComponent(id)}.md`,metrics,editorial,discovery,c.req.query('intro'),publicOrigin,authorClaim,discoveryEnabled,eventBacklinks,originalCache));
 });
 app.get('/development/:id',c=>{
   const raw=c.req.param('id'),markdown=raw.endsWith('.md'),id=markdown?raw.slice(0,-3):raw,page=developmentPage(id);
   if(!page)return c.text('找不到這個開發指引。',404);
   const text=pageMarkdown(page);return markdown?c.text(text):c.html(pageHtml(page.title,text,`/development/${id}.md`,undefined,undefined,undefined,undefined,publicOrigin));
 });
 app.all('/development/*',c=>c.text('找不到這個開發指引。',404));
 return app;
}

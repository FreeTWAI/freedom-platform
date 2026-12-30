import {publicLogo} from '../../packages/shared/public-images.js';
import {escapeHtml as escape,publicPageMeta} from '../../packages/shared/html.js';
import type {Pool} from 'pg';
import {readPublishedSquadOutcome} from './squad-outcomes.js';
import {listEventOutcomeBacklinks} from '../community/event-outcomes.js';
export async function publicSquadOutcomeHtml(pool:Pool,id:string,origin:string,eventLinksEnabled:boolean){
 const row=await readPublishedSquadOutcome(pool,id,null);
 const backlinks=eventLinksEnabled?await listEventOutcomeBacklinks(pool,{kind:'squad_outcome',id},null):{items:[]};
 const title=`${row.title}｜自由工坊小隊成果`;
 const head=publicPageMeta({origin,path:'/squad-outcomes/'+row.outcome_id,title,documentTitle:title,description:row.summary,type:'article'});
 return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<link rel="stylesheet" href="/highlights.css"></head><body><header class="hl-top"><a href="/">${publicLogo.highlights}</a></header><main><article><h1>${escape(row.title)}</h1><p>小隊：${escape(row.squad_name)} · 作者：${escape(row.author.display_name)}</p><p>作者明確公開的小隊成果；不代表平台驗收、出席、職務或 XP。</p>${row.summary.split(/\n+/).map(line=>`<p>${escape(line)}</p>`).join('')}${row.artifact_url?`<p><a href="${escape(row.artifact_url)}" target="_blank" rel="noopener noreferrer">作者提供的成果來源 ↗</a></p>`:''}${backlinks.items.length?`<section><h2>來自哪場活動</h2><ul>${backlinks.items.map(item=>`<li><a href="${escape(item.path)}">${escape(item.event_title)} · ${escape(item.title)}</a></li>`).join('')}</ul></section>`:''}</article></main><footer class="hl-foot"><a href="/#squad-outcomes/${row.outcome_id}">登入後查看成果</a></footer></body></html>`;
}

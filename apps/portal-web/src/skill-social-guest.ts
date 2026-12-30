import type {OriginalSocialMetadata} from './modules/GitHubSocial';
import type {GitHubMetrics} from './modules/github-social-client';

type Metrics=Partial<GitHubMetrics>;
const count=(n?:number|null)=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString('zh-TW'):null;
const date=(s?:string|null)=>s&&!Number.isNaN(Date.parse(s))?new Date(s).toLocaleDateString('zh-TW'):null;

function setCount(link:HTMLAnchorElement,className:string,text:string|null){
  link.querySelector('.'+className)?.remove();
  if(text===null)return;
  const label=document.createElement('span');
  label.className=className;label.textContent=text;link.append(label);
  return label;
}

// Mirror the compact GitHubBookSocial links. Only fixed markup goes through
// the HTML parser. Repository URLs and metric values are assigned separately.
export function enhanceSkillSocial(node:HTMLElement,signal:AbortSignal):boolean{
  const book=node.dataset.skillSocial,repo=node.dataset.repository?.replace(/\/$/,'');
  if(!book||!/^[a-z0-9-]+$/.test(book)||!repo||!/^https:\/\/github\.com\/[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repo))return false;
  if(signal.aborted||!node.isConnected||node.contains(document.activeElement))return false;
  const cache:OriginalSocialMetadata|undefined=node.dataset.originalCache?JSON.parse(node.dataset.originalCache):undefined;
  const live=cache?.full_name?cache:undefined;
  const root=document.createElement('div');
  root.className='github-book-social github-book-social-compact';
  root.dataset.githubBook=book;
  root.setAttribute('aria-label','原作者 GitHub 數據與操作');
  root.innerHTML=`<div class="github-social-overview"><div class="github-social-actions">
    <a class="btn btn-ghost github-star-control" aria-label="前往 GitHub 加星 ↗" title="前往原作 GitHub 加星"><span class="github-star-icon" aria-hidden="true">☆</span></a>
    <a class="github-fork-link github-count-control" title="複製專案" aria-label="複製專案 ↗"><svg class="github-fork-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="6" cy="5" r="2.3"/><circle cx="18" cy="5" r="2.3"/><circle cx="12" cy="19" r="2.3"/><path d="M6 7.5v2.8c0 2.8 6 1.2 6 5.3v1.1M18 7.5v2.8c0 2.8-6 1.2-6 5.3"/></svg></a>
  </div><details class="github-metrics-details"><summary aria-label="更多 GitHub 數據">更多</summary>
    <div class="github-metrics-expanded"><div class="github-social-source"><a>原作者 GitHub ↗</a><a>追蹤原作者 ↗</a></div>
    <dl class="github-book-metrics"><div><dt>待處理問題／變更</dt><dd></dd></div><div><dt>追蹤專案</dt><dd><a class="github-watch-link" aria-label="追蹤專案通知 ↗" title="前往 GitHub，選擇通知"></a></dd></div><div><dt>最近更新</dt><dd></dd></div></dl></div>
  </details></div>`;
  for(const link of root.querySelectorAll('a')){
    link.href=repo;link.target='_blank';link.rel='noopener noreferrer';
  }
  const star=root.querySelector<HTMLAnchorElement>('.github-star-control')!;
  const fork=root.querySelector<HTMLAnchorElement>('.github-fork-link')!;
  fork.href=repo+'/fork';
  const source=root.querySelector('.github-social-source')!;
  source.querySelector<HTMLAnchorElement>('a:last-child')!.href=repo.slice(0,repo.lastIndexOf('/'));
  const expanded=root.querySelector('.github-metrics-expanded')!;
  const watch=root.querySelector('.github-watch-link')!;
  const [issues,,pushed]=root.querySelectorAll('dd');
  if(live&&!live.original_author)root.querySelector('details')!.remove();
  if(live&&!live.social_metrics)root.querySelector('dl')!.remove();
  const retry=document.createElement('button'),note=document.createElement('p'),badge=document.createElement('span');
  retry.className='github-retry';retry.textContent='重讀數據';retry.onclick=refresh;
  note.className='github-metrics-note';badge.className='badge';badge.textContent='已封存';
  function paint(value?:Metrics,failed=false){
    const stars=count(value?.stargazers_count),forks=count(value?.forks_count);
    const label=setCount(star,'github-star-count',stars);
    if(label){label.id='stars-'+book;star.setAttribute('aria-describedby',label.id);}
    else star.removeAttribute('aria-describedby');
    setCount(fork,'github-fork-count',forks);
    fork.title=forks===null?'複製專案':`複製專案 · ${forks} 次複製`;
    issues.textContent=count(value?.open_issues_count)??'—';
    watch.textContent=count(value?.subscribers_count)??'—';
    pushed.textContent=date(value?.pushed_at)??'—';
    if(value?.archived)source.append(badge);else badge.remove();
    if(failed||value?.error){if(!retry.isConnected)fork.after(retry);}else retry.remove();
    const unknown=!value||value.error&&!value.checked_at,old=failed||value?.stale||value?.error,checked=date(value?.checked_at);
    const lead=unknown?'GitHub 數據暫時無法讀取':checked?`${old?'上次取得的數據':'數據更新'} · ${checked}`:'';
    note.textContent=[lead,value?.language].filter(Boolean).join(' · ');
    if(note.textContent&&(!live||live.social_metrics))(unknown||old?root:expanded).append(note);else note.remove();
  }
  let last:Metrics|undefined;
  async function refresh(){
    retry.disabled=true;
    if(!last){paint();note.textContent='正在讀取 GitHub 數據…';}
    let failed=false;
    try{
      const response=await fetch('/api/v1/github/books/'+book+'/metrics',{signal:AbortSignal.timeout(20_000)});
      if(!response.ok)throw Error('metrics unavailable');
      last=await response.json();
    }catch{failed=true;}
    retry.disabled=false;
    paint(last,failed);
  }
  if(live)paint({...live.social_metrics,stargazers_count:live.stars,stale:live.stale,checked_at:live.fetched_at});
  else void refresh();
  node.replaceChildren(root);
  return true;
}

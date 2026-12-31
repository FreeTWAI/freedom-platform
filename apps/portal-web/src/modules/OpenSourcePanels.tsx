import { useCallback,useEffect,useRef,useState,type FormEvent } from 'react';
import { requireItems } from '../api';
import { useModuleMutation,type ModulePanelProps } from './shared';
import { LoadError,SafeLink,type Project } from './OpenSourcePanelParts';
import { SkillSubmission } from './SkillSubmission';
import { relationshipLabels as sharedRelationshipLabels } from './skill-relationship-labels';
import {projectSkillBookPath,projectSkillDraft} from './SkillPublication';
import { GitHubAuthorFollow } from './GitHubAuthorFollow';

const relationshipLabels:Record<string,string>=sharedRelationshipLabels;

export function OpenSourcePanel({client,session,onNavigate}:ModulePanelProps) {
  const [projects,setProjects]=useState<Project[]>([]),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState<string|null>(null);
  const [resumeId,setResumeId]=useState<string|null>(()=>new URLSearchParams(window.location.hash.split('?')[1]??'').get('submission'));
  const [resumeTrigger,setResumeTrigger]=useState(0);
  const openSkill=(submissionId:string)=>{setResumeId(submissionId);setResumeTrigger(value=>value+1);const nextHash=`#opensource?submission=${encodeURIComponent(submissionId)}`;if(window.location.hash!==nextHash)window.location.hash=nextHash;};
  const [projectId,setProjectId]=useState<string|null>(()=>new URLSearchParams(window.location.hash.split('?')[1]??'').get('project'));
  useEffect(()=>{const change=()=>{const params=new URLSearchParams(window.location.hash.split('?')[1]??'');setResumeId(params.get('submission'));setProjectId(params.get('project'));};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[]);
  const loadSequence=useRef(0);
  const refresh=useCallback(async()=>{
    const sequence=++loadSequence.current,generation=client.sessionGeneration;
    const current=()=>sequence===loadSequence.current&&generation===client.sessionGeneration;
    setLoading(true);setLoadError(null);
    try{
      const items=requireItems<Project>(await client.get('/opensource/projects'),'開源作品');
      // A stable management link must also reach works beyond the collection's
      // first page. The domain endpoint applies the same current visibility ACL.
      if(current()&&projectId&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(projectId)&&!items.some(item=>item.project_id===projectId)){
        const project=await client.get<Project>(`/opensource/projects/${projectId}`);items.unshift(project);
      }
      if(current())setProjects(items);
    }
    catch(cause){if(current())setLoadError(cause instanceof Error?cause.message:'無法載入開源作品。');}
    finally{if(current())setLoading(false);}
  },[client,session.user.user_id,projectId]);
  useEffect(()=>{setProjects([]);void refresh();return()=>{loadSequence.current++;};},[refresh]);
  return <div className="stack">
    <SkillSubmission key={`${session.user.user_id}:${client.sessionGeneration}`} userId={session.user.user_id} resumeId={resumeId} resumeTrigger={resumeTrigger} client={client} withdrawnProjectIds={projects.filter(project=>Boolean(project.sharing_withdrawn_at)).map(project=>project.project_id)} onPublished={refresh}/>
    <LoadError error={loadError} retry={()=>void refresh()}/>
      <section className="stack" aria-label="社群開源作品"><div className="section-head"><h2>社群開源作品</h2><p>目前顯示 {projects.length} 件 · 自由探索，不必先談商務合作</p></div>
        {loading&&<p role="status">正在載入作品…</p>}
        {!loading&&!loadError&&projects.length===0&&<div className="card empty"><h3>第一件作品，從你開始</h3><p>登錄後會顯示使用說明、授權與固定版本，方便其他會員試用和參與。</p></div>}
        {projects.map(project=><ProjectCard key={project.project_id} project={project} own={project.owner_ref===session.user.user_id} client={client} session={session} reload={refresh} onNavigate={onNavigate} onOpenSkill={openSkill}/>)}
      </section>
    <details className="card"><summary>作品怎麼成為技能書？</summary><div className="stack"><p>在自己的作品卡按「製作技能書」，沿用已登錄的介紹建立私人草稿；檢查內容後按「送出技能」，即可公開為社群技能書。已有草稿會繼續原稿，不覆蓋你修改的內容。</p><p>不必先準備 100 則分享短文或示意圖；這些可在公開後選擇補充。原作者、來源與授權仍會保留，公會指定另有選書流程。</p></div></details>
  </div>;
}

function ProjectCard({project,own,client,reload,onNavigate,onOpenSkill}:ModulePanelProps & {project:Project;own:boolean;reload:()=>Promise<void>;onOpenSkill:(id:string,mode:'preview'|'complete')=>void}) {
  const {mutate,busy,error}=useModuleMutation(client),[editing,setEditing]=useState(false),[notice,setNotice]=useState<string|null>(null);
  const [draft,setDraft]=useState({title:project.title,description:project.description,use_notes:project.use_notes,demo_url:project.demo_url??''});
  const [githubManager,setGitHubManager]=useState(false),canEdit=own||githubManager;
  const skillPath=project.sharing_withdrawn_at?null:projectSkillBookPath(project.skill_book),skillDraft=projectSkillDraft(project.skill_book,own);
  const [confirmWithdrawal,setConfirmWithdrawal]=useState(false),[withdrawalConsent,setWithdrawalConsent]=useState(false);
  const card=useRef<HTMLElement>(null);
  useEffect(()=>{
    const focus=()=>{if(own&&new URLSearchParams(window.location.hash.split('?')[1]??'').get('project')===project.project_id)card.current?.focus();};
    focus();window.addEventListener('hashchange',focus);return()=>window.removeEventListener('hashchange',focus);
  },[own,project.project_id]);
  async function withdraw(){
    if(!withdrawalConsent||busy)return;
    const result=await mutate(`/opensource/projects/${project.project_id}/withdraw`,{},project.aggregate_version);
    if(result){setConfirmWithdrawal(false);setWithdrawalConsent(false);setNotice('已撤下分享；介紹與歷史內容仍保留在你的帳號。');await reload();}
  }
  async function makeSkill(){
    const result=await mutate<{submission:{submission_id:string;status:string}|null;created:boolean;catalog_book?:{book_id:string;title:string;public_path:string}|null}>(`/opensource/projects/${project.project_id}/skill-submission`,{},project.aggregate_version);
    if(!result)return;
    if(result.submission?.status==='ready_for_review'||result.submission?.status==='awaiting_upload')onOpenSkill(result.submission.submission_id,result.submission.status==='ready_for_review'?'preview':'complete');
    else setNotice('這件作品已有公開技能書，可直接閱讀。');
    await reload();
  }
  async function checkManagement(){const result=await mutate(`/opensource/projects/${project.project_id}/edit-access`,{});if(result){setGitHubManager(true);setNotice('已核對 GitHub Repo 管理權；儲存時會再次確認。');}}
  async function refreshVersion(){const result=await mutate(`/opensource/projects/${project.project_id}:refresh`,{},project.aggregate_version);if(result){setNotice('已重新查詢 GitHub；行銷草稿保留建立時的版本。');await reload();}}
  async function revise(event:FormEvent){event.preventDefault();const result=await mutate(`/opensource/projects/${project.project_id}:revise`,{...draft,demo_url:draft.demo_url.trim()||null},project.aggregate_version);if(result){setEditing(false);setNotice('使用說明已更新。');await reload();}}
  return <article ref={card} tabIndex={-1} className="card stack" aria-label={`開源作品：${project.title}`}>
    <div className="card-head"><div><p className="module-kicker">{project.repository_full_name}</p><h3>{project.title}</h3></div><span className="pill">{project.sharing_withdrawn_at?'已撤下分享・僅本人可見':skillPath?'已公開社群技能書':'已登錄作品'}</span></div>
    <p className="project-copy">{project.description}</p><div className="help-box"><strong>如何開始</strong><p className="project-copy">{project.use_notes}</p></div>
    <dl className="meta"><div><dt>登錄者</dt><dd>{project.owner_name} · {relationshipLabels[project.relationship]}（自行聲明）</dd></div><div><dt>授權</dt><dd>{project.current_version.license_spdx==='NOASSERTION'?'尚未確認，請先閱讀原始授權':project.current_version.license_spdx}</dd></div><div><dt>固定版本</dt><dd><code>{project.current_version.commit_sha.slice(0,12)}</code> · {project.current_version.is_fork?'衍生儲存庫':'原始儲存庫'}{project.current_version.archived?' · 已封存':''}</dd></div></dl>
    <div className="actions"><SafeLink href={project.current_version.readme_url}>閱讀文件／開始使用</SafeLink><SafeLink href={`${project.repository_url}/issues`}>參與討論</SafeLink>{project.demo_url&&<SafeLink href={project.demo_url}>開啟展示</SafeLink>}{project.current_version.license_evidence_url&&<SafeLink href={project.current_version.license_evidence_url}>查看授權</SafeLink>}</div>
    <GitHubAuthorFollow key={project.repository_full_name.split('/')[0]} username={project.repository_full_name.split('/')[0]} client={client}/>
    <div className="actions">
      {skillPath?<a className="btn btn-primary" href={skillPath} target="_blank" rel="noopener noreferrer">閱讀已公開技能書 ↗</a>:own&&skillDraft?<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>onOpenSkill(skillDraft.submissionId,skillDraft.mode)}>繼續製作技能書</button>:own&&<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>void makeSkill()}>{project.sharing_withdrawn_at?'重新預覽並公開':'製作技能書'}</button>}
      {skillPath&&<a className="btn btn-ghost" href="/#skills">前往技能書架</a>}
    </div>
    {own&&skillDraft&&<p className="field-hint">{skillDraft.mode==='preview'?'草稿已備妥，等你預覽並公開。':'草稿仍在等候上傳內容；可繼續補充，原稿會保留。'}</p>}
    <p className="hint">來源關係為登錄者自行聲明，請依原始授權使用。</p>
    {error&&<p role="alert" className="banner banner-error">{error}</p>}{notice&&<p role="status" className="status-note">{notice}</p>}
    {!canEdit&&<div className="stack"><p className="hint">組織 Repo 的管理者也可編輯公開介紹。先連結 GitHub，並讓授權涵蓋此 Repo（admin／maintain）。</p><div className="actions"><button className="btn btn-ghost" disabled={busy} onClick={()=>void checkManagement()}>核對 GitHub 管理權</button>{onNavigate&&<button className="btn btn-ghost" onClick={()=>onNavigate('community')}>連結 GitHub</button>}</div></div>}
    {canEdit&&<div className="actions"><button className="btn btn-ghost" disabled={busy} onClick={()=>void refreshVersion()}>更新 GitHub 版本</button><button className="btn btn-ghost" disabled={busy} onClick={()=>{setDraft({title:project.title,description:project.description,use_notes:project.use_notes,demo_url:project.demo_url??''});setEditing(!editing);}}>編輯作品介紹</button>{own&&onNavigate&&<button className="btn btn-ghost" onClick={()=>onNavigate('marketing')}>為作品準備行銷</button>}</div>}
    {own&&!project.sharing_withdrawn_at&&<div className="actions"><button type="button" className="btn btn-secondary btn-small" disabled={busy||editing} onClick={()=>setConfirmWithdrawal(true)}>撤下作品分享</button></div>}
    {confirmWithdrawal&&!project.sharing_withdrawn_at&&<section className="help-box stack" aria-label="確認撤下作品分享"><p>撤下「{project.title}」的公開頁、圖片、技能書架與會員目錄；舊版連結及尚未完成的升級稿也會關閉，共創入口暫停展示。內容保留給你編輯，重新預覽並同意後才會再公開。</p><p className="hint">原始 GitHub Repo、別人已保存的副本及獨立收錄的公會技能書不受影響。</p><label className="choice"><input type="checkbox" checked={withdrawalConsent} disabled={busy} onChange={event=>setWithdrawalConsent(event.target.checked)}/>我了解這件作品的所有分享版本都會撤下</label><div className="actions"><button type="button" className="btn btn-secondary btn-small" disabled={busy||!withdrawalConsent} onClick={()=>void withdraw()}>確認撤下作品分享</button><button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={()=>{setConfirmWithdrawal(false);setWithdrawalConsent(false);}}>保留分享</button></div></section>}
    {editing&&<form className="stack" onSubmit={revise}><p className="hint">{project.sharing_withdrawn_at?'修改僅本人可見；重新預覽並公開前，不會恢復分享。':'儲存會更新目前分享中的介紹。若要先保留私人修改，請先撤下分享。'}</p><label className="field">作品名稱<input required maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label><label className="field">這個作品可以做什麼<textarea required maxLength={2000} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label><label className="field">如何開始使用<textarea required maxLength={3000} value={draft.use_notes} onChange={e=>setDraft({...draft,use_notes:e.target.value})}/></label><label className="field">展示網址（選填）<input type="url" value={draft.demo_url} onChange={e=>setDraft({...draft,demo_url:e.target.value})}/></label><button className="btn btn-primary" disabled={busy}>儲存作品介紹</button></form>}
  </article>;
}

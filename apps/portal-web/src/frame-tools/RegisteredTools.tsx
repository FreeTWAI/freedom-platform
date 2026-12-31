import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from 'react';
import type {PortalFeatureContext} from '../features/types';
import type {PortalClient} from '../api';
import type {SiteConfig} from '../modules/Community';
import {GuildToolPage} from '../guild-tools/GuildToolPage';
import {GUILD_TOOLS,type GuildTool} from '../guild-tools/catalog';
import {PageLoadBoundary} from '../LazyPage';
import {BRIDGE_VERSION,SCOPES,isNativeTool,type ToolRecord} from '../../../../modules/guild-tools/contract';

let frameModule:Promise<typeof import('./FrameTool')>;
const loadFrameTool=()=>frameModule??=import('./FrameTool');
const FrameTool=lazy(()=>loadFrameTool().then(m=>({default:m.FrameTool})));
const loadingTool=<p role="status">載入工具…</p>;

export function RegisteredTools({onTools,guildKey,tool,toolId,children,site,onNavigate,client,memberKey='guest'}:{onTools?:PortalFeatureContext['onTools'];guildKey:string;tool?:GuildTool;toolId?:string;children?:ReactNode;site?:SiteConfig|null;onNavigate?:(hash:string)=>void;client?:PortalClient;memberKey?:string}){
 const managing=useRef(false);
 const [items,setItems]=useState<ToolRecord[]>([]),[loadedGuild,setLoadedGuild]=useState<string|null>(null),[error,setError]=useState(''),[tokenAvailable,setTokenAvailable]=useState(false),[registrationAvailable,setRegistrationAvailable]=useState(false),[manage,setManage]=useState(false),[leader,setLeader]=useState(false),[member,setMember]=useState(false),[adding,setAdding]=useState(false),[editing,setEditing]=useState<ToolRecord|undefined>(undefined),[previewDraft,setPreviewDraft]=useState<ToolRecord|null>(null),[draftError,setDraftError]=useState(''),[draftBusy,setDraftBusy]=useState(false);
 useEffect(()=>{let live=true;setLoadedGuild(null);setManage(false);setLeader(false);setMember(false);setRegistrationAvailable(false);setTokenAvailable(false);setAdding(false);setEditing(undefined);setPreviewDraft(null);setDraftError('');setError('');
 const load=()=>(client&&memberKey!=='guest'?client.get<{items:ToolRecord[]}>(`/guilds/${guildKey}/tools`):fetch(`/api/v1/public/guilds/${guildKey}/tools`,{credentials:'omit'}).then(r=>{if(!r.ok)throw Error('工具列表暫時無法載入。');return r.json();})).then(r=>{if(live){setItems(r.items);setLoadedGuild(guildKey);setError('');}}).catch(e=>{if(live)setError(e instanceof Error?e.message:String(e));});void load();
 if(client&&memberKey!=='guest')void client.get<{manage:boolean;leader:boolean;member?:boolean;registration_available:boolean;token_exchange_available:boolean}>(`/guilds/${guildKey}/tools/access`).then(r=>{if(live){managing.current=r.manage;setManage(r.manage);setLeader(r.leader);setMember(Boolean(r.member));setRegistrationAvailable(r.registration_available);setTokenAvailable(r.token_exchange_available);}}).catch(()=>{});
 let timer:ReturnType<typeof setInterval>|null=null;
 const startTimer=()=>{if(timer!==null||document.visibilityState!=='visible')return;timer=setInterval(()=>{if(managing.current&&document.visibilityState==='visible')void load();},5000);};
 const stopTimer=()=>{if(timer!==null){clearInterval(timer);timer=null;}};
 const onVisibility=()=>{if(document.visibilityState==='visible'){if(managing.current)void load();startTimer();}else stopTimer();};
 startTimer();
 document.addEventListener('visibilitychange',onVisibility);
 return()=>{live=false;managing.current=false;stopTimer();document.removeEventListener('visibilitychange',onVisibility);};},[guildKey,client,memberKey]);
 const loaded=loadedGuild===guildKey;
 useEffect(()=>{
   if(!onTools || (!loaded && !error))return;
   const visible = items.filter(t => t.guild_key===guildKey && t.state==='enabled' && !t.draft_expires_at);
   onTools(guildKey, error ? [] : visible.map(({guild_key,tool_id,title}) => ({guild_key,tool_id,title})));
 },[onTools,loaded,error,items,guildKey]);
 const frames=items.filter(t=>!isNativeTool(t.guild_key,t.tool_id));
 const drafts=frames.filter(t=>t.state==='pending'&&Boolean(t.draft_expires_at));
 const routeTool=toolId??tool?.tool_id;
 // Reserved native tools never wait for the registry; only the arcade can be replaced by a registered frame.
 const reserved=!!routeTool&&isNativeTool(guildKey,routeTool);
 const needsFrame=!!routeTool&&!reserved;
 const arcade=guildKey==='guild_games'&&routeTool==='arcade';
 // Overlap the registry read. Only a selected frame should surface an import error.
 useEffect(()=>{
  if(!needsFrame)return;
  void loadFrameTool().catch(()=>{});
  if(arcade)void import('./legacy-arcade').catch(()=>{});
 },[needsFrame,arcade]);
 const selected=frames.find(t=>t.tool_id===routeTool);
 const activeDraft=!adding?(previewDraft??(selected?.state==='pending'&&selected.draft_expires_at?selected:null)):null;
 const catalog=[...GUILD_TOOLS.filter(t=>!frames.some(r=>r.tool_id===t.tool_id&&r.guild_key===t.guild_key)),...frames.filter(t=>!t.draft_expires_at&&(t.state==='enabled'||manage)).map(t=>({...t,kind:'frame' as const,old_routes:[]}))];
 const decideDraft=async(draft:ToolRecord,action:'accept'|'withdraw')=>{
  if(!client)return;
  setDraftBusy(true);setDraftError('');
  try{
   const res=await client.post<{state:'enabled'|'disabled';revision:number}>(`/guilds/${guildKey}/tools/${draft.tool_id}/${action}`,{},{idempotencyKey:crypto.randomUUID(),ifMatch:draft.revision});
   setItems(prev=>action==='accept'?prev.map(t=>t.id===draft.id?{...t,state:res.state,draft_expires_at:null}:t):prev.filter(t=>t.id!==draft.id));
   if(previewDraft?.id===draft.id)setPreviewDraft(null);
   if(action==='withdraw'&&selected?.id===draft.id)location.hash=`#guilds/${guildKey}/tools`;
  }catch(e){setDraftError(e instanceof Error?e.message:'操作未完成。');}finally{setDraftBusy(false);}
 };
 return <><GuildToolPage guildKey={guildKey} tool={selected?{...selected,kind:'frame',old_routes:[]}:tool??(toolId?{tool_id:toolId,guild_key:guildKey,title:'工具',kind:'frame',old_routes:[]}:undefined)} site={site} onNavigate={onNavigate} tools={catalog} loaded={loaded} loadError={error}>
 {reserved?children:error?(tool?children:<p role="alert">{error}</p>):!loaded?loadingTool:selected?
  <PageLoadBoundary key={`${selected.id}:${selected.revision}:${memberKey}:${client?.sessionGeneration}`} label={selected.title}>
   <Suspense fallback={loadingTool}><FrameTool tool={selected} client={client} memberKey={memberKey} onNavigate={onNavigate} manage={manage&&!adding}/></Suspense>
  </PageLoadBoundary>:children}
 </GuildToolPage>{client&&(manage||member)&&<div className="stack">
 {!adding&&!activeDraft&&!(selected?.state==='pending'&&manage)&&<div className="actions">
 {manage&&registrationAvailable&&<button type="button" className="btn btn-secondary btn-small" onClick={()=>{setEditing(undefined);setAdding(true);}}>新增工具</button>}
 {!manage&&member&&registrationAvailable&&<button type="button" className="btn btn-secondary btn-small" onClick={()=>{setEditing(undefined);setAdding(true);}}>提出工具草稿</button>}
 {selected&&leader&&registrationAvailable&&<button type="button" className="btn btn-secondary btn-small" onClick={()=>{setEditing(selected);setAdding(true);}}>修改登錄</button>}
 {selected&&leader&&selected.state==='enabled'&&<button type="button" className="btn btn-ghost btn-small" onClick={async()=>{try{await client.post(`/guilds/${guildKey}/tools/${selected.tool_id}/disable`,{},{idempotencyKey:crypto.randomUUID(),ifMatch:selected.revision});setItems(items.map(t=>t.id===selected.id?{...t,state:'disabled'}:t));}catch(e){setError(String(e));}}}>停用工具</button>}
 </div>}
 {!adding&&!activeDraft&&!selected&&drafts.length>0&&<div className="stack" aria-label="工具草稿">
 {draftError&&<p role="alert">{draftError}</p>}
 {drafts.map(draft=><article className="card stack" key={draft.id}><div className="card-head"><strong>{draft.title}</strong><span>{manage?(draft.registered_by_name??'公會成員'):'草稿 · 24 小時內有效'}</span></div><div className="actions"><button type="button" className="btn btn-secondary btn-small" onClick={()=>{setDraftError('');setPreviewDraft(draft);}}>預覽</button>{manage?<><button type="button" className="btn btn-secondary btn-small" disabled={draftBusy} onClick={()=>void decideDraft(draft,'accept')}>接受</button><button type="button" className="btn btn-ghost btn-small" disabled={draftBusy} onClick={()=>void decideDraft(draft,'withdraw')}>不接受</button></>:<button type="button" className="btn btn-ghost btn-small" disabled={draftBusy} onClick={()=>void decideDraft(draft,'withdraw')}>撤回</button>}</div></article>)}
 </div>}
 {activeDraft&&<section className="tool-registration" aria-label="草稿預覽"><h3>{activeDraft.title}</h3><p>{manage?`${activeDraft.registered_by_name??'公會成員'} · 草稿 · 24 小時內有效`:'草稿 · 24 小時內有效'}</p><iframe title="登錄工具預覽" src={'/guild-tool-preview/'+activeDraft.id} width="100%" height="560"/>{draftError&&<p role="alert">{draftError}</p>}<div className="actions">{manage&&<button type="button" className="btn btn-secondary btn-small" disabled={draftBusy} onClick={()=>void decideDraft(activeDraft,'accept')}>接受</button>}<button type="button" className="btn btn-ghost btn-small" disabled={draftBusy} onClick={()=>void decideDraft(activeDraft,'withdraw')}>{manage?'不接受':'撤回'}</button><button type="button" className="btn btn-secondary btn-small" onClick={()=>{setPreviewDraft(null);if(selected)location.hash=`#guilds/${guildKey}/tools`;}}>關閉</button></div></section>}
 {adding&&<Registration tokenAvailable={tokenAvailable} key={editing?.id??'new'} editing={editing} client={client} guildKey={guildKey} leader={leader} manage={manage} onCreated={r=>setItems(prev=>[...prev.filter(t=>t.id!==r.id),r])} onClose={()=>setAdding(false)}/>}
 {selected?.state==='pending'&&!selected.draft_expires_at&&manage&&!adding&&<Registration tokenAvailable={tokenAvailable} client={client} guildKey={guildKey} leader={leader} manage={manage} initialRecord={selected} onClose={()=>{location.hash=`#guilds/${guildKey}/tools`;}}/>}
 </div>}</>;

}
function Registration({tokenAvailable,client,guildKey,leader,manage,onClose,onCreated,initialRecord,editing}:{client:PortalClient;guildKey:string;leader:boolean;manage:boolean;onClose:()=>void;onCreated?:(r:ToolRecord)=>void;initialRecord?:ToolRecord;editing?:ToolRecord;tokenAvailable:boolean}){
 const [url,setUrl]=useState(editing?.entry_url??''),[title,setTitle]=useState(editing?.title??''),[id,setId]=useState(editing?.tool_id??'tool-'+crypto.randomUUID().slice(0,8));
 const [profile,setProfile]=useState<'sandboxed'|'origin'>(editing?.profile??'sandboxed'),[scopes,setScopes]=useState<string[]>(editing?.scopes??SCOPES.filter(s=>s!=='session:exchange')),[permissions,setPermissions]=useState<string[]>(editing?.permissions??[]);
 const [proof,setProof]=useState<{challenge_id:string;url:string;contents:string}|null>(null),[record,setRecord]=useState<ToolRecord|null>(initialRecord??null),[ready,setReady]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);const preview=useRef<HTMLIFrameElement>(null);
 useEffect(()=>{if(!record)return;let complete=false;const f=(e:MessageEvent)=>{if(e.source===preview.current?.contentWindow&&e.origin===location.origin&&e.data?.type==='guild-tool-preview-ready'&&e.data.id===record.id){complete=true;setReady(true);setError('');}};addEventListener('message',f);const timer=setTimeout(()=>{if(!complete)setError('未收到工具回應，請作者確認可嵌入並使用 bridge v2。');},12000);return()=>{removeEventListener('message',f);clearTimeout(timer);};},[record]);
 const challenge=async()=>{setBusy(true);setError('');try{setProof(await client.post(`/guilds/${guildKey}/tools/origin-challenges`,{entry_url:url},{idempotencyKey:crypto.randomUUID()}));}catch(e){setError(e instanceof Error?e.message:'無法建立驗證。');}finally{setBusy(false);}};
 const submit=async()=>{setBusy(true);setError('');try{if(record){await client.post(`/guilds/${guildKey}/tools/${record.tool_id}/accept`,{},{idempotencyKey:crypto.randomUUID(),ifMatch:record.revision});location.assign('/#guilds/'+guildKey+'/tools/'+record.tool_id);location.reload();}else{const r=await client.post<ToolRecord>(`/guilds/${guildKey}/tools`,{tool_id:id,title,entry_url:url,bridge_version:BRIDGE_VERSION,profile,scopes,permissions,...(profile==='origin'?{origin_challenge_id:proof?.challenge_id}:{})},{idempotencyKey:crypto.randomUUID(),...(editing?{ifMatch:editing.revision}:{})});setRecord(r);onCreated?.(r);}}catch(e){setError(e instanceof Error?e.message:'操作未完成。');}finally{setBusy(false);}};
 const toggle=(values:string[],value:string)=>values.includes(value)?values.filter(v=>v!==value):[...values,value];
 const heading=editing?'修改登錄':manage?'新增工具':'提出工具草稿';
 return <section className="tool-registration" aria-label={heading}><h3>{heading}</h3>{!record?<><label className="field">名稱<input value={title} maxLength={20} onChange={e=>setTitle(e.target.value)}/></label><label className="field">網址<input type="url" value={url} onChange={e=>{setUrl(e.target.value);setProof(null);}}/></label><details><summary>進階</summary><label className="field">工具代號<input value={id} disabled={!!editing} maxLength={48} onChange={e=>setId(e.target.value)}/></label><label className="field">隔離模式<select aria-label="隔離模式" value={profile} onChange={e=>{setProfile(e.target.value as 'sandboxed'|'origin');if(e.target.value==='sandboxed')setScopes(s=>s.filter(x=>x!=='session:exchange'));setProof(null);}}><option value="sandboxed">隔離（建議）</option><option value="origin">獨立來源（須驗證整個網域）</option></select></label><fieldset><legend>允許功能</legend>{SCOPES.map((scope,i)=>(scope!=='session:exchange'||profile==='origin'&&tokenAvailable)&&<label key={scope}><input type="checkbox" checked={scopes.includes(scope)} disabled={scope==='context:read'} onChange={()=>setScopes(toggle(scopes,scope))}/>{['有限身分','開啟分享','裝置存檔','遊戲上傳','公會導覽','調整高度','工具身分'][i]}</label>)}</fieldset><fieldset><legend>瀏覽器權限</legend>{(['downloads','fullscreen'] as const).map((p,i)=><label key={p}><input type="checkbox" checked={permissions.includes(p)} onChange={()=>setPermissions(toggle(permissions,p))}/>{['下載圖片','全螢幕'][i]}</label>)}</fieldset></details>{profile==='origin'&&<div><button className="btn btn-secondary btn-small" disabled={busy} onClick={()=>void challenge()}>建立來源驗證</button>{proof&&<><p>將以下內容放到 <a href={proof.url} target="_blank" rel="noreferrer">根目錄驗證檔</a>，30 分鐘內預覽。</p><pre>{proof.contents}</pre></>}</div>}</>:<><p>{record.title} · {new URL(record.entry_url).host}</p><details><summary>允許功能</summary><p>{record.scopes.join('、')} · {record.profile==='sandboxed'?'隔離':'獨立來源'}</p></details><iframe ref={preview} title="登錄工具預覽" src={'/guild-tool-preview/'+record.id} width="100%" height="560"/></>}
 {error&&<p role="alert">{error}</p>}{record&&!manage&&<p role="status">草稿 · 24 小時內有效</p>}{record&&manage&&!leader&&record.revision>1&&!record.draft_expires_at&&<p role="status">變更權限後請會長再次確認。</p>}<div className="actions">{(!record||manage&&(leader||record.revision===1||Boolean(record.draft_expires_at)))&&<button className="btn btn-primary" disabled={busy||!!record&&!ready||!record&&profile==='origin'&&!proof} onClick={()=>void submit()}>{record?'加入啟動台':'預覽'}</button>}<button type="button" className="btn btn-secondary btn-small" onClick={onClose}>關閉</button><a className="btn btn-ghost btn-small" href="/guild-tool.md" target="_blank" rel="noreferrer">工具製作指南</a></div></section>;
}

import {formatEventTime} from '../../../../packages/shared/event-time';
import {shareKindLabel} from '../share/share-labels';
import { lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import './AdminPermissions.css';
import './AdminLayout.css';
import {ADMIN_ACCESS_EXPIRED_MESSAGE,AdminClient,AdminRequestError} from './admin-client';
import {AdminCredentials} from './AdminCredentials';
import type {SetupStatus} from './AdminGitHubSetup';
import type {ManagedGuild} from './AdminGuildManagement';
import {PageLoadBoundary} from '../LazyPage';
import {guildLabel} from './GuildName';
import {PageTools} from '../PageTools';
import {AdminTools} from '../frame-tools/AdminTools';
import {AdminOrganizerClaims} from './AdminOrganizerClaims';
import {AdminInbox,useAdminQueues} from './AdminInbox';
import {AdminPeople} from './AdminPeople';
import {AdminReports,MemberReportingProvider} from './MemberReporting';
import {SocialAchievementReview} from './SocialAchievements';
import {adminDestinations,adminPlaces,adminLabels,pendingLabels,objectPage,locationTab,placeOf,systemLabels,type AdminTab} from './admin-places';
import type {PortalClient} from '../api';
import type {ShareKind} from '../../../../modules/shares/types';

const AdminGitHubSetup=lazy(()=>import('./AdminGitHubSetup').then(module=>({default:module.AdminGitHubSetup})));
const AdminCommunityCertification=lazy(()=>import('./AdminCommunityCertification').then(module=>({default:module.AdminCommunityCertification})));
const AdminAuthorClaims=lazy(()=>import('./AdminAuthorClaims').then(module=>({default:module.AdminAuthorClaims})));
const AdminStoreAdmissions=lazy(()=>import('./AdminStoreAdmissions').then(module=>({default:module.AdminStoreAdmissions})));
const AdminReviewCenter=lazy(()=>import('./AdminReviewCenter').then(module=>({default:module.AdminReviewCenter})));
const AdminGuildWorkspace=lazy(()=>import('./GuildWorkspace').then(module=>({default:module.AdminGuildWorkspace})));
const AdminGuildManagement=lazy(()=>import('./AdminGuildManagement').then(module=>({default:module.AdminGuildManagement})));

type Admin = {admin_id:string;email:string;display_name:string;role:string;community_id:string};
type Bootstrap = {store_admissions_enabled?:boolean;github_setup_enabled?:boolean;tool_reports_enabled?:boolean;community_certification_enabled?:boolean;admin:Admin;csrf_token:string;available_skill_books:{id:string;title:string}[];pending_guild_appointments?:{guild_key:string;name:string;state:'pending'|'bound';bound_user_id:string|null}[];summary:{members:number;active_members:number;pending_guild_applications:number;guilds:number;admins:number}};
type AccessState='pending'|'ready'|'pending_removal'|'revoked';
type MemberAdmin={admin_id:string;active:boolean;aggregate_version:number;access_state:AccessState};
type Member = {platform_admin?:MemberAdmin|null;user_id:string;email:string;display_name:string;active:boolean;is_test_account:boolean;onboarding_required:boolean;onboarding_completed_at:string|null;onboarding_entry_mode?:'assessment'|'quick';aggregate_version:number;guilds:{guild_key:string;name:string}[]};
type GuildApplication = {application_id:string;name:string;profession:string;reason:string;state:string;applicant_name:string;applicant_email?:string;aggregate_version:number;review_reason?:string|null;reviewreason?:string|null;approved_guild_key?:string|null;approved_guild_name?:string|null;approved_guild_alias?:string|null};
type Guild = ManagedGuild & {first_step:string;module_key:string};
type AdminNomination = {aggregate_version?:number;access_state?:AccessState;user_id?:string|null;admin_id?:string;email?:string|null;display_name?:string;role?:string;state?:string;status?:string;enabled?:boolean;active?:boolean;identity_binding?:'no_member_account'|'unverified_email_match'|'verified_email_match';member_account_present?:boolean;member_account_active?:boolean;member_email_verified?:boolean};
type Audit = {audit_id?:string;admin_name?:string;actor_email?:string;actor_name?:string;actor_display_name?:string;action:string;reason:string;target_ref?:string;target_id?:string;target_type?:string;created_at?:string;at?:string};
type ClientError = {error_id:string;user_id:string;display_name:string;action:string;error_code:string;http_status:number|null;created_at:string};
type ClientErrorGroup={key:string;action:string;error_code:string;http_status:number|null;count:number;latest_created_at:string;members:{user_id:string;display_name:string}[]};
const CLIENT_ERROR_LABELS:Record<string,string>={network_error:'網路連線異常',not_found:'找不到資料',profile_not_found:'找不到個人檔案',github_repository_unavailable:'GitHub 儲存庫無法存取',internal_error:'系統暫時異常',login_required:'需要重新登入',unauthorized:'需要重新登入',forbidden:'沒有操作權限',validation_error:'輸入資料不正確',rate_limited:'請求過於頻繁'};
const clientErrorLabel=(code:string)=>CLIENT_ERROR_LABELS[code]??'其他錯誤';
const clientErrorActionLabel=(action:string)=>{
  const [method='',path='']=action.trim().split(/\s+/,2);
  const segs=path.split('/').filter(Boolean);
  const seg=segs[0]==='me'?(segs[1]??'me'):(segs[0]??'');
  const target=({events:'活動',members:'會員',guilds:'公會',social:'社群互動',shares:'分享內容',profile:'個人檔案',onboarding:'新手引導',books:'技能書',opensource:'開源作品',commerce:'商店與訂單',tasks:'任務看板','task-board':'任務看板',channels:'頻道',notifications:'通知',home:'首頁'} as Record<string,string>)[seg];
  const verb=method==='GET'?'讀取':method==='POST'||method==='PUT'||method==='PATCH'?'送出':method==='DELETE'?'刪除':'操作';
  return target?`${verb}${target}`:`${verb}資料`;
};
const groupClientErrors=(items:ClientError[]):ClientErrorGroup[]=>{
  const groups=new Map<string,ClientErrorGroup>();
  for(const entry of items){
    const key=JSON.stringify([entry.action,entry.error_code,entry.http_status]);
    const existing=groups.get(key);
    if(existing){
      existing.count+=1;
      if(entry.created_at>existing.latest_created_at)existing.latest_created_at=entry.created_at;
      if(!existing.members.some(m=>m.user_id===entry.user_id))existing.members.push({user_id:entry.user_id,display_name:entry.display_name});
    }else{
      groups.set(key,{key,action:entry.action,error_code:entry.error_code,http_status:entry.http_status,count:1,latest_created_at:entry.created_at,members:[{user_id:entry.user_id,display_name:entry.display_name}]});
    }
  }
  return [...groups.values()];
};
type PendingEvent={event_id:string;title:string;description:string;organizer_name:string;guild_name:string|null;starts_at:string;location:string;aggregate_version:number};
type HeldShare={share_id:string;kind:ShareKind;title:string;public_url:string|null;open_reports:number;reasons:string[];hidden_at:string|null};

type ApplicationState='pending'|'approved'|'declined'|'all';
function loadIdentity(tab: AdminTab, objectId: string | null, manage: boolean, includeTest: boolean, applicationState: ApplicationState) {
  const filter = tab === 'members' ? includeTest : tab === 'guild-applications' ? applicationState : null;
  return JSON.stringify([tab, objectId, manage, filter]);
}
type GuildReviewDraft={opened:boolean;decision:'approve'|'merge'|'reject';selectedBooks:string[];alias:string;title:string;target:string;name:string;purpose:string;firstStep:string;moduleKey:string;reviewReason:string};
const accessLabel=(state?:AccessState)=>state==='ready'?'可登入管理頁':state==='pending'?'登入權限同步中':state==='pending_removal'?'停用同步中':state==='revoked'?'登入權限已停用':'登入權限待確認';
const moduleOptions=[['guilds','公會交流'],['engagement','社群參與'],['positioning','定位與陪跑'],['supplier','供貨'],['retail','商店與銷售'],['opensource','開源作品'],['marketing','行銷'],['workbench','互助協作']];
export function AdminPanel({memberClient}:{memberClient?:PortalClient}={}){
  const client=useRef(new AdminClient()).current;
  const moderationPending=useRef(false);
  const moderationChanged=useCallback((pending:boolean)=>{moderationPending.current=pending;},[]);
  const [canReviewAchievements,setCanReviewAchievements]=useState(false);
  const certificationGuards=useRef(new Set<()=>boolean>());
  const registerCertificationLeave=useCallback((guard:()=>boolean)=>{certificationGuards.current.add(guard);return()=>{certificationGuards.current.delete(guard);};},[]);
  const [bootstrap,setBootstrap]=useState<Bootstrap|null>(null),[bootError,setBootError]=useState(''),[booting,setBooting]=useState(true),[tab,setTab]=useState<AdminTab>(locationTab);
  const [githubParameters]=useState(()=>window.location.pathname==='/admin/github/callback'?new URLSearchParams(window.location.search):null);
  const githubCompletion=useRef<{owner:string;promise:Promise<SetupStatus>}|null>(null);
  const [objectId,setObjectId]=useState<string|null>(()=>new URLSearchParams(window.location.search).get('object'));
  const placeView=(tab:AdminTab)=>adminPlaces.some(key => key === tab);
  // A kind filter or an opened item writes manage=0 and a management screen manage=1. A view link without
  // manage predates the places, so it still opens its management screen.
  const manageOf=(params:URLSearchParams)=>params.get('manage')==='1'||params.get('manage')!=='0'&&!placeView(locationTab());
  const writeManage=(url:URL,tab:AdminTab,management:boolean)=>{if(management)url.searchParams.set('manage','1');else if(placeView(tab))url.searchParams.delete('manage');else url.searchParams.set('manage','0');};
  const [manage,setManage]=useState(()=>manageOf(new URLSearchParams(window.location.search)));
  const place=placeOf(tab),detail=objectId!==null||manage,screen=detail||place==='system'?(tab==='system'?'credentials':tab):null;
  const [applicationState,setApplicationState]=useState<ApplicationState>('pending');
  const [reportsAvailable,setReportsAvailable]=useState(false);
  const [reportsSelection,setReportsSelection]=useState(0);
  const achievementPanel=useRef<HTMLDivElement>(null);
  const [navOpen,setNavOpen]=useState(false),[mobileNav,setMobileNav]=useState(()=>window.matchMedia('(max-width: 960px)').matches);
  const [credentialAlert,setCredentialAlert]=useState(''),[credentialKey,setCredentialKey]=useState('');
  const navDialog=useRef<HTMLDialogElement>(null),navTrigger=useRef<HTMLButtonElement>(null),content=useRef<HTMLDivElement>(null),focusContent=useRef(false);
  const view=useRef({tab,objectId,includeTest:false,applicationState:'pending' as ApplicationState});
  const [members,setMembers]=useState<Member[]>([]),[query,setQuery]=useState(''),[includeTest,setIncludeTest]=useState(false),[nextOffset,setNextOffset]=useState<number|null>(null),[applications,setApplications]=useState<GuildApplication[]>([]),[applicationOffset,setApplicationOffset]=useState<number|null>(null),[guilds,setGuilds]=useState<Guild[]>([]),[admins,setAdmins]=useState<AdminNomination[]>([]),[audit,setAudit]=useState<Audit[]>([]);
  const [clientErrors,setClientErrors]=useState<ClientError[]>([]),[errorLimit,setErrorLimit]=useState(20);
  const [heldShares,setHeldShares]=useState<HeldShare[]>([]);
  const heldHeading=useRef<HTMLHeadingElement>(null),heldFocus=useRef<{nextId:string|null}|null>(null);
  const [pendingEvents,setPendingEvents]=useState<PendingEvent[]>([]);
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[accessExpired,setAccessExpired]=useState(false);
  const [accessRefresh,setAccessRefresh]=useState(0),[githubAvailable,setGithubAvailable]=useState(false);
  useEffect(()=>{let live=true;setCanReviewAchievements(false);if(memberClient&&bootstrap)void memberClient.get<{can_moderate:boolean}>('/me/social-achievements',{suppressConsole:true}).then(value=>{if(live)setCanReviewAchievements(value.can_moderate===true);}).catch(()=>{});return()=>{live=false;};},[memberClient,bootstrap?.admin.admin_id,bootstrap?.admin.community_id,bootstrap?.admin.role]);
  useEffect(()=>{const unload=(event:BeforeUnloadEvent)=>{if(moderationPending.current){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',unload);return()=>window.removeEventListener('beforeunload',unload);},[]);
  useEffect(()=>{let active=true;setGithubAvailable(false);if(!bootstrap||bootstrap.github_setup_enabled===false)return;void client.request<SetupStatus>('/github-app').then(status=>{if(active)setGithubAvailable(status.configured===true||status.setup_available!==false);}).catch(error=>{if(active&&!(error instanceof AdminRequestError&&error.status===404))setGithubAvailable(true);});return()=>{active=false;};},[client,bootstrap?.admin.admin_id,bootstrap?.admin.community_id,bootstrap?.github_setup_enabled]);
  const lock=useRef(false),keys=useRef(new Map<string,string>()),loadSequence=useRef(0),appliedQuery=useRef(''),startSequence=useRef(0),bootstrapOwner=useRef(''),reviewDrafts=useRef(new Map<string,GuildReviewDraft>());
  const start=useCallback(async()=>{const sequence=++startSequence.current;setBooting(true);setBootError('');try{const value=await client.request<Bootstrap>('/bootstrap');if(sequence!==startSequence.current)return;const owner=`${value.admin.admin_id}:${value.admin.community_id}:${value.admin.role}`;if(bootstrapOwner.current&&bootstrapOwner.current!==owner){++loadSequence.current;keys.current.clear();reviewDrafts.current.clear();setObjectId(null);view.current.objectId=null;setManage(manageOf(new URLSearchParams(window.location.search)));setMembers([]);setApplications([]);setApplicationOffset(null);setNextOffset(null);setGuilds([]);setAdmins([]);setAudit([]);setClientErrors([]);setErrorLimit(20);setPendingEvents([]);setHeldShares([]);heldFocus.current=null;setNotice('');setError('');setQuery('');appliedQuery.current='';setIncludeTest(false);setApplicationState('pending');view.current.includeTest=false;view.current.applicationState='pending';setCredentialAlert('');}bootstrapOwner.current=owner;client.csrf=value.csrf_token;
    // Start before publishing the shell: lazy navigation must not own the callback.
    if(githubParameters&&!githubCompletion.current){
      window.history.replaceState(null,'','/admin');
      const code=githubParameters.get('code'),state=githubParameters.get('state');
      const promise=code&&state?client.request<SetupStatus>('/github-app/complete',{code,state}):Promise.reject(Error('GitHub App 建立未完成，請重新開始。'));
      // Keep the rejection available to the view even if its chunk fails or mounts later.
      void promise.catch(()=>{});githubCompletion.current={owner,promise};
    }
    setBootstrap(value);}catch(cause){if(sequence!==startSequence.current)return;setBootstrap(null);setBootError(cause instanceof Error?cause.message:'無法確認管理員身分。');}finally{if(sequence===startSequence.current)setBooting(false);}},[client,githubParameters]);
  const load=useCallback(async(offset=0)=>{const {tab,objectId,includeTest,applicationState}=view.current;const sequence=++loadSequence.current;setLoading(true);setError('');try{
    if(tab==='members'){const value=objectId?await objectPage<Member>(client,`/members?limit=100&include_test=true`,objectId,'user_id'):await client.request<{items:Member[];next_offset:number|null}>(`/members?limit=25&offset=${offset}&q=${encodeURIComponent(appliedQuery.current)}&include_test=${includeTest}`);if(sequence===loadSequence.current){setMembers(current=>offset?[...current,...value.items]:value.items);setNextOffset(value.next_offset);}}
    if(tab==='guild-applications'){const [value,guildList]=await Promise.all([objectId?objectPage<GuildApplication>(client,'/guild-applications?state=all&limit=100',objectId,'application_id'):client.request<{items:GuildApplication[];next_offset:number|null}>(`/guild-applications?state=${applicationState}&limit=25&offset=${offset}`),offset===0&&(applicationState==='pending'||applicationState==='all')?client.request<{items:Guild[]}>('/guilds'):Promise.resolve(null)]);if(sequence===loadSequence.current){setApplications(current=>offset?[...current,...value.items]:value.items);setApplicationOffset(value.next_offset);if(guildList)setGuilds(guildList.items);}}
    if(tab==='guilds'){const value=await client.request<{items:Guild[]}>('/guilds');if(sequence===loadSequence.current)setGuilds(value.items);}
    if(tab==='admins'){const value=await client.request<{items:AdminNomination[]}>('/admins');if(sequence===loadSequence.current)setAdmins(value.items);}
    if(tab==='audit'){const value=await client.request<{items:Audit[]}>('/audit');if(sequence===loadSequence.current)setAudit(value.items);}
    if(tab==='errors'){const value=await client.request<{items:ClientError[]}>('/client-errors');if(sequence===loadSequence.current){setClientErrors(value.items);setErrorLimit(20);}}
    if(tab==='held-shares'){const value=await objectPage<HeldShare>(client,'/shares/held?limit=100',objectId,'share_id');if(sequence===loadSequence.current)setHeldShares(value.items);}
    if(tab==='events'){const value=await objectPage<PendingEvent>(client,'/events?limit=100',objectId,'event_id');if(sequence===loadSequence.current)setPendingEvents(value.items);}
  }catch(cause){if(sequence===loadSequence.current)setError(cause instanceof Error?cause.message:'無法載入管理資料。');}finally{if(sequence===loadSequence.current)setLoading(false);}},[client]);
  useEffect(()=>{client.onAccessExpired=()=>setAccessExpired(true);client.onAccessRecovered=()=>setAccessExpired(false);return()=>{client.onAccessExpired=null;client.onAccessRecovered=null;};},[client]);
  useEffect(()=>{void start();},[start]);
  const identity = loadIdentity(tab, objectId, manage, includeTest, applicationState);
  useLayoutEffect(() => {
    if (bootstrap) void load();
    return () => { loadSequence.current++; };
  }, [bootstrap?.admin.admin_id, bootstrap?.admin.community_id, bootstrap?.admin.role, identity, load]);
  useEffect(()=>{
    const media=window.matchMedia('(max-width: 960px)'),changed=()=>{setMobileNav(media.matches);setNavOpen(false);};
    media.addEventListener('change',changed);return()=>media.removeEventListener('change',changed);
  },[]);
  useEffect(()=>{
    if(!navOpen||!mobileNav){navDialog.current?.close();return;}
    const previous=document.body.style.overflow;document.body.style.overflow='hidden';
    if(navDialog.current&&!navDialog.current.open)navDialog.current.showModal();
    navDialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return()=>{document.body.style.overflow=previous;};
  },[navOpen,mobileNav]);
  function focusWorkspace() {
    content.current?.focus({preventScroll:true});
    content.current?.scrollIntoView({block:'start'});
  }
  useEffect(() => {
    if (!focusContent.current) return;
    focusContent.current = false;
    focusWorkspace();
  }, [tab,objectId,manage]);
  useEffect(()=>{const changed=()=>selectTab(locationTab(),false,new URLSearchParams(window.location.search).get('object'),manageOf(new URLSearchParams(window.location.search)));window.addEventListener('popstate',changed);return()=>window.removeEventListener('popstate',changed);},[mobileNav,objectId,manage]);
  function closeNavigation(){setNavOpen(false);navDialog.current?.close();navTrigger.current?.focus();}
  function trapNavDialogFocus(event:KeyboardEvent<HTMLDialogElement>){
    if(event.key!=='Tab'||!navDialog.current)return;
    const focusable=[...navDialog.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(el=>!el.closest('[hidden]')&&el.getClientRects().length>0);
    if(!focusable.length){event.preventDefault();return;}
    const first=focusable[0],last=focusable[focusable.length-1],active=document.activeElement;
    if(event.shiftKey&&(active===first||!navDialog.current.contains(active))){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&(active===last||!navDialog.current.contains(active))){event.preventDefault();first.focus();}
  }
  function openCredentials(){selectTab('credentials',true,credentialKey||null);}
  function selectTab(next:AdminTab,push=true,id:string|null=null,management=false){
    const changed=next!==view.current.tab||id!==objectId||management!==manage;
    if(changed&&(moderationPending.current||[...certificationGuards.current].some(guard=>!guard()))){setError('請先確認尚未完成的審核結果，再切換工作區。');if(!push){const url=new URL(window.location.href);url.searchParams.set('view',view.current.tab);if(objectId)url.searchParams.set('object',objectId);else url.searchParams.delete('object');writeManage(url,view.current.tab,manage);window.history.replaceState(null,'',url);}return;}
    if(changed){setObjectId(id);view.current.objectId=id;setManage(management);view.current.tab=next;setTab(next);setError('');setNotice('');focusContent.current=true;}
    if(push&&changed){const url=new URL(window.location.href);url.pathname='/admin';url.searchParams.set('view',next);if(id)url.searchParams.set('object',id);else url.searchParams.delete('object');writeManage(url,next,management);window.history.pushState(null,'',url);}
    if (next === 'member-reports') setReportsSelection(n => n + 1);
    if (next === 'social-achievements') {
      const panel = achievementPanel.current?.querySelector('details');
      if (panel) panel.open = true;
    }
    if (mobileNav) closeNavigation();
    // Reselecting the current workspace has no route change to trigger the focus effect.
    if (push && !changed) focusWorkspace();
  }
  function filterApplications(next:ApplicationState){if(view.current.applicationState===next)return;view.current.applicationState=next;setApplicationState(next);setApplications([]);setApplicationOffset(null);setError('');setNotice('');}
  const pendingAccess=admins.filter(admin=>admin.access_state==='pending'||admin.access_state==='pending_removal').map(admin=>`${admin.admin_id}:${admin.aggregate_version}`).sort().join(',');
  useEffect(()=>{
    if(!bootstrap||tab!=='admins'||!pendingAccess)return;
    let stopped=false,attempts=0,timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      if(stopped||attempts++>=12)return;
      if(document.visibilityState==='visible'&&!lock.current){
        const sequence=loadSequence.current;
        try{const value=await client.request<{items:AdminNomination[]}>('/admins');if(!stopped&&sequence===loadSequence.current)setAdmins(value.items);}
        catch(cause){if(!stopped){stopped=true;setError(cause instanceof Error?cause.message:'登入狀態暫時無法更新，請手動重新整理。');}}
      }
      if(!stopped&&attempts<12)timer=setTimeout(()=>void poll(),5000);
    };
    timer=setTimeout(()=>void poll(),5000);
    return()=>{stopped=true;clearTimeout(timer);};
  },[client,bootstrap?.admin.admin_id,tab,pendingAccess,accessRefresh]);
  async function mutate(path:string,body:unknown,version?:number|null){if(lock.current)return false;lock.current=true;const owner=bootstrapOwner.current;setBusy(true);setError('');setNotice('');const request=JSON.stringify([path,body,version]),key=keys.current.get(request)??crypto.randomUUID();keys.current.set(request,key);try{await client.request(path,body,{key,version});if(owner!==bootstrapOwner.current)return false;keys.current.delete(request);if(path.startsWith('/events/'))window.dispatchEvent(new Event('freedom-world-facts-updated'));await load();if(owner!==bootstrapOwner.current)return false;await start();if(owner!==bootstrapOwner.current)return false;if(objectId&&tab in pendingLabels&&view.current.tab===tab&&view.current.objectId===objectId)selectTab(tab);setNotice('管理操作已保存，並留下操作紀錄。');return true;}catch(cause){if(owner!==bootstrapOwner.current)return false;if(cause instanceof AdminRequestError&&cause.status>0&&cause.status<500)keys.current.delete(request);setError(cause instanceof Error?cause.message:'操作未完成，請重新確認結果。');return false;}finally{lock.current=false;setBusy(false);}}
  async function decideHeldShare(item:HeldShare,decision:'restore'|'confirm',reason:string){
    const nextId=heldShares[heldShares.findIndex(row=>row.share_id===item.share_id)+1]?.share_id??null;
    const owner=bootstrapOwner.current;
    if(!await mutate(`/shares/${item.share_id}/${decision}`,{reason})||owner!==bootstrapOwner.current)return false;
    setHeldShares(rows=>rows.filter(row=>row.share_id!==item.share_id));
    if(view.current.tab==='held-shares')heldFocus.current={nextId};
    return true;
  }
  useEffect(()=>{
    if(!heldFocus.current||busy||loading||booting||accessExpired||tab!=='held-shares')return;
    const next=heldFocus.current.nextId;heldFocus.current=null;
    (next?document.getElementById(`held-share-${next}`):null)?.focus();
    if(!next||!document.getElementById(`held-share-${next}`))heldHeading.current?.focus();
  },[heldShares,busy,loading,booting,accessExpired,tab]);
  async function memberSearch(event:FormEvent){event.preventDefault();appliedQuery.current=query.trim();await load();}

  const refreshSummary=()=>void start();
  const flags = {
    certifications: bootstrap?.community_certification_enabled === true,
    stores: bootstrap?.store_admissions_enabled !== false,
    tools: bootstrap?.tool_reports_enabled !== false,
  };
  const showInbox = !detail && place === 'inbox' && !accessExpired;
  const queues = useAdminQueues(client, bootstrap && !accessExpired ? bootstrapOwner.current : '', showInbox, flags);
  const destinations = adminDestinations({
    ...flags, github: githubAvailable,
    reports: !!memberClient && reportsAvailable,
    achievements: !!memberClient && canReviewAchievements,
    availableQueues: queues.available,
  });
  const navigation = <nav className="admin-tabs" aria-label="平台管理選單">
    {mobileNav && <button type="button" className="btn btn-ghost admin-nav-close" aria-label="關閉管理選單" onClick={closeNavigation}>×</button>}
    {adminPlaces.map(key => <button type="button" key={key}
      className={place === key ? 'admin-nav-link is-current' : 'admin-nav-link'}
      aria-current={place === key ? 'page' : undefined}
      onClick={() => selectTab(key)}>{adminLabels[key]}</button>)}
    <select className="admin-jump" aria-label="直接開啟管理功能" value="" disabled={accessExpired}
      onChange={event => {
        const next = destinations.find(key => key === event.target.value);
        if (next) selectTab(next, true, null, placeOf(next) !== 'system');
      }}>
      <option value="" disabled>直接開啟管理功能</option>
      {adminPlaces.map(group => <optgroup key={group} label={adminLabels[group]}>
        {destinations.filter(key => placeOf(key) === group).map(key =>
          <option key={key} value={key}>{adminLabels[key]}</option>)}
      </optgroup>)}
    </select>
    {mobileNav && <>
      <PageTools pageId="admin" client={memberClient} compact/>
      <a className="admin-nav-link" href="/">返回自由工坊</a>
    </>}
  </nav>;
  return <main className="admin-layout admin-workspace"><header className="admin-header"><div className="brand"><img src="/brand/freedom-workshop.webp" alt="自由工坊" width="52" height="40"/><div><p className="eyebrow">FREEDOM WORKSHOP</p><h1>平台管理</h1></div></div><div className="admin-page-actions">{(!mobileNav||!bootstrap)&&<PageTools pageId="admin" client={memberClient} compact/>}<a hidden={mobileNav&&!!bootstrap} className="btn btn-ghost" href="/">返回自由工坊</a></div></header>
    {booting&&!bootstrap&&<p role="status">正在確認管理員身分…</p>}
    {!booting&&!bootstrap&&<section className="card stack"><h2>需要管理員驗證</h2><p>這是獨立的管理入口，僅限已核准的管理員。請使用管理員的 Access 身分登入。</p>{bootError&&<p className="banner banner-error" role="alert">{bootError}</p>}{accessExpired?<button type="button" className="btn btn-primary" onClick={()=>window.location.reload()}>重新載入頁面</button>:<button className="btn btn-primary" onClick={()=>void start()}>重新確認管理身分</button>}</section>}
    {bootstrap&&<>
      {credentialAlert&&<a className="admin-credential-banner" href={`/admin?view=credentials${credentialKey?`&object=${encodeURIComponent(credentialKey)}`:''}`} onClick={event=>{event.preventDefault();openCredentials();}}>{credentialAlert}</a>}
      <div className="admin-workbench">
        {mobileNav?<><button ref={navTrigger} type="button" className="admin-mobile-navigation btn btn-ghost" aria-label="開啟管理選單" aria-haspopup="dialog" aria-expanded={navOpen} onClick={()=>setNavOpen(true)}><span aria-hidden="true">☰</span> {adminLabels[place]}<span className="admin-mobile-navigation-hint">切換功能</span></button><dialog ref={navDialog} className="admin-navigation-dialog" aria-label="切換管理功能" aria-modal="true" onKeyDown={trapNavDialogFocus} onClick={event=>{if(event.target===navDialog.current)closeNavigation();}} onCancel={event=>{event.preventDefault();closeNavigation();}}>{navigation}</dialog></>:<aside className="admin-sidebar">{navigation}</aside>}
        <div className="admin-content" key={bootstrapOwner.current} ref={content} tabIndex={-1} role="region" aria-busy={loading} aria-label={`${adminLabels[screen??tab]}工作區`}>
      {accessExpired?<div className="banner banner-error" role="alert"><p>{ADMIN_ACCESS_EXPIRED_MESSAGE}</p><div className="actions"><button type="button" className="btn btn-primary" onClick={()=>window.location.reload()}>重新載入頁面</button></div></div>:error&&tab!=='guilds'&&<div className="banner banner-error" role="alert">{error}<div className="actions"><button className="btn btn-ghost" onClick={()=>void load()} disabled={busy}>重新載入資料</button>{!client.csrf&&<button className="btn btn-ghost" onClick={()=>void start()}>重新確認管理身分</button>}</div></div>}{notice&&<p className="banner status-note" role="status">{notice}</p>}{loading&&<p role="status">正在載入管理資料…</p>}
      {detail&&<button className="btn btn-ghost btn-small" onClick={()=>selectTab(place)}>返回{adminLabels[place]}</button>}
      {place==='inbox'&&!accessExpired&&(bootstrap.pending_guild_appointments?.length??0)>0&&<section className="card stack admin-pending-appointments"><h2>我的公會長任命</h2><p>完成同信箱的會員定位後，確認連結公會長職務。</p><ul>{bootstrap.pending_guild_appointments?.map(appointment=><li key={appointment.guild_key}>{appointment.name} · {appointment.state==='bound'?'已連結會員並確認任命':'等待本人確認連結'}</li>)}</ul>{bootstrap.pending_guild_appointments?.some(appointment=>appointment.state==='pending')&&<div className="actions"><a className="btn btn-ghost" href="/" target="_blank" rel="noopener noreferrer">開啟會員登入與定位 ↗</a><button className="btn btn-primary" disabled={busy} onClick={()=>void mutate('/link-member',{})}>連結我的會員帳號並確認會長任命</button></div>}</section>}
      {showInbox&&<AdminInbox queues={queues} attention={!!credentialAlert} key={bootstrapOwner.current} filter={tab} onOpen={(kind,id)=>selectTab(kind,true,id)} onFilter={kind=>selectTab(kind)} onHistory={kind=>selectTab(kind,true,null,true)}/>}
      {memberClient&&<div hidden={accessExpired||place!=='inbox'||(detail&&tab!=='member-reports')}><MemberReportingProvider client={memberClient} enabled={true}><AdminReports client={memberClient} onAvailable={setReportsAvailable} selection={reportsSelection} initialOpen={tab==='member-reports'}/></MemberReportingProvider></div>}
      {memberClient&&canReviewAchievements&&<div ref={achievementPanel} className="card stack" hidden={accessExpired||place!=='inbox'||(detail&&tab!=='social-achievements')}><SocialAchievementReview client={memberClient} onPendingChange={moderationChanged} initialOpen={tab==='social-achievements'}/></div>}
      {!memberClient&&place==='inbox'&&!accessExpired&&<p className="field-hint">檢舉及稱號審核需要同時登入有權限的會員帳號，請從「返回自由工坊」登入。</p>}
      {!detail&&place==='people'&&!accessExpired&&<AdminPeople client={client} onOpen={(kind,id)=>selectTab(kind,true,id)} onManage={kind=>selectTab(kind,true,null,true)}/>}
      {place==='system'&&<label className="field">系統項目<select aria-label="系統項目" value={tab==='system'?'credentials':tab} onChange={e=>selectTab(e.target.value as AdminTab)}>{([['credentials',systemLabels.credentials],...(githubAvailable?[['github',systemLabels.github] as const]:[]),['errors',systemLabels.errors],['audit',systemLabels.audit]] as const).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
      {screen==='members'&&<section className="stack admin-members-section"><h2>會員管理</h2><form hidden={!!objectId} className="admin-search" onSubmit={memberSearch}><label className="field">搜尋會員<input value={query} onChange={event=>setQuery(event.target.value)} placeholder="暱稱或電子信箱" maxLength={100}/></label><button className="btn btn-ghost" disabled={loading}>搜尋</button><label className="admin-test-toggle"><input type="checkbox" checked={includeTest} onChange={event=>{view.current.includeTest=event.target.checked;setIncludeTest(event.target.checked);}}/>顯示測試資料</label></form><div className="admin-member-list-head" aria-hidden="true"><span>會員</span><span>定位</span><span>帳號</span><span>操作</span></div><ul className="admin-member-list" aria-label="會員管理清單">{members.filter(member=>!objectId||member.user_id===objectId).map(member=><AdminMemberRow key={member.user_id} member={member} currentAdminId={bootstrap.admin.admin_id} busy={busy} onAdmins={()=>selectTab('admins',true,member.platform_admin?.admin_id??null,true)} onMutate={mutate}/>)}</ul>{!loading&&!members.length&&!error&&<p className="muted">沒有符合條件的會員。</p>}{nextOffset!==null&&<button className="btn btn-ghost admin-members-more" onClick={()=>void load(nextOffset)} disabled={loading}>查看更多會員</button>}</section>}
      {screen==='guild-applications'&&!accessExpired&&<section className="stack admin-applications-section" key={bootstrap.admin.admin_id}>
        <div className="admin-section-heading"><h2>公會申請</h2><button type="button" className="btn btn-ghost" disabled={loading||busy} onClick={()=>void load()}>更新申請</button></div>
        <div hidden={!!objectId} className="admin-filter-bar" role="group" aria-label="公會申請篩選">{([['pending','待審核'],['approved','已核准'],['declined','未核准'],['all','全部']] as const).map(([state,label])=><button type="button" key={state} aria-pressed={applicationState===state} onClick={()=>filterApplications(state)}>{label}</button>)}</div>
        <div className="admin-applications-list">{applications.filter(application=>!objectId||application.application_id===objectId).map(application=>{const draftKey=`${application.application_id}:${application.aggregate_version}`;return <GuildReview key={draftKey} application={application} books={bootstrap.available_skill_books} guilds={guilds} expanded={!!objectId} busy={busy||loading} draft={reviewDrafts.current.get(draftKey)} onDraft={next=>{if(next)reviewDrafts.current.set(draftKey,next);else reviewDrafts.current.delete(draftKey);}} onReview={body=>mutate(`/guild-applications/${application.application_id}/review`,body,application.aggregate_version)}/>;})}</div>
        {applicationOffset!==null&&<button className="btn btn-ghost admin-members-more" disabled={loading} onClick={()=>void load(applicationOffset)}>查看更多公會申請</button>}
        {!loading&&!applications.length&&!error&&<div className="admin-empty-state"><strong>{applicationState==='pending'?'待審申請已處理完畢':'這個分類還沒有申請'}</strong><p className="muted">{applicationState==='pending'?'可切換到已核准或未核准，查看先前的審核結果。':'切換上方分類，查看其他申請。'}</p></div>}
        <details><summary>說明</summary><p className="muted">先處理待審申請，已完成的結果保留在歷史分類。</p></details>
      </section>}
      {screen==='guilds'&&<PageLoadBoundary label={adminLabels[tab]}><AdminGuildManagement client={client} guilds={objectId?guilds.filter(g=>g.guild_key===objectId):guilds} detail={!!objectId} busy={busy} loading={loading} error={accessExpired?'':error} onReload={()=>load()} onProfile={(guild,body)=>mutate(`/guilds/${encodeURIComponent(guild.guild_key)}/profile`,body,guild.catalog_version)} onExpert={(guild,userId,active,reason,version)=>mutate(`/guilds/${encodeURIComponent(guild.guild_key)}/experts`,{user_id:userId,active,reason},version)} onSave={(guild,userId,reason)=>mutate(`/guilds/${encodeURIComponent(guild.guild_key)}/master`,{user_id:userId,reason},guild.officer_version)}/></PageLoadBoundary>}
      {screen==='held-shares'&&!accessExpired&&<section className="stack" aria-labelledby="held-shares-heading">
        <h2 id="held-shares-heading" ref={heldHeading} tabIndex={-1}>檢舉處理</h2>
        {heldShares.filter(item=>!objectId||item.share_id===objectId).map(item=><article key={item.share_id} className="card stack" aria-labelledby={`held-share-${item.share_id}`}>
          <h3 id={`held-share-${item.share_id}`} tabIndex={-1}>{item.public_url?<a className="admin-held-link" href={item.public_url} target="_blank" rel="noopener noreferrer">{item.title}</a>:item.title}</h3>
          <p className="muted">{shareKindLabel[item.kind]} · {item.open_reports} 則檢舉</p>
          <ul>{item.reasons.map((reason,index)=><li key={index}>{reason}</li>)}</ul>
          <HeldShareReviewForm busy={busy||loading||booting} onReview={(decision,reason)=>decideHeldShare(item,decision,reason)}/>
        </article>)}
        {!loading&&!heldShares.length&&!error&&<p className="muted">目前沒有被檢舉暫停的內容。</p>}
      </section>}
      {screen==='events'&&<section className="stack"><div className="card-head"><h2>公開活動審核</h2><button className="btn btn-ghost" type="button" disabled={busy||loading} onClick={()=>void load()}>更新</button></div><div className="card-grid">{pendingEvents.filter(item=>!objectId||item.event_id===objectId).map(item=><article key={item.event_id} className="card stack"><div className="card-head"><h3>{item.title}</h3><span className="badge">待審核</span></div><p className="multiline-text">{item.description}</p><p className="muted">發佈者：{item.organizer_name} · 主辦：{item.guild_name??'未指定公會'} · 開始：{formatEventTime(item.starts_at)}</p><p className="muted">地點或連結：{item.location}</p><EventReviewForm busy={busy} onReview={(decision,reason)=>mutate(`/events/${item.event_id}/review`,{decision,reason},item.aggregate_version)}/></article>)}</div>{!loading&&!pendingEvents.length&&!error&&<p className="muted">目前沒有待審核活動。</p>}<details><summary>說明</summary><p className="muted">所有會員都能提交。平台管理員可審核全部活動；指定公會的現任會長也可審核該公會活動。審核後會發系統公告與通知。</p></details></section>}
      {screen==='admins'&&<section className="stack" id="admin-list"><div className="card-head"><h2>管理員名單</h2><button type="button" className="btn btn-ghost" disabled={busy||loading} onClick={()=>{setAccessRefresh(value=>value+1);void load();}}>更新登入狀態</button></div><p className="muted">管理員擁有平台全部管理權限。調整管理權限不會變更會員帳號狀態。</p><div className="card-grid">{admins.filter(admin=>!objectId||admin.admin_id===objectId).map((admin,index)=><article className="card stack admin-permission-card" key={admin.admin_id??index}><div className="card-head"><h3>{admin.display_name??'待確認人選'}</h3><span className="badge">{admin.active?'管理權限已啟用':'管理權限已停用'}</span></div><p>{admin.email??'登入身分待確認'}</p><p className="muted">超級管理員 · 平台全部管理權限</p><p className={`admin-access-state admin-access-${admin.access_state??'unknown'}`}>{accessLabel(admin.access_state)}</p>{admin.access_state==='pending_removal'&&<p className="field-hint">管理操作已停用，正在更新登入名單。</p>}<p className="field-hint">{admin.identity_binding==='verified_email_match'?'有已驗證的同信箱會員帳號':admin.identity_binding==='unverified_email_match'?'同信箱會員尚未驗證，不視為身分綁定':'尚未建立同信箱會員帳號'}。</p>{admin.admin_id===bootstrap.admin.admin_id?<p className="field-hint">目前登入的管理員</p>:admin.admin_id&&admin.aggregate_version&&<AdminPermissionControl key={`${admin.admin_id}-${admin.aggregate_version}`} action={admin.active?'deactivate':'activate'} person={{display_name:admin.display_name??'管理員',email:admin.email??''}} busy={busy} onSubmit={reason=>mutate(`/admins/${admin.admin_id}/status`,{active:!admin.active,reason,confirmed:true},admin.aggregate_version)}/>}</article>)}</div></section>}
      {screen==='community-certifications'&&bootstrap.community_certification_enabled===true&&<PageLoadBoundary label={adminLabels[tab]}><AdminCommunityCertification selectedId={objectId} client={client} registerLeave={registerCertificationLeave}/></PageLoadBoundary>}
      {screen==='tool-reports'&&bootstrap.tool_reports_enabled!==false&&!accessExpired&&<AdminTools client={client} selectedId={objectId} reported/>}
      {screen==='organizer-claims'&&!accessExpired&&<AdminOrganizerClaims client={client} selectedId={objectId} busy={busy} onMutate={mutate}/>}
      {screen==='author-claims'&&<PageLoadBoundary label={adminLabels[tab]}><AdminAuthorClaims selectedId={objectId} client={client} busy={busy} onMutate={mutate}/></PageLoadBoundary>}
      {screen==='store-admissions'&&bootstrap.store_admissions_enabled!==false&&<PageLoadBoundary label={adminLabels[tab]}><AdminStoreAdmissions selectedId={objectId} client={client} busy={busy} onMutate={mutate}/></PageLoadBoundary>}
      {screen==='review-center'&&<PageLoadBoundary label={adminLabels[tab]}><AdminReviewCenter selectedId={objectId} client={client} busy={busy} onMutate={mutate}/></PageLoadBoundary>}
      {screen==='github'&&(githubAvailable||!!githubParameters)&&<PageLoadBoundary label={adminLabels[tab]}><AdminGitHubSetup client={client} completion={githubCompletion.current?.owner===bootstrapOwner.current?githubCompletion.current.promise:null}/></PageLoadBoundary>}
      {screen==='guild-workspace'&&<PageLoadBoundary label={adminLabels[tab]}><AdminGuildWorkspace selectedBook={objectId} client={client}/></PageLoadBoundary>}
      {screen==='audit'&&<section className="stack"><h2>操作紀錄</h2><p className="muted">最近的管理操作與填寫理由，方便回查。</p>{audit.map((entry,index)=><article className="card stack" key={entry.audit_id??index}><div className="card-head"><strong>{{member_status:'調整會員狀態',guild_application_review:'審核公會申請',guild_profile_update:'更新公會名稱與別名',appoint_guild_master:'任命公會長',appoint_guild_expert:'任命公會專家',remove_guild_expert:'移除公會專家',appoint_platform_admin:'任命平台管理員',platform_admin_status:'調整管理權限',link_verified_member:'確認會員身分',accept_nominated_guild_master:'確認公會長任命',credential_renewal_request:'送出憑證續期',maintainer_pull_resync:'重新同步拉取請求',maintainer_repository_settings:'調整儲存庫維護設定',maintainer_repository_ownership:'變更 PR 審核歸屬',maintainer_claim_self:'認領審核',maintainer_claim_assign:'指派審核',maintainer_claim_release:'釋放審核認領',maintainer_pull_pause:'暫停拉取請求',maintainer_pull_resume:'恢復拉取請求',maintainer_handoff_create:'產生 AI 交接任務'}[entry.action]??entry.action}</strong>{(entry.created_at??entry.at)?<time dateTime={entry.created_at??entry.at}>{new Date(entry.created_at??entry.at??'').toLocaleString('zh-TW')}</time>:<span className="field-hint">時間未記錄</span>}</div><p>操作人：{entry.admin_name??entry.actor_display_name??entry.actor_name??entry.actor_email??'管理員'}</p><p className="multiline-text">{entry.reason}</p>{(entry.target_ref??entry.target_id)&&<p className="field-hint">對象：{entry.target_type??''} {entry.target_ref??entry.target_id}</p>}</article>)}{!loading&&!audit.length&&!error&&<p className="muted">目前沒有管理操作紀錄。</p>}</section>}
      {screen==='errors'&&(()=>{const groups=groupClientErrors(clientErrors);return<section className="stack"><div className="card-head"><h2>系統錯誤日誌</h2><button type="button" className="btn btn-ghost" onClick={()=>void load()} disabled={loading}>重新整理</button></div>{groups.slice(0,errorLimit).map(group=><article className="card stack admin-error-group" key={group.key}><div className="card-head"><strong>{clientErrorLabel(group.error_code)}（{group.count} 次）</strong><time dateTime={group.latest_created_at}>{new Date(group.latest_created_at).toLocaleString('zh-TW')}</time></div><p>{clientErrorActionLabel(group.action)} · {group.members.length===1?group.members[0].display_name:`${group.members.length} 位會員`}</p><details><summary>技術詳情</summary><div className="stack"><p className="field-hint">操作：{group.action}</p><p className="field-hint">錯誤代碼：{group.error_code}{group.http_status!==null?`（HTTP ${group.http_status}）`:''}</p><p className="field-hint">受影響會員：{group.members.map(m=>`${m.display_name}（${m.user_id}）`).join('、')}</p></div></details></article>)}{groups.length>errorLimit&&<button type="button" className="btn btn-secondary" onClick={()=>setErrorLimit(n=>n+20)}>更多</button>}{!loading&&!clientErrors.length&&!error&&<p className="muted">目前沒有系統錯誤紀錄。</p>}<p className="field-hint">僅記錄操作與錯誤代碼。</p></section>;})()}
      <div hidden={screen!=='credentials'}><AdminCredentials key={bootstrapOwner.current} client={client} onAttention={setCredentialAlert} onAttentionKey={setCredentialKey} selectedKey={objectId} expanded={screen==='credentials'}/></div>
      <div className="admin-system-details" hidden={place!=='system'}>
        <details className="admin-account card"><summary><strong>{bootstrap.admin.display_name}</strong><span>{bootstrap.admin.role==='super_admin'?'平台管理員':'管理員'}</span></summary><div className="admin-account-details"><p>{bootstrap.admin.email}</p><button className="btn btn-ghost" onClick={refreshSummary} disabled={busy||booting}>重新確認管理身分</button></div></details>
      </div>
        </div>
      </div>
    </>}
  </main>;
}
function AdminMemberRow({member,currentAdminId,busy,onAdmins,onMutate}:{member:Member;currentAdminId:string;busy:boolean;onAdmins:()=>void;onMutate:(path:string,body:unknown,version?:number|null)=>Promise<boolean>}){
  const positioning=!member.onboarding_completed_at?(member.onboarding_required?'尚未完成加入':'既有會員'):member.onboarding_entry_mode==='quick'?'已加入（未做定位）':'已完成定位';
  return <li className="admin-member-row" data-member-id={member.user_id}>
    <div className="admin-member-row-main">
      <div className="admin-member-identity"><h3>{member.display_name}{member.is_test_account&&<span className="badge">測試帳號</span>}</h3><span>{member.email}</span></div>
      <span className="admin-member-positioning">{positioning}</span>
      <span className="badge admin-member-state">{member.active?'啟用中':'已停用'}</span>
      <details className="admin-member-actions"><summary>管理操作</summary><div className="admin-member-actions-body"><p className="field-hint">{member.guilds.length?`已加入 ${member.guilds.length} 個公會`:'尚未加入公會'}</p><section className="admin-member-permissions" aria-label="平台權限">{member.platform_admin?<><span className="badge">{member.platform_admin.active?'平台管理員':'管理權限已停用'}</span><p className="field-hint">{accessLabel(member.platform_admin.access_state)}</p>{member.platform_admin.admin_id!==currentAdminId&&<AdminPermissionControl action={member.platform_admin.active?'deactivate':'activate'} person={member} busy={busy} onSubmit={reason=>onMutate(`/admins/${member.platform_admin!.admin_id}/status`,{active:!member.platform_admin!.active,reason,confirmed:true},member.platform_admin!.aggregate_version)}/>}<a href="#admin-list" onClick={event=>{event.preventDefault();onAdmins();}}>前往管理員名單 ↗</a></>:<><AdminPermissionControl action="appoint" person={{display_name:member.display_name,email:member.email}} busy={busy} disabled={!member.active} onSubmit={reason=>onMutate(`/members/${member.user_id}/admin`,{reason,confirmed:true},member.aggregate_version)}/>{!member.active&&<p className="field-hint">先重新啟用會員，再任命管理員。</p>}</>}</section><section aria-label="會員資格"><AdminReasonForm label={member.active?'停用這位會員':'重新啟用會員'} busy={busy} onSubmit={reason=>onMutate(`/members/${member.user_id}/status`,{active:!member.active,reason},member.aggregate_version)}/></section></div></details>
    </div>
  </li>;
}
function EventReviewForm({busy,onReview}:{busy:boolean;onReview:(decision:'approve'|'reject',reason:string)=>Promise<boolean>}){
  const [reason,setReason]=useState(''),[decision,setDecision]=useState<'approve'|'reject'>('approve');
  return <form className="stack" onSubmit={event=>{event.preventDefault();void onReview(decision,reason.trim());}}><label className="field">決定<select aria-label="決定" value={decision} onChange={e=>setDecision(e.target.value as 'approve'|'reject')}><option value="approve">核准並公告</option><option value="reject">退回並通知</option></select></label><label className="field">審核理由<textarea required minLength={1} maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label><button className="btn btn-primary" disabled={busy||!reason.trim()}>確認</button></form>;
}
function AdminPermissionControl({action,person,busy,disabled=false,onSubmit}:{action:'appoint'|'activate'|'deactivate';person:{display_name:string;email:string};busy:boolean;disabled?:boolean;onSubmit:(reason:string)=>Promise<boolean>}){
  const [open,setOpen]=useState(false),[reason,setReason]=useState('');
  const label=action==='appoint'?'任命管理員':action==='activate'?'重新啟用管理權限':'停用管理權限';
  const confirm=action==='appoint'?'確認任命':action==='activate'?'確認重新啟用':'確認停用管理權限';
  return open?<form className="admin-permission-review stack" aria-label={label} onSubmit={async event=>{event.preventDefault();if(await onSubmit(reason.trim())){setOpen(false);setReason('');}}}>
    <div><h4>{label}</h4><p><strong>{person.display_name}</strong></p><p>{person.email}</p></div>
    <p>{action==='deactivate'?'停用後將無法再操作平台管理。':'任命為超級管理員，擁有平台全部管理權限，可管理會員、公會及其他管理員。'}</p>
    {action!=='appoint'&&<p className="field-hint">這項操作不變更會員帳號狀態。</p>}
    <label className="field">{action==='appoint'?'任命理由':'管理權限調整理由'}<textarea required minLength={3} maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
    <div className="actions"><button className="btn btn-primary" disabled={busy||reason.trim().length<3}>{confirm}</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setOpen(false)}>取消</button></div>
  </form>:<button type="button" className="btn btn-ghost" disabled={busy||disabled} onClick={()=>setOpen(true)}>{label}</button>;
}
function AdminReasonForm({label,busy,onSubmit}:{label:string;busy:boolean;onSubmit:(reason:string)=>Promise<boolean>}){
  const [open,setOpen]=useState(false),[reason,setReason]=useState('');
  return open?<form className="stack" onSubmit={async event=>{event.preventDefault();if(await onSubmit(reason)){setOpen(false);setReason('');}}}><label className="field">操作理由<textarea required minLength={3} maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label><div className="actions"><button className="btn btn-primary" disabled={busy}>確認{label}</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setOpen(false)}>取消</button></div></form>:<button className="btn btn-ghost" disabled={busy} onClick={()=>setOpen(true)}>{label}</button>;
}
function GuildReview({application:a,books,guilds,busy,onReview,expanded=false,draft,onDraft}:{expanded?:boolean;application:GuildApplication;books:{id:string;title:string}[];guilds:Guild[];busy:boolean;draft?:GuildReviewDraft;onDraft:(next:GuildReviewDraft|null)=>void;onReview:(body:unknown)=>Promise<boolean>}){
  const [form,setForm]=useState<GuildReviewDraft>(()=>({opened:(draft?.opened??false)||expanded,decision:draft?.decision??'approve',selectedBooks:draft?.selectedBooks??[],alias:draft?.alias??'',title:draft?.title??'',target:draft?.target??'',name:draft?.name??a.name,purpose:draft?.purpose??'',firstStep:draft?.firstStep??'',moduleKey:draft?.moduleKey??moduleOptions[0][0],reviewReason:draft?.reviewReason??''}));
  const update=(patch:Partial<GuildReviewDraft>)=>{setForm(current=>{const next={...current,...patch};onDraft(next);return next;});};
  const merged=a.state==='approved'&&!!a.approved_guild_key&&a.approved_guild_key.toLowerCase()!==('guild_custom_'+a.application_id.replaceAll('-','')).toLowerCase();
  const badge=a.state==='pending'?'待審核':merged?'已併入':a.state==='approved'?'已核准':a.state==='declined'?'未核准':a.state;
  const targets=[...guilds].sort((left,right)=>left.name.localeCompare(right.name,'zh-Hant'));
  function choose(next:'approve'|'merge'|'reject'){update({decision:next,alias:next==='merge'?a.name:'',...(next!=='merge'?{target:''}:{})});}
  return <article className="card stack admin-application-card"><div className="card-head"><h3>{a.name}</h3><span className={merged?'badge guild-merged':'badge'}>{badge}</span></div><p className="admin-application-meta">{a.applicant_name} · {a.profession}</p><details open={form.opened||undefined} className="admin-application-details" onToggle={event=>{const open=event.currentTarget.open;if(open!==form.opened)update({opened:open});}}><summary>{a.state==='pending'?'開始審核':'查看申請與審核紀錄'}</summary>{form.opened&&<div className="stack admin-application-body"><p>申請人：{a.applicant_name}{a.applicant_email?` · ${a.applicant_email}`:''}</p><p>專業領域：{a.profession}</p><p className="multiline-text">{a.reason}</p>{merged&&<p>併入：{a.approved_guild_name??a.approved_guild_key}</p>}{a.state==='pending'?<form className="stack guild-review-form" onSubmit={async event=>{event.preventDefault();const reason=form.reviewReason;if(form.decision==='merge'){if(await onReview({decision:form.decision,reason,merge:{guild_key:form.target,alias:form.alias.trim()}}))onDraft(null);return;}if(await onReview({decision:form.decision,reason,...(form.decision==='approve'?{guild:{name:form.name,purpose:form.purpose,first_step:form.firstStep,module_key:form.moduleKey,skill_book_ids:form.selectedBooks,alias:form.alias.trim(),profession_title:form.title.trim()}}:{})}))onDraft(null);}}><div className="field"><label htmlFor={`review-decision-${a.application_id}`}>審核決定</label><select id={`review-decision-${a.application_id}`} value={form.decision} onChange={event=>choose(event.target.value as 'approve'|'merge'|'reject')}><option value="approve">核准並成立公會</option><option value="merge">併入既有公會</option><option value="reject">這次不核准</option></select></div>{form.decision==='approve'&&<><label className="field">公會名稱<input name="name" required minLength={2} maxLength={100} value={form.name} onChange={event=>update({name:event.target.value})}/></label><label className="field">別名<input value={form.alias} maxLength={100} onChange={event=>update({alias:event.target.value})}/></label><p className="field-hint">有趣的名字放這裡，會並排顯示在公會名稱旁；留空就不顯示。</p><label className="field">職業稱號<input value={form.title} maxLength={40} onChange={event=>update({title:event.target.value})}/></label><p className="field-hint">成員的職業稱號；留空時顯示「專業探索者」。</p><label className="field">公會宗旨<textarea name="purpose" required minLength={5} maxLength={1000} value={form.purpose} onChange={event=>update({purpose:event.target.value})}/></label><label className="field">新成員的第一步<textarea name="first_step" required minLength={5} maxLength={1000} value={form.firstStep} onChange={event=>update({firstStep:event.target.value})}/></label><div className="field"><label htmlFor={`review-module-${a.application_id}`}>主要參與方向</label><select id={`review-module-${a.application_id}`} name="module_key" value={form.moduleKey} onChange={event=>update({moduleKey:event.target.value})}>{moduleOptions.map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></div><fieldset className="fieldset"><legend>公會技能庫的入門技能書（至少 1 本）</legend>{books.map(book=><label className="checkbox-row" key={book.id}><input type="checkbox" checked={form.selectedBooks.includes(book.id)} disabled={!form.selectedBooks.includes(book.id)&&form.selectedBooks.length>=20} onChange={()=>update({selectedBooks:form.selectedBooks.includes(book.id)?form.selectedBooks.filter(id=>id!==book.id):[...form.selectedBooks,book.id]})}/>{book.title}</label>)}</fieldset>{!form.selectedBooks.length&&<p className="field-hint">請先選擇至少一本入門技能書，讓新成員加入後就能開始。</p>}</>}{form.decision==='merge'&&<><div className="field"><label htmlFor={`review-target-${a.application_id}`}>目標公會</label><select id={`review-target-${a.application_id}`} required value={form.target} onChange={event=>update({target:event.target.value})}><option value="">請選擇公會</option>{targets.map(guild=><option value={guild.guild_key} key={guild.guild_key}>{guildLabel(guild.name,guild.alias)}</option>)}</select></div><label className="field">別名<input value={form.alias} maxLength={100} onChange={event=>update({alias:event.target.value})}/></label><p className="field-hint">會成為目標公會的別名，並取代原本的別名；清空則不更動。</p></>}<label className="field">審核說明<textarea name="review_reason" required minLength={3} maxLength={1000} value={form.reviewReason} onChange={event=>update({reviewReason:event.target.value})}/></label><button className="btn btn-primary" disabled={busy||(form.decision==='approve'&&!form.selectedBooks.length)||(form.decision==='merge'&&!form.target)}>確認</button></form>:<p className="muted">審核說明：<span className="multiline-text">{a.review_reason??a.reviewreason??'已處理'}</span></p>}</div>}</details></article>;
}

function HeldShareReviewForm({busy,onReview}:{busy:boolean;onReview:(decision:'restore'|'confirm',reason:string)=>Promise<boolean>}){
 const [reason,setReason]=useState(''),[decision,setDecision]=useState<'restore'|'confirm'>('restore');
 return <form className="stack" onSubmit={event=>{event.preventDefault();void onReview(decision,reason.trim());}}><label className="field">決定<select aria-label="決定" value={decision} onChange={e=>setDecision(e.target.value as 'restore'|'confirm')} disabled={busy}><option value="restore">恢復公開</option><option value="confirm">確認下架</option></select></label><label className="field">處理理由<input value={reason} onChange={e=>setReason(e.target.value)} minLength={3} maxLength={1000} required disabled={busy}/></label><button className="btn btn-primary" disabled={busy||reason.trim().length<3}>確認</button></form>;
}

import { useCallback,useEffect,useLayoutEffect,useRef,useState,type FormEvent } from 'react';
import { ApiError } from '../api';
import { SECTION_LABELS } from '../../../../contracts/guild-launchpad/v1/guild-preferences';
import { useModuleMutation,type ModulePanelProps } from './shared';
import { SkillBookIntro } from './SkillBookIntro';
import { Onboarding, guildMasterLabel, type GuildSummary, type OnboardingView } from './Onboarding';
import type { MemberCardData } from './Membership';
import { loadLabels } from './member-labels';
import './GuildDesign.css';
import {GuildCard,useUniformGuildCards,type GuildCategorySlot} from './GuildCard';
import {GuildLaunchpad} from './GuildLaunchpad';
import type {GuildBlockLoaders} from '../guild-blocks/runtime';
import {guildKeyFromHash, guildActionFromHash} from './guild-launchpad-route';
import {GuildAnswersSection} from './GuildQuestions';
import {GuildTopicFilter} from './GuildFilters';
import {formatIsoLocal} from '../format';
import {GUILD_TOPIC_LABELS,type GuildTopic} from '../../../../packages/shared/guild-topics';

function failure(error:unknown){return error instanceof Error?error.message:'暫時無法取得資料，請重試。';}

export function PositioningPanel({client,session,onNavigate,registerPendingLeave}:ModulePanelProps&{registerPendingLeave?:(guard:(()=>boolean)|null)=>void}) {
  const [summary,setSummary]=useState<{assessment:OnboardingView;member:MemberCardData;labels:Record<string,string>}|null>(null),[retaking,setRetaking]=useState(false);
  const [assessmentDraft,setAssessmentDraft]=useState<OnboardingView|null>(null),[leaveNotice,setLeaveNotice]=useState('');
  const risks=useRef({assessment:{dirty:false,locked:false},questions:{dirty:false,locked:false}});
  const assessmentRisk=useCallback((dirty:boolean,locked:boolean)=>{risks.current.assessment={dirty,locked};},[]);
  const questionRisk=useCallback((dirty:boolean,locked:boolean)=>{risks.current.questions={dirty,locked};},[]);
  const retakeButton=useRef<HTMLButtonElement>(null),focusResult=useRef(false);
  function returnToResult(){focusResult.current=true;setRetaking(false);void loadSummary();}
  useEffect(()=>{registerPendingLeave?.(()=>{
    if(Object.values(risks.current).some(r=>r.locked)){setLeaveNotice('操作結果尚未確認，請先回到原表單重試，再離開。');return false;}
    return !Object.values(risks.current).some(r=>r.dirty)||window.confirm('定位或小問答有尚未儲存的輸入。要捨棄並離開嗎？');
  });return()=>registerPendingLeave?.(null);},[registerPendingLeave]);
  const [summaryLoading,setSummaryLoading]=useState(true),[summaryError,setSummaryError]=useState<string|null>(null),summaryGeneration=useRef(0);
  const loadSummary=useCallback(async()=>{
    const generation=++summaryGeneration.current;
    setSummaryLoading(true);setSummaryError(null);
    try {
      const [assessment,member,labels]=await Promise.all([client.get<OnboardingView>('/me/onboarding'),client.get<MemberCardData>(`/members/${session.user.user_id}`),loadLabels(client)]);
      if(generation===summaryGeneration.current)setSummary({assessment,member,labels});
    } catch(e) {if(generation===summaryGeneration.current)setSummaryError(failure(e));}
    finally {if(generation===summaryGeneration.current)setSummaryLoading(false);}
  },[client,session.user.user_id]);
  useEffect(()=>{void loadSummary();const refresh=()=>{void loadSummary();};window.addEventListener('freedom-profile-updated',refresh);return()=>{summaryGeneration.current++;window.removeEventListener('freedom-profile-updated',refresh);};},[loadSummary]);
  useEffect(()=>{if(!retaking&&!summaryLoading&&retakeButton.current&&focusResult.current){focusResult.current=false;retakeButton.current.focus();}},[retaking,summaryLoading,summary]);
  const assessment=summary?.assessment,member=summary?.member,books=assessment?.skill_books??[];
  const abilityLabels=member?[...(member.capabilities??[]).map(id=>summary?.labels[id]??id),...(member.custom_capabilities??[])]:[];
  const equipmentLabels=member?[...(member.equipment??[]).map(id=>summary?.labels[id]??id),...(member.custom_equipment??[])]:[];
  const featuredLabels=member?(member.featured_capabilities??(member.capabilities??[]).slice(0,3)).slice(0,3).map(id=>id.startsWith('custom:')?id.slice(7):summary?.labels[id]??id):[];
  const firstBook=books.find(book=>member?.primary_guild&&(book.guild_keys??[]).includes(member.primary_guild.guild_key))??books[0];

  return <section className="module-panel positioning-panel" aria-label="定位結果">
    {leaveNotice&&<p role="alert" className="banner banner-info">{leaveNotice}</p>}
    {assessmentDraft&&<div hidden={!retaking}><Onboarding client={client} initial={assessmentDraft} optional onRiskChange={assessmentRisk} onClose={returnToResult} onCompleted={()=>{returnToResult();setAssessmentDraft(null);assessmentRisk(false,false);window.dispatchEvent(new Event('freedom-profile-updated'));}}/></div>}
    <div hidden={retaking}><div className="stack">
    <p className="field-hint">查看已確認的公會方向，補充能力，或繼續上次的定位答案。推薦不是資格認證；加入公會仍由你最後確認。</p>
    {assessmentDraft&&<div className="actions"><button type="button" className="btn btn-ghost" ref={retakeButton} onClick={()=>{if(risks.current.questions.locked){setLeaveNotice('小問答操作尚未確認，請先重試原小問答。');return;}setRetaking(true);setLeaveNotice('');}}>繼續本頁的定位草稿</button></div>}
    {summaryLoading&&<p role="status">正在載入你的定位結果…</p>}
    {summaryError&&<div className="banner banner-error" role="alert"><p>定位結果暫時無法載入：{summaryError}</p><button type="button" className="btn btn-ghost" onClick={()=>void loadSummary()}>重新載入定位結果</button></div>}
    {!summaryLoading&&!summaryError&&assessment&&member&&<section className="card positioning-result" aria-labelledby="positioning-result-title">
      <div className="positioning-result-heading"><h2 id="positioning-result-title" data-guide-anchor="positioning:result">我的定位結果</h2>{assessment.completed&&<span className="badge">{assessment.entry_mode==='quick'?'已選擇公會':'已完成定位'}</span>}</div>
      {member.positioning_title&&<p className="positioning-result-role">{member.positioning_title}</p>}
      {member.category_primaries?<dl className="positioning-result-guilds">{member.category_primaries.map(item=><div key={item.category}><dt>{SECTION_LABELS[item.category]}</dt><dd>{item.guild?.name??'尚未選擇'}</dd></div>)}</dl>:<dl className="positioning-result-guilds"><div><dt>主要公會</dt><dd>{member.primary_guild?.name??'尚未選擇'}</dd></div><div><dt>次要公會</dt><dd>{(member.secondary_guilds??[]).map(g=>g.name).join('、')||'先專注在主要公會'}</dd></div></dl>}
      {featuredLabels.length>0&&<div className="positioning-featured"><h3>擅長的能力</h3><div className="tag-list">{featuredLabels.map((label,index)=><span className="pill" key={`${index}-${label}`}>{label}</span>)}</div></div>}
      <div className="positioning-result-next"><div className="actions"><button type="button" className="btn btn-primary" onClick={()=>onNavigate?.('guilds')}>前往我的公會</button>{firstBook&&<SkillBookIntro book={firstBook} guildName={(firstBook.guild_keys??[]).includes(member.primary_guild?.guild_key??'')?member.primary_guild?.name:undefined} label="閱讀我的技能書"/>}</div></div>
      <div className="positioning-result-adjust">{!assessmentDraft&&<button type="button" className="btn btn-ghost" ref={retakeButton} onClick={()=>{if(risks.current.questions.locked){setLeaveNotice('小問答操作尚未確認，請先重試原小問答。');return;}if(!assessmentDraft)setAssessmentDraft(assessment);setRetaking(true);setLeaveNotice('');}}>{assessment.entry_mode==='quick'?'補充／繼續探索定位':assessment.completed?'重新探索定位':'開始探索我的定位'}</button>}{assessment.completed&&assessment.entry_mode!=='quick'&&assessment.state!=='completed'&&<p className="field-hint">調整中的草稿尚未取代這份已確認的定位。</p>}</div>
      <details className="positioning-result-skills"><summary>我的能力與裝備 · {abilityLabels.length} 項能力／{equipmentLabels.length} 項裝備</summary><div><section><h3>我的能力</h3><div className="tag-list">{abilityLabels.length?abilityLabels.map((label,index)=><span className="pill" key={`${index}-${label}`}>{label}</span>):<p className="muted">可以隨時補充，也可以先開始閱讀技能書。</p>}</div></section><section><h3>我的裝備</h3><div className="tag-list">{equipmentLabels.length?equipmentLabels.map((label,index)=><span className="pill" key={`${index}-${label}`}>{label}</span>):<p className="muted">尚未填寫裝備，不影響參與公會。</p>}</div></section></div></details>
    </section>}
    <GuildAnswersSection client={client} onRiskChange={questionRisk}/>
    </div></div>
  </section>;
}

type GuildPreferences={primary_guild_key:string|null;secondary_guild_keys?:string[];aggregate_version?:number|null;compatibility?:'legacy_projection'};
type GuildApplication={application_id:string;name:string;profession:string;reason:string;state:string;created_at:string;reviewed_at:string|null;review_reason:string|null;approved_guild_key:string|null;approved_guild_name:string|null};
const applicationStatus:Record<string,string>={pending:'待審核',approved:'已通過',declined:'未通過'};
type CategoryName=keyof typeof SECTION_LABELS;
type PreferenceView={aggregate_version:number;primaries:{category:CategoryName;guild_key:string|null}[];invalidated:{guild_key:string;category:CategoryName;reason:string}[];migration_state:'legacy'|'backfilled'|'switched';legacy:{primary_guild_key:string|null;secondary_guild_keys:string[]}|null};
type CatalogItem={guild_key:string;name:string;category:CategoryName|null;category_review:'pending'|'approved';catalog_revision:string|null};
type CategoryCatalog={catalog_revision:string;categories:{category:CategoryName;section:string;items:CatalogItem[]}[];pending:CatalogItem[]};
type CategoryBoard={view:PreferenceView;catalog:CategoryCatalog};
type GuildDirectoryCard=Omit<GuildSummary,'entry_questions'>;
type PreferenceDraft={category:CategoryName;guild_key:string|null;catalog_revision:string;guildName:string;actionGuild:string};
type LeaveRetry={guild:GuildSummary;clearPrimary:boolean;section?:string;membershipVersion:number;preferenceVersion:string};
const CATEGORY_ORDER=['internal','external','professional_industry'] as const;

export function GuildsPanel({client,session,onNavigate,site,locationHash,registerPendingLeave,blockLoaders}:ModulePanelProps&{blockLoaders?:GuildBlockLoaders;site?:{guild_launchpad_enabled?:boolean;supplier_console_enabled?:boolean}|null;locationHash:string;registerPendingLeave:(guard:(()=>boolean)|null)=>void}) {
  const [query,setQuery]=useState(''),[scope,setScope]=useState<'all'|'joined'>('all'),[topic,setTopic]=useState<GuildTopic|''>('');
  const [guilds,setGuilds]=useState<GuildDirectoryCard[]>([]),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState<string|null>(null),[notice,setNotice]=useState(''),[answerGuild,setAnswerGuild]=useState('');
  const [joinedNotice,setJoinedNotice]=useState(false);
  const [preferences,setPreferences]=useState<GuildPreferences|null>(null),[editing,setEditing]=useState(false),[secondaryDraft,setSecondaryDraft]=useState<string[]>([]);
  const [applications,setApplications]=useState<GuildApplication[]>([]),[showApply,setShowApply]=useState(false),[showAllApplications,setShowAllApplications]=useState(false);
  const [draft,setDraft]=useState({name:'',profession:'',reason:''}),[applicationSuccess,setApplicationSuccess]=useState(''),[focusDraft,setFocusDraft]=useState(false),[focusGuild,setFocusGuild]=useState<string|null>(null);
  const launchpadEnabled=site?.guild_launchpad_enabled===true;
  const [board,setBoard]=useState<CategoryBoard|null>(null),[categoryBusy,setCategoryBusy]=useState(false),[categoryNote,setCategoryNote]=useState(''),[held,setHeld]=useState<PreferenceDraft|null>(null),[unknownDraft,setUnknownDraft]=useState<{draft:PreferenceDraft;version:number}|null>(null),[leaveDraft,setLeaveDraft]=useState<{guild:GuildSummary;section:string}|null>(null),[focusAction,setFocusAction]=useState<string|null>(null);
  const [unknownLeave,setUnknownLeave]=useState<LeaveRetry|null>(null);
  // A later denial cannot turn an earlier unknown write into a new command.
  const categoryPending=useRef<string|null>(null),categoryInFlight=useRef(false),categoryEpoch=useRef(0);
  const categoryOwner=useRef({client,sessionGeneration:client.sessionGeneration,active:true}),categoryClient=useRef(client);
  categoryClient.current=client;
  const writesBlocked=Boolean(unknownDraft||unknownLeave);
  const secondaryTriggerRef=useRef<HTMLButtonElement>(null),toolsSummaryRef=useRef<HTMLElement>(null),searchRef=useRef<HTMLInputElement>(null);
  const generation=useRef(0),successRef=useRef<HTMLParagraphElement>(null),nameRef=useRef<HTMLInputElement>(null),preferenceKeys=useRef(new Map<string,{key:string;uncertain:boolean}>());
  const launchpadKey=launchpadEnabled?guildKeyFromHash(locationHash):null;
  const {mutate,busy,error,setError}=useModuleMutation(client);
  // A roster change refreshes expert counts without unmounting the open members dialog.
  // The v2 read stays outside this Promise.all: a 503 must not fail the guild page.
  const load=useCallback(async(quiet=false)=>{
    const sequence=++generation.current;if(!quiet){setLoading(true);setLoadError(null);setError(null);}
    try{
      const [g,p,a]=await Promise.all([client.get<{items:GuildDirectoryCard[]}>('/guilds/directory?projection=cards'),client.get<GuildPreferences>('/me/guild-preferences'),client.get<{items:GuildApplication[]}>('/guild-applications')]);
      if(sequence!==generation.current)return;
      setGuilds(g.items??[]);setPreferences(p);setApplications(a.items??[]);if(quiet)setLoadError(null);
      if(!launchpadEnabled||p.compatibility!=='legacy_projection'){setBoard(null);return;}
      try{
        const view=await client.get<PreferenceView>('/me/guild-preferences/v2',{background:true});
        if(sequence!==generation.current)return;
        if(view.migration_state!=='switched'){setBoard(null);return;}
        const catalog=await client.get<CategoryCatalog>('/guild-categories',{background:true});
        if(sequence===generation.current)setBoard({view,catalog});
      }catch{if(sequence===generation.current)setBoard(null);}
    }catch(e){if(sequence===generation.current)setLoadError(failure(e));}
    finally{if(sequence===generation.current)setLoading(false);}
  },[client,launchpadEnabled,setError]);
  // Never transfer an old draft to a replacement client/session. App remounts
  // the panel for a new session; cleanup also fences already-running closures.
  useEffect(()=>{const owner=categoryOwner.current;owner.active=owner.client===client&&owner.sessionGeneration===client.sessionGeneration;return()=>{owner.active=false;categoryEpoch.current++;};},[client]);
  useEffect(()=>{if(launchpadKey)return()=>{generation.current++;};void load();return()=>{generation.current++;};},[load,launchpadKey]);
  useEffect(()=>{if(applicationSuccess)successRef.current?.focus();},[applicationSuccess]);
  useEffect(()=>{if(showApply&&focusDraft){nameRef.current?.focus();setFocusDraft(false);}},[showApply,focusDraft]);
  useEffect(()=>{
    if(!focusGuild||loading)return;
    const card=document.querySelector<HTMLElement>(`[data-guild-key="${CSS.escape(focusGuild)}"]`);
    if(!card)return;
    card.focus();card.scrollIntoView({block:'nearest'});setFocusGuild(null);
  },[focusGuild,loading,guilds,query,scope,topic]);
  useLayoutEffect(()=>{
    if(!focusAction||loading||categoryBusy)return;
    const button=document.querySelector<HTMLButtonElement>(`[data-category-action="${CSS.escape(focusAction)}"]`);
    if(!button)return;
    const settings=button.closest<HTMLDetailsElement>('details');
    if(settings)settings.open=true;
    button.focus();setFocusAction(null);
  },[focusAction,loading,categoryBusy,board,guilds]);
  function announce(message:string,guildName=''){setJoinedNotice(Boolean(guildName));setApplicationSuccess('');setNotice(message);setAnswerGuild(guildName);}
  function catalogItem(guildKey:string){return board?.catalog.categories.flatMap(group=>group.items).find(item=>item.guild_key===guildKey)??board?.catalog.pending.find(item=>item.guild_key===guildKey);}
  function slotFor(guildKey:string){return board?.view.primaries.find(item=>item.guild_key===guildKey);}
  function categoryOf(guildKey:string):CategoryName|null{const item=catalogItem(guildKey);return item?.category_review==='approved'&&item.category?item.category:null;}
  function currentCategoryOwner(owner:typeof categoryOwner.current){return owner===categoryOwner.current&&owner.active&&owner.client===categoryClient.current&&owner.sessionGeneration===owner.client.sessionGeneration;}
  async function sendPreference(draft:PreferenceDraft,version:number){
    const owner=categoryOwner.current;if(!currentCategoryOwner(owner)||categoryInFlight.current)return;
    const requestKey=JSON.stringify(['set',draft,version]);
    if(categoryPending.current&&categoryPending.current!==requestKey)return;
    const attempt=preferenceKeys.current.get(requestKey)??{key:crypto.randomUUID(),uncertain:false};
    preferenceKeys.current.set(requestKey,attempt);categoryPending.current=requestKey;categoryInFlight.current=true;const sequence=++categoryEpoch.current;
    setCategoryBusy(true);setCategoryNote('');setError(null);
    try{
      const view=await client.post<PreferenceView>('/me/guild-preferences/v2/set',{category:draft.category,guild_key:draft.guild_key,catalog_revision:draft.catalog_revision},{idempotencyKey:attempt.key,ifMatch:version});
      if(!currentCategoryOwner(owner)||sequence!==categoryEpoch.current)return;
      preferenceKeys.current.delete(requestKey);categoryPending.current=null;setHeld(null);setUnknownDraft(null);setUnknownLeave(null);
      // Receipt replay may acknowledge an older version than the refreshed board.
      setBoard(current=>current&&view.aggregate_version>current.view.aggregate_version?{...current,view}:current);
      announce(draft.guild_key?`已將${draft.guildName}設為${SECTION_LABELS[draft.category]}。`:`已清空${SECTION_LABELS[draft.category]}。`);
      setFocusAction(`${draft.actionGuild}:primary`);
      window.dispatchEvent(new Event('freedom-profile-updated'));
      await load(true);
    }catch(cause){
      if(!currentCategoryOwner(owner)||sequence!==categoryEpoch.current)return;
      const definitive=cause instanceof ApiError&&!cause.network&&!cause.timedOut&&cause.status>=400&&cause.status<500;
      if(attempt.uncertain||!definitive){attempt.uncertain=true;setUnknownDraft({draft:{...draft},version});setCategoryNote('正在確認是否已儲存');if(definitive)setError(failure(cause));return;}
      categoryPending.current=null;preferenceKeys.current.delete(requestKey);
      if(cause instanceof ApiError&&cause.status===412){setHeld(draft);setUnknownDraft(null);setCategoryNote('這份選擇和伺服器上的版本不同。草稿已保留。');return;}
      setCategoryNote('');setError(failure(cause));
    }finally{if(currentCategoryOwner(owner)&&sequence===categoryEpoch.current){categoryInFlight.current=false;setCategoryBusy(false);}}
  }
  async function submitFresh(draft:PreferenceDraft){
    if(categoryPending.current||categoryInFlight.current)return;
    const owner=categoryOwner.current;if(!currentCategoryOwner(owner))return;
    const sequence=++categoryEpoch.current;
    setCategoryBusy(true);setCategoryNote('');setError(null);
    try{
      const view=await client.get<PreferenceView>('/me/guild-preferences/v2',{background:true});
      if(!currentCategoryOwner(owner)||sequence!==categoryEpoch.current||categoryPending.current||categoryInFlight.current)return;
      if(view.migration_state!=='switched'){setCategoryNote('社群尚未切換到三類主力。');return;}
      setBoard(current=>current&&view.aggregate_version>current.view.aggregate_version?{...current,view}:current);
      await sendPreference(draft,view.aggregate_version);
    }catch(cause){if(currentCategoryOwner(owner)&&sequence===categoryEpoch.current)setCategoryNote(failure(cause));}
    finally{if(currentCategoryOwner(owner)&&sequence===categoryEpoch.current)setCategoryBusy(false);}
  }
  function toggleCategory(g:GuildSummary){
    if(!board||categoryPending.current||categoryInFlight.current)return;
    const selected=slotFor(g.guild_key);
    const category=selected?.category??categoryOf(g.guild_key);
    if(!category)return;
    const revision=selected?board.catalog.catalog_revision:(catalogItem(g.guild_key)?.catalog_revision??null);
    if(!revision){setCategoryNote('這個公會的分類版本尚未建立。');return;}
    const draft:PreferenceDraft={category,guild_key:selected?null:g.guild_key,catalog_revision:revision,guildName:g.name,actionGuild:g.guild_key};
    setHeld(draft);void sendPreference(draft,board.view.aggregate_version);
  }
  async function leaveV2(g:GuildSummary,clearPrimary:boolean,section?:string,retry?:LeaveRetry){
    const owner=categoryOwner.current;if(!currentCategoryOwner(owner)||categoryInFlight.current)return;
    if(!retry){
      if(!board||g.membership?.aggregate_version==null)return;
      retry={guild:g,clearPrimary,section,membershipVersion:g.membership.aggregate_version,preferenceVersion:String(board.view.aggregate_version)};
    }
    const command=retry,body={clear_primary:command.clearPrimary};
    const requestKey=JSON.stringify(['leave',command.guild.guild_key,body,command.membershipVersion,command.clearPrimary?command.preferenceVersion:'']);
    if(categoryPending.current&&categoryPending.current!==requestKey)return;
    const attempt=preferenceKeys.current.get(requestKey)??{key:crypto.randomUUID(),uncertain:false};
    preferenceKeys.current.set(requestKey,attempt);categoryPending.current=requestKey;categoryInFlight.current=true;const sequence=++categoryEpoch.current;
    setCategoryBusy(true);setCategoryNote('');setError(null);
    try{
      await client.post(`/guilds/${command.guild.guild_key}/leave-v2`,body,{idempotencyKey:attempt.key,ifMatch:command.membershipVersion,...(command.clearPrimary?{preferenceVersion:command.preferenceVersion}:{})});
      if(!currentCategoryOwner(owner)||sequence!==categoryEpoch.current)return;
      preferenceKeys.current.delete(requestKey);categoryPending.current=null;setLeaveDraft(null);setUnknownDraft(null);setUnknownLeave(null);
      announce(`已退出${command.guild.name}，已解鎖的技能書保留。${command.section?`已清空${command.section}。私人業務資料沒有移動，也沒有刪除。`:''}`);
      await load();if(currentCategoryOwner(owner)&&sequence===categoryEpoch.current)window.dispatchEvent(new Event('freedom-profile-updated'));
    }catch(cause){
      if(!currentCategoryOwner(owner)||sequence!==categoryEpoch.current)return;
      const definitive=cause instanceof ApiError&&!cause.network&&!cause.timedOut&&cause.status>=400&&cause.status<500;
      if(attempt.uncertain||!definitive){attempt.uncertain=true;setUnknownLeave(command);setCategoryNote('正在確認是否已儲存');if(definitive)setError(failure(cause));return;}
      categoryPending.current=null;preferenceKeys.current.delete(requestKey);
      if(cause instanceof ApiError&&cause.status===412)setLeaveDraft(null);
      setError(failure(cause));
    }finally{if(currentCategoryOwner(owner)&&sequence===categoryEpoch.current){categoryInFlight.current=false;setCategoryBusy(false);}}
  }
  async function change(g:GuildSummary){
    if(categoryPending.current||categoryInFlight.current)return;
    setApplicationSuccess('');
    const joining=g.membership?.state!=='active';setNotice('');setAnswerGuild('');
    if(!joining&&board){
      const slot=slotFor(g.guild_key);
      if(slot){setLeaveDraft({guild:g,section:SECTION_LABELS[slot.category]});return;}
      await leaveV2(g,false);return;
    }
    const result=await mutate(`/guilds/${g.guild_key}/${joining?'join':'leave'}`,{},g.membership?.aggregate_version);
    if(result){setEditing(false);announce(joining?`已加入${g.name}，技能書已解鎖。你會先以實習成員加入。`:`已退出${g.name}，已解鎖的技能書保留。`,joining?g.name:'');await load();window.dispatchEvent(new Event('freedom-profile-updated'));}
  }
  async function primary(g:GuildSummary){if(categoryPending.current||categoryInFlight.current)return;setApplicationSuccess('');const result=await mutate(`/guilds/${g.guild_key}/primary`,{},preferences?.aggregate_version??undefined);if(result){setEditing(false);announce(`主要公會已設為${g.name}。`);await load();window.dispatchEvent(new Event('freedom-profile-updated'));}}
  function cancelSecondaryEditor(){
    setEditing(false);
    const trigger=secondaryTriggerRef.current;
    const target=[trigger?.closest('details')?.open===false?null:trigger,toolsSummaryRef.current].find(element=>element?.isConnected&&element.getClientRects().length>0&&getComputedStyle(element).visibility==='visible');
    target?.focus();
  }
  async function saveSecondary(event:FormEvent){event.preventDefault();if(categoryPending.current||categoryInFlight.current)return;setApplicationSuccess('');const result=await mutate('/me/guild-preferences/secondary',{secondary_guild_keys:secondaryDraft},preferences?.aggregate_version??undefined);if(result){setEditing(false);announce('次要公會已儲存。');await load();window.dispatchEvent(new Event('freedom-profile-updated'));}}
  async function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setApplicationSuccess('');
    const submitted={name:draft.name.trim(),profession:draft.profession.trim(),reason:draft.reason.trim()};
    const result=await mutate('/guild-applications',submitted);
    if(result){setDraft({name:'',profession:'',reason:''});setShowApply(false);setApplicationSuccess(`謝謝你的申請！「${submitted.name}」已送出，正在審核中。審核結果會通知你，也可以在下方「我的公會申請」查看進度。`);await load();}
  }
  function openApply(){if(showApply){setShowApply(false);return;}setApplicationSuccess('');setDraft({name:'',profession:'',reason:''});setShowApply(true);}
  function revise(application:GuildApplication){setApplicationSuccess('');setDraft({name:application.name,profession:application.profession,reason:application.reason});setShowApply(true);setFocusDraft(true);}
  function viewGuild(guild:GuildSummary){setScope('all');setTopic('');setQuery(guild.name);setFocusGuild(guild.guild_key);}
  // Preferences are authoritative. Directory flags are only a compatibility
  // fallback; active membership is still required for either featured role.
  const primaryKey=preferences?preferences.primary_guild_key:guilds.find(g=>g.is_primary)?.guild_key;
  const secondaryKeys=(preferences?.secondary_guild_keys??guilds.filter(g=>g.is_secondary).sort((a,b)=>(a.secondary_position??0)-(b.secondary_position??0)).map(g=>g.guild_key)).filter((key,index,keys)=>key!==primaryKey&&keys.indexOf(key)===index&&guilds.some(g=>g.guild_key===key&&g.membership?.state==='active')).slice(0,2);
  const classified=guilds.map(g=>({...g,is_primary:g.guild_key===primaryKey&&g.membership?.state==='active',is_secondary:secondaryKeys.includes(g.guild_key)}));
  const search=query.trim().toLocaleLowerCase();
  const visible=classified.filter(g=>(scope==='all'||g.membership?.state==='active')&&(!topic||g.tags?.includes(topic))&&(!search||[g.name,g.alias,g.purpose,guildMasterLabel(g),...(g.guild_experts??[]).map(expert=>expert.display_name),...(g.skill_books??[]).map(book=>book.title)].join(' ').toLocaleLowerCase().includes(search)));
  const chosenKeys=new Set(board?.view.primaries.flatMap(item=>item.guild_key?[item.guild_key]:[])??[]);
  const groups=board?[
    {key:'joined',title:'其他已加入公會',items:visible.filter(g=>g.membership?.state==='active'&&!chosenKeys.has(g.guild_key))},
    {key:'unjoined',title:'未加入公會',items:visible.filter(g=>g.membership?.state!=='active')},
  ]:[
    {key:'featured',title:'主要與次要公會',items:visible.filter(g=>g.is_primary||g.is_secondary).sort((a,b)=>(a.is_primary?-1:secondaryKeys.indexOf(a.guild_key))-(b.is_primary?-1:secondaryKeys.indexOf(b.guild_key)))},
    {key:'joined',title:'其他已加入公會',items:visible.filter(g=>g.membership?.state==='active'&&!g.is_primary&&!g.is_secondary)},
    {key:'unjoined',title:'未加入公會',items:visible.filter(g=>g.membership?.state!=='active')},
  ];
  function categorySlot(g:GuildSummary):GuildCategorySlot|undefined{
    if(!board)return undefined;
    const selected=slotFor(g.guild_key),item=catalogItem(g.guild_key);
    const pending=!selected&&(!item||item.category_review!=='approved'||!item.category);
    return {pending,selected:Boolean(selected),section:selected?SECTION_LABELS[selected.category]:item?.category?SECTION_LABELS[item.category]:'分類整理中',onToggle:!pending&&g.membership?.state==='active'?()=>toggleCategory(g):undefined,actionId:`${g.guild_key}:primary`};
  }
  const layoutKey=JSON.stringify([loading,loadError,groups.map(group=>group.items.map(g=>g.guild_key))]);
  const cardsRoot=useUniformGuildCards(layoutKey);
  const joinedCount=guilds.filter(g=>g.membership?.state==='active').length;
  const visibleApplications=showAllApplications?applications:applications.slice(0,3);
  const entryGuild=classified.find(g=>g.is_primary)??classified.find(g=>chosenKeys.has(g.guild_key)&&g.membership?.state==='active')??classified.find(g=>g.membership?.state==='active');
  const firstJoinKey=!entryGuild?groups.find(group=>group.key==='unjoined')?.items[0]?.guild_key:undefined;
  async function toggleSecondary(g:GuildSummary){
    if(categoryPending.current||categoryInFlight.current)return;
    const removing=secondaryKeys.includes(g.guild_key);
    if(!removing&&secondaryKeys.length>=2)return;
    setApplicationSuccess('');
    const next=removing?secondaryKeys.filter(key=>key!==g.guild_key):[...secondaryKeys,g.guild_key];
    const result=await mutate('/me/guild-preferences/secondary',{secondary_guild_keys:next},preferences?.aggregate_version??undefined);
    if(result){setEditing(false);announce(removing?`已取消${g.name}的次要公會。`:`已將${g.name}設為次要公會。`);await load();window.dispatchEvent(new Event('freedom-profile-updated'));}
  }
  if(launchpadKey)return <GuildLaunchpad blockLoaders={blockLoaders} key={launchpadKey} client={client} guildKey={launchpadKey} entryAction={guildActionFromHash(locationHash)} mode="member" supplierConsoleEnabled={site?.supplier_console_enabled===true} userId={session.user.user_id} registerPendingLeave={registerPendingLeave} onBack={()=>{window.location.hash='guilds';}}/>;
  return <section className="module-panel guilds-panel" aria-label="公會目錄" onClickCapture={()=>setJoinedNotice(false)} onChangeCapture={()=>setJoinedNotice(false)}>
    <section className="guild-hub-hero" aria-labelledby="guild-hub-title">
      <div className="guild-hub-intro"><h2 id="guild-hub-title">一起把專長做成作品</h2></div>
      {!loading&&!loadError&&<div className="guild-hub-next">
        <strong>{entryGuild?.name??'挑選你的第一個公會'}</strong>
        {entryGuild?.first_step&&<p>{entryGuild.first_step}</p>}
        {entryGuild?<button type="button" className="btn btn-primary" aria-label={launchpadEnabled?'進入我的公會':'查看我的公會'} onClick={()=>{if(launchpadEnabled)window.location.hash=`guilds/${entryGuild.guild_key}/start`;else viewGuild(entryGuild);}}>{launchpadEnabled?'進入我的公會':'查看公會'}</button>:<button type="button" className="btn btn-secondary" onClick={()=>searchRef.current?.focus()}>搜尋感興趣的領域</button>}
      </div>}
    </section>
    <header className="guild-hub-heading">
      {!loading&&!loadError&&<p className="guild-overview" aria-label="我的公會概況"><span>已加入 <strong>{joinedCount}</strong> 個公會</span><span>共 {guilds.length} 個公會</span></p>}
      <div className="actions"><button type="button" className="btn btn-ghost" aria-expanded={showApply} aria-controls="guild-application" data-guide-anchor="guilds:create-application" onClick={openApply}>{showApply?'收起創建申請':'申請創建公會'}</button></div>
    </header>
    {applicationSuccess&&<p ref={successRef} role="status" tabIndex={-1} className="banner status-note">{applicationSuccess}</p>}
    {notice&&<div role="status" className="banner status-note guild-join-notice"><span>{notice}</span>{joinedNotice&&<a className="btn btn-secondary btn-small" href="#explore/resources">看已解鎖的技能書</a>}{answerGuild&&<button type="button" className="btn btn-ghost" onClick={()=>onNavigate?.('positioning')}>回答{answerGuild}的小問題</button>}</div>}
    {loadError&&<div className="banner banner-error" role="alert"><p>{loadError}</p><button type="button" className="btn btn-ghost" onClick={()=>void load()}>重新載入公會</button></div>}
    {error&&<div className="banner banner-error" role="alert"><p>{error}</p><button className="btn btn-ghost" disabled={busy} onClick={()=>{setEditing(false);void load();}}>重新載入公會</button></div>}
    {showApply&&<form id="guild-application" className="card stack guild-application" onSubmit={apply}><h2>申請創建公會</h2><label className="field">希望成立的公會名稱<input ref={nameRef} name="name" required minLength={2} maxLength={100} value={draft.name} onChange={event=>setDraft({...draft,name:event.target.value})}/></label><label className="field">專業／職業領域<input name="profession" required maxLength={160} value={draft.profession} onChange={event=>setDraft({...draft,profession:event.target.value})}/></label><label className="field">為什麼想成立？希望一起做什麼？<textarea name="reason" required minLength={10} maxLength={2000} value={draft.reason} onChange={event=>setDraft({...draft,reason:event.target.value})}/></label><p className="muted">由管理員確認成立與公會長人選。</p><button className="btn btn-primary" disabled={busy}>送出創建公會申請</button></form>}
    {applications.length>0&&<section className="guild-application-section" aria-labelledby="guild-applications-heading"><h2 id="guild-applications-heading">我的公會申請</h2><div className="guild-application-list">{visibleApplications.map(application=>{
      const listed=guilds.find(guild=>guild.guild_key===application.approved_guild_key);
      const status=application.state==='pending'||application.state==='approved'||application.state==='declined'?application.state:'unknown';
      return <article className="guild-application-item" key={application.application_id} aria-label={application.name}>
        <div className="guild-application-head"><h3>{application.name}</h3><span className={`guild-application-status is-${status}`}>{applicationStatus[application.state]??'狀態待確認'}</span></div>
        <p className="guild-application-meta">專業：{application.profession}</p>
        <p className="guild-application-meta">送出時間：{formatIsoLocal(application.created_at)}</p>
        {application.reviewed_at&&<p className="guild-application-meta">審核時間：{formatIsoLocal(application.reviewed_at)}</p>}
        {application.state!=='pending'&&application.review_reason&&<p>審查說明：<span className="multiline-text">{application.review_reason}</span></p>}
        {application.state==='pending'&&<p className="field-hint">管理員審核後會通知你。</p>}
        {application.state==='approved'&&(listed?<button type="button" className="btn btn-ghost" onClick={()=>viewGuild(listed)}>查看公會</button>:<p className="guild-application-meta">{application.approved_guild_name}</p>)}
        {application.state==='declined'&&<><p className="field-hint">可依審查說明調整後重新申請。</p><button type="button" className="btn btn-ghost" onClick={()=>revise(application)}>修改後重新申請</button></>}
      </article>;
    })}</div>{applications.length>3&&<button type="button" className="btn btn-ghost" aria-expanded={showAllApplications} onClick={()=>setShowAllApplications(value=>!value)}>{showAllApplications?'收合':`顯示全部 ${applications.length} 件申請`}</button>}</section>}
    <div className="guild-directory-tools">
      <label className="field">搜尋公會<input ref={searchRef} data-guide-anchor="guilds:search" type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="名稱、專業、會長或技能書" maxLength={100}/></label>
      <div className="guild-scope" data-guide-anchor="guilds:scope" role="group" aria-label="公會範圍"><button type="button" className="btn btn-ghost" aria-pressed={scope==='all'} onClick={()=>setScope('all')}>全部公會</button><button type="button" className="btn btn-ghost" aria-pressed={scope==='joined'} onClick={()=>setScope('joined')}>已加入</button></div>
    </div>
    <div className="guild-directory-options">
      <details className="guild-directory-disclosure guild-topic-disclosure">
        <summary>主題篩選 · {topic?GUILD_TOPIC_LABELS[topic]:'全部主題'}</summary>
        <GuildTopicFilter value={topic} onChange={setTopic}/>
      </details>
      <details className="guild-directory-disclosure guild-tools-disclosure">
        <summary ref={toolsSummaryRef}>公會設定與工具</summary>
        <div className="guild-directory-settings">
          <button type="button" className="btn btn-ghost" onClick={()=>onNavigate?.('skills')}>前往技能書架</button>
          {!loading&&!loadError&&!board&&<div className="guild-secondary-toolbar"><button type="button" className="btn btn-ghost" ref={secondaryTriggerRef} aria-expanded={editing} aria-controls="secondary-guild-editor" disabled={busy} onClick={()=>{setSecondaryDraft(secondaryKeys);setEditing(!editing);}}>設定次要公會</button><span className="muted">主要 1 個・次要最多 2 個</span></div>}
        </div>
      </details>
    </div>
    {!loading&&!loadError&&<p className="guild-filter-result" role="status">符合篩選：{visible.length} 個公會{board?'（主力公會固定顯示）':''}</p>}
    {loading&&<p role="status">正在載入職業公會…</p>}
    {!loading&&!loadError&&<>
      {board&&<div className="guild-category-board">{CATEGORY_ORDER.map(category=>{
        const primary=board.view.primaries.find(item=>item.category===category);
        const guild=primary?.guild_key?guilds.find(item=>item.guild_key===primary.guild_key):undefined;
        const invalidated=board.view.invalidated.find(item=>item.category===category);
        return <fieldset key={category}><legend>{SECTION_LABELS[category]}</legend>{guild?<GuildCard guild={guild} client={client} busy={busy||categoryBusy} writesBlocked={writesBlocked} viewerId={session.user.user_id} onChanged={()=>void load(true)} onPrimary={()=>undefined} onMembership={()=>void change(guild)} categorySlot={categorySlot(guild)} launchpadEnabled={launchpadEnabled} onLaunchpad={()=>{window.location.hash=`guilds/${guild.guild_key}/start`;}}/>:<p>尚未選擇</p>}{invalidated&&<p className="field-hint">先前的{SECTION_LABELS[category]}已失效，請重新選擇。</p>}</fieldset>;
      })}</div>}
      {categoryNote&&<div role="status" className="banner status-note"><p>{categoryNote}</p>{unknownDraft&&<button type="button" className="btn btn-ghost" disabled={categoryBusy} onClick={()=>void sendPreference(unknownDraft.draft,unknownDraft.version)}>再試一次</button>}{unknownLeave&&<button type="button" className="btn btn-ghost" disabled={categoryBusy} onClick={()=>void leaveV2(unknownLeave.guild,unknownLeave.clearPrimary,unknownLeave.section,unknownLeave)}>重試原退出</button>}{held&&board&&!writesBlocked&&<><p>草稿：{SECTION_LABELS[held.category]} · {held.guild_key?held.guildName:'清空'}</p><p>目前：{SECTION_LABELS[held.category]} · {guilds.find(item=>item.guild_key===board.view.primaries.find(slot=>slot.category===held.category)?.guild_key)?.name??'尚未選擇'}</p><button type="button" className="btn btn-ghost" disabled={categoryBusy} onClick={()=>void load()}>讀取新版本</button><button type="button" className="btn btn-ghost" disabled={categoryBusy} onClick={()=>void submitFresh(held)}>用新版本送出草稿</button></>}</div>}
      {leaveDraft&&<div role="status" className="banner status-note"><p>退出{leaveDraft.guild.name}會清空{leaveDraft.section}。私人業務資料不會移動，也不會刪除。</p><div className="actions"><button type="button" className="btn btn-primary" disabled={categoryBusy||writesBlocked} onClick={()=>void leaveV2(leaveDraft.guild,true,leaveDraft.section)}>確認退出</button><button type="button" className="btn btn-ghost" disabled={categoryBusy||writesBlocked} onClick={()=>setLeaveDraft(null)}>取消</button></div></div>}

      {!board&&editing&&<form id="secondary-guild-editor" className="card guild-secondary-editor" onSubmit={saveSecondary}><fieldset disabled={busy}><legend>選擇次要公會 · {secondaryDraft.length} / 2</legend><div className="guild-secondary-choices">{classified.filter(g=>g.membership?.state==='active'&&!g.is_primary).map(g=><label key={g.guild_key} className="checkbox-row"><input type="checkbox" checked={secondaryDraft.includes(g.guild_key)} disabled={!secondaryDraft.includes(g.guild_key)&&secondaryDraft.length>=2} onChange={event=>setSecondaryDraft(current=>event.target.checked?[...current,g.guild_key]:current.filter(key=>key!==g.guild_key))}/>{g.name}{secondaryDraft.includes(g.guild_key)&&<span className="muted">次要 {secondaryDraft.indexOf(g.guild_key)+1}</span>}</label>)}</div>{joinedCount<2&&<p>先加入另一個公會，再設為次要公會。</p>}</fieldset><div className="actions"><button className="btn btn-primary" disabled={busy||writesBlocked}>儲存次要公會</button><button className="btn btn-ghost" type="button" disabled={busy} onClick={cancelSecondaryEditor}>取消</button></div></form>}
      <div ref={cardsRoot} className="guild-groups">{groups.filter(group=>scope==='all'||group.key!=='unjoined').map(group=><section key={group.key} className="guild-group" aria-label={group.title}><header className="guild-group-heading"><h2>{group.title}</h2><span className="muted">{group.items.length}</span></header>{group.items.length?<div className="card-grid guild-directory">{group.items.map(g=><GuildCard key={g.guild_key} guild={g} client={client} busy={busy||categoryBusy} writesBlocked={writesBlocked} viewerId={session.user.user_id} onChanged={()=>void load(true)} onPrimary={()=>void primary(g)} onSecondary={board?undefined:()=>void toggleSecondary(g)} secondaryFull={secondaryKeys.length>=2} onMembership={()=>void change(g)} categorySlot={categorySlot(g)} launchpadEnabled={launchpadEnabled} primaryJoin={!entryGuild&&g.guild_key===firstJoinKey} onLaunchpad={()=>{window.location.hash=`guilds/${g.guild_key}/start`;}}/>)}</div>:<p className="muted">{search||topic?'沒有符合篩選的公會。':group.key==='featured'?'加入公會後，設定主要與次要公會。':group.key==='joined'?'沒有其他已加入公會。':'所有公會都已加入。'}</p>}</section>)}</div>
    </>}
  </section>;
}

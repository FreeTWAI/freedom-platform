import {formatEventTime} from '../../../../packages/shared/event-time';
import {useLanguage} from '../language';
import {AgentHandoff} from './AgentHandoff';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, requireItems, type PortalClient } from '../api';
import type { SessionPayload } from '../types';
import { formatIsoLocal, hoursFromNowLocalInput, localInputToIso } from '../format';
import { useModuleMutation } from './shared';
import {announceInboxChange} from './member-inbox';
import {prepareEventMedia,sendEventMedia,readEventMedia,currentMediaEvent,type EventMediaCommand} from './event-banner-client';
import {prepareSocialImage} from './social-image';
import {EventCalendar} from './EventCalendar';
import {EventParticipation,EventParticipationOrganizer} from './EventParticipation';
import {EventAttendees} from './EventAttendees';
import {EventAttendance} from './EventAttendance';
import {EventHelpers} from './EventHelpers';
import {EventPrizeFields,EventPrizeDraftPreview,eventPrizeDrafts,eventPrizePayload,type EventPrizeDraft} from './EventPrizeFields';
import {EventPrizeDetails} from './EventPrizeDetails';
import {EventPrizePhotoEditor,type PrizePhotoTarget,type PrizePhotoWork} from './EventPrizePhoto';
import {validEventPrizePhotos,type EventPrizePhoto} from './event-prize-photo-client';
import {eventPrizeDetailsSchema,confirmEventPrizeDetails,type EventPrizeDetail} from '../../../../modules/community/event-prize-details';
import {promotionLink,ShareButton} from '../share/ShareButton';
import {normalizeShareUrl} from '../../../../packages/shared/share-url';
import './MemberExperience.css';
import './EventsPanel.css';

export type CommunityEvent = {
  event_id:string; source_cover_url?:string|null; prize_details?:EventPrizeDetail[]; prize_photos?:EventPrizePhoto[]; help_need?:string|null; organizer_ref:string; organizer_name:string; title:string; description:string;
  starts_at:string; ends_at:string; mode:'online'|'in_person'|'hybrid'; location:string;
  event_kind:'reading_group'|'meetup'|'guild_skill_exchange'|'other';topic:string|null;online_url:string|null;visibility:'workshop'|'guild'|'referral'|'open';banner_url:string|null;banner_orientation:'landscape'|'portrait'|null;video_url:string|null;video_mime:'video/mp4'|'video/webm'|null;
  registration_policy?:'guest_allowed'|'community_member';
  capacity:number|null; state:'pending'|'published'|'rejected'|'cancelled'; aggregate_version:number;
  attending_count:number; my_rsvp:'going'|'cancelled'|null;guild_key:string|null;review_guild_key:string|null;can_review:boolean;review_reason:string|null;
};
type EventActionAttempt={eventId:string;path:string;kind:'cancel'|'rsvp';body:{going?:boolean;referral_code?:string|null};version?:number};
type EventSaveAttempt={state:CommunityEvent['state'];prizes:EventPrizeDetail[];path:string;body:EventPayload;version?:number;editing:boolean;eventId:string|null;organizerId:string;helpNeed:string|null;registrationPolicy:CommunityEvent['registration_policy'];banner:File|null;video:File|null};
type MediaSave={result:CommunityEvent;banner:File|null;video:File|null;editing:boolean;command:EventMediaCommand|null;unknownCommand:EventMediaCommand|null};
type Guild={guild_key:string;name:string;membership?:{state:string;member_tier?:'intern'|'full'}|null};
const INTERN_WRITE='實習成員可以閱讀公會內容、在公會聊天室聊天；請會長把你設為正式成員後再發布或編輯。';
const internExchange=(value:{event_kind:string;guild_key:string|null},guilds:Guild[])=>value.event_kind==='guild_skill_exchange'&&guilds.some(guild=>guild.guild_key===value.guild_key&&guild.membership?.state==='active'&&guild.membership.member_tier==='intern');
type Bulletin={bulletin_id:string;message:string;created_at:string};
type Referral={user_id:string;member_name:string;registrations:number;clicks:number};
type ReferralPage={items:Referral[];total:number;next_offset:number|null};
type ReferralView=ReferralPage&{loading:boolean;error:string;request_offset:number};
export type EventDraft = {source_cover_url?:string|null;prize_details?:EventPrizeDraft[];registration_policy:'guest_allowed'|'community_member';help_need?:string;title:string;description:string;starts_at:string;ends_at:string;mode:CommunityEvent['mode'];event_kind:CommunityEvent['event_kind'];topic:string;location:string;online_url:string;capacity:string;guild_key:string;visibility:CommunityEvent['visibility']};
export type EventPayload=Omit<EventDraft,'prize_details'|'help_need'|'topic'|'online_url'|'capacity'|'guild_key'>&{prize_details?:EventPrizeDetail[];help_need?:string|null;topic:string|null;online_url:string|null;capacity:number|null;guild_key:string|null};
export const blankEvent=():EventDraft=>({prize_details:[],registration_policy:'guest_allowed',title:'',description:'',starts_at:hoursFromNowLocalInput(24),ends_at:hoursFromNowLocalInput(25),mode:'in_person',event_kind:'other',topic:'',location:'',online_url:'',capacity:'',guild_key:'',visibility:'open'});
function localTime(iso:string) {
  const date=new Date(iso), local=new Date(date.getTime()-date.getTimezoneOffset()*60_000);
  return local.toISOString().slice(0,16);
}
const fromEvent=(item:CommunityEvent):EventDraft=>({source_cover_url:item.source_cover_url,prize_details:eventPrizeDrafts((item.prize_details===undefined?[]:item.prize_details)),registration_policy:item.registration_policy??'guest_allowed',help_need:item.help_need??'',title:item.title,description:item.description,starts_at:localTime(item.starts_at),ends_at:localTime(item.ends_at),mode:item.mode,event_kind:item.event_kind??'other',topic:item.topic??'',location:item.location,online_url:item.online_url??'',capacity:item.capacity===null?'':String(item.capacity),guild_key:item.guild_key??'',visibility:item.visibility??'workshop'});
export const eventPayload=(value:EventDraft):EventPayload=>({...value,description:value.description.trim()||value.title,prize_details:value.prize_details===undefined?undefined:eventPrizePayload(value.prize_details),...(value.help_need!==undefined?{help_need:value.help_need.trim()||null}:{}),starts_at:localInputToIso(value.starts_at),ends_at:localInputToIso(value.ends_at),topic:value.topic.trim()||null,online_url:value.online_url.trim()||null,capacity:value.capacity===''?null:Number(value.capacity),guild_key:value.guild_key||null});
// The server stores a cover URL trimmed and normalized (eventSourceUrl in modules/community/events.ts:
// lowercase host, no fragment or tracking parameters), so a receipt carries that form, not the typed text.
const storedCoverUrl=(value:string|null)=>{if(value===null)return null;const typed=value.trim(),cover=normalizeShareUrl(typed);return cover.ok?cover.url:typed;};
// The HTTP boundary serializes aggregate_version as a safe integer. Confirm
// this original command's snapshot, never a newer list row or today's clock.
function eventSaveReceipt(value:unknown,attempt:EventSaveAttempt):CommunityEvent {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('invalid_event_receipt');
  const item=value as CommunityEvent,body=attempt.body;
  const nullableText=(field:unknown)=>field===null||typeof field==='string';
  const sameTime=(left:string,right:string)=>typeof left==='string'&&typeof right==='string'&&Number.isFinite(Date.parse(left))&&Date.parse(left)===Date.parse(right);
  const helpNeed=body.help_need===undefined?attempt.helpNeed:body.help_need?.trim()??null;
  if(typeof item.event_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.event_id)
    ||attempt.eventId!==null&&item.event_id!==attempt.eventId||item.organizer_ref!==attempt.organizerId||typeof item.organizer_name!=='string'
    ||!Number.isSafeInteger(item.aggregate_version)||item.aggregate_version!==(attempt.editing?attempt.version!+1:1)||item.state!==attempt.state
    ||item.title!==body.title.trim()||item.description!==body.description.trim()||item.location!==body.location.trim()
    ||!sameTime(item.starts_at,body.starts_at)||!sameTime(item.ends_at,body.ends_at)
    ||item.mode!==body.mode||item.event_kind!==body.event_kind||item.visibility!==body.visibility
    ||item.topic!==(body.topic?.trim()??null)||item.online_url!==(body.online_url?.trim()??null)||item.guild_key!==body.guild_key||item.capacity!==body.capacity
    ||body.source_cover_url!==undefined&&item.source_cover_url!==storedCoverUrl(body.source_cover_url)
    ||item.help_need!==helpNeed||item.registration_policy!==(body.registration_policy??attempt.registrationPolicy??'guest_allowed')
    ||!['banner_url','video_url','review_guild_key','review_reason'].every(key=>nullableText(item[key as keyof CommunityEvent]))
    ||![null,'landscape','portrait'].includes(item.banner_orientation)||![null,'video/mp4','video/webm'].includes(item.video_mime)
    ||!Number.isSafeInteger(item.attending_count)||item.attending_count<0||![null,'going','cancelled'].includes(item.my_rsvp)||typeof item.can_review!=='boolean')throw new Error('invalid_event_receipt');
  confirmEventPrizeDetails(item.prize_details,attempt.prizes);
  return item;
}
const modeLabel:Record<CommunityEvent['mode'],string>={online:'線上',in_person:'實體',hybrid:'線上與實體'};
const kindLabel:Record<CommunityEvent['event_kind'],string>={reading_group:'線上讀書會',meetup:'聚會',guild_skill_exchange:'公會技能交流',other:'其他活動'};
const reviewerFor=(value:EventDraft,guilds:Guild[])=>value.event_kind==='guild_skill_exchange'
  ?guilds.find(guild=>guild.guild_key===value.guild_key)?.name??'所選主辦公會'
  :value.mode==='online'?'會員與社群營運公會':'活動與空間公會';
const capacityChoices=['10','20','30','50','100','200','500'];
const participationUrl=(location:string)=>{try{const url=new URL(location);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}};
const referralCode=(id:string,persist=true)=>{
  const match=/^#(?:explore\/)?events\/([0-9a-f-]{36})(?:\?(.*))?$/.exec(window.location.hash);
  const pathId=/^\/events\/([0-9a-f-]{36})\/?$/.exec(window.location.pathname)?.[1];
  const refs=new URLSearchParams(match?.[1]===id?match[2]??'':pathId===id?window.location.search:'').getAll('ref');
  const fromLink=refs.length===1&&/^[A-Za-z0-9_-]{16,32}$/.test(refs[0])?refs[0]:null;
  if(refs.length&&!fromLink)return null;
  if(fromLink&&persist)try{localStorage.setItem(`freedom-event-referral:${id}`,fromLink)}catch{/* A copied link still works. */}
  try{const cached=localStorage.getItem(`freedom-event-referral:${id}`);return fromLink??(cached&&/^[A-Za-z0-9_-]{16,32}$/.test(cached)?cached:null)}catch{return fromLink}
};

export function EventFields({value,onChange,guilds=[],guildLocked=false,registrationLocked=false,disabled=false,progressive=false}:{value:EventDraft;onChange:(next:EventDraft)=>void;guilds?:Guild[];guildLocked?:boolean;registrationLocked?:boolean;disabled?:boolean;progressive?:boolean}) {
  const inferredCustom=Boolean(value.capacity&&!capacityChoices.includes(value.capacity));
  const [capacityMode,setCapacityMode]=useState({draft:value,custom:inferredCustom});
  // Callers adopt emitted drafts directly; a replacement reference resets the mode.
  // Keep custom mode through empty/preset input while editing that same draft.
  if(capacityMode.draft!==value)setCapacityMode({draft:value,custom:inferredCustom});
  const showCustomCapacity=capacityMode.draft===value?capacityMode.custom:inferredCustom;
  const change=(next:EventDraft,custom=showCustomCapacity)=>{setCapacityMode({draft:next,custom});onChange(next);};
  const set=<K extends keyof EventDraft>(key:K,next:EventDraft[K])=>change({...value,[key]:next});
  const updateStartsAt=(starts_at:string)=>{
    const nextStart=Date.parse(starts_at),prevStart=Date.parse(value.starts_at),prevEnd=Date.parse(value.ends_at);
    let ends_at=value.ends_at;
    if(Number.isFinite(nextStart)&&Number.isFinite(prevStart)&&Number.isFinite(prevEnd)&&prevEnd>prevStart&&nextStart>=prevEnd){
      const shifted=new Date(prevEnd+(nextStart-prevStart));
      if(Number.isFinite(shifted.getTime())&&shifted.getFullYear()>=1000&&shifted.getFullYear()<=9999)ends_at=localTime(shifted.toISOString());
    }
    change({...value,starts_at,ends_at});
  };
  const kind=<>    <label className="field">活動類型<select value={value.event_kind} disabled={disabled||guildLocked} onChange={e=>{const event_kind=e.target.value as EventDraft['event_kind'];change({...value,event_kind,mode:event_kind==='reading_group'?'online':value.mode,visibility:event_kind==='guild_skill_exchange'?value.visibility:value.visibility==='guild'?'workshop':value.visibility});}}><option value="reading_group">線上讀書會</option><option value="meetup">聚會</option><option value="guild_skill_exchange">公會技能交流</option><option value="other">其他活動</option></select></label>
    {value.event_kind==='reading_group'&&<label className="field">讀書會主題<input disabled={disabled} required maxLength={160} value={value.topic} onChange={e=>set('topic',e.target.value)} placeholder="例如：本週閱讀與討論的書或章節"/></label>}</>;
  const capacity=<>    <label className="field">人數上限<select disabled={disabled} value={showCustomCapacity?'custom':value.capacity} onChange={e=>{change({...value,capacity:e.target.value==='custom'?'1':e.target.value},e.target.value==='custom');}}><option value="">不限人數</option>{capacityChoices.map(count=><option key={count} value={count}>{count} 人</option>)}<option value="custom">自訂人數</option></select>{showCustomCapacity&&<input disabled={disabled} required aria-label="自訂人數上限" type="number" min={1} max={500} value={value.capacity} onChange={e=>set('capacity',e.target.value)}/>}</label></>;
  const audience=<>    <label className="field">主辦公會<select value={value.guild_key} required={value.event_kind==='guild_skill_exchange'} disabled={disabled||guildLocked} onChange={e=>change({...value,guild_key:e.target.value,visibility:e.target.value?'guild':'open',event_kind:e.target.value?'guild_skill_exchange':'other'})}><option value="">不指定主辦公會</option>{guilds.map(guild=><option key={guild.guild_key} value={guild.guild_key}>{guild.name}</option>)}</select>{guildLocked&&<small>提交後不能更換主辦公會、形式或類型。</small>}</label>
    <label className="field">參與範圍<select value={value.visibility} disabled={disabled||guildLocked} onChange={e=>set('visibility',e.target.value as EventDraft['visibility'])}>{value.event_kind==='guild_skill_exchange'&&<option value="guild">僅主辦公會成員</option>}<option value="workshop">僅自由工坊會員</option><option value="referral">公開頁面，報名須會員分享連結</option><option value="open">完全公開，所有人可查看</option></select></label></>;
  const body=<>    <label className="field">活動說明<textarea disabled={disabled} required={!progressive} maxLength={3000} rows={4} value={value.description} onChange={e=>set('description',e.target.value)}/></label>
    <div className="experience-row">{(!progressive||guildLocked)&&<label className="field">開始時間<input disabled={disabled} required type="datetime-local" value={value.starts_at} onChange={e=>updateStartsAt(e.target.value)}/></label>}<label className="field">結束時間<input disabled={disabled} required type="datetime-local" value={value.ends_at} onChange={e=>set('ends_at',e.target.value)}/></label></div>
    <p className="field-hint">時間依目前裝置時區：{Intl.DateTimeFormat().resolvedOptions().timeZone}。請以這個時區核對日期及開始、結束時間。</p>
    <div className="experience-row"><label className="field">形式<select value={value.mode} disabled={disabled||guildLocked||value.event_kind==='reading_group'} onChange={e=>set('mode',e.target.value as EventDraft['mode'])}><option value="online">線上</option><option value="in_person">實體</option><option value="hybrid">線上與實體</option></select></label>{(!progressive||guildLocked)&&<label className="field">{value.mode==='online'?'線上場地':'實體地點'}<input disabled={disabled} required maxLength={300} list={value.mode==='online'?'online-event-venues':undefined} value={value.location} onChange={e=>set('location',e.target.value)} placeholder={value.mode==='online'?'例如：Discord 讀書會場地':'例如：台北市的聚會地點'}/></label>}</div>
    {value.mode==='online'&&<datalist id="online-event-venues"><option value="Discord 讀書會場地"/><option value="Discord 語音頻道"/><option value="Google Meet"/><option value="Zoom"/></datalist>}
    <label className="field">{value.mode==='in_person'?'線上直播連結（選填）':'線上參與連結'}<input disabled={disabled} type="url" pattern="https://.*" required={value.mode==='hybrid'} maxLength={500} value={value.online_url} onChange={e=>set('online_url',e.target.value)} placeholder="https://"/>{value.mode==='hybrid'&&<small>同時提供實體地點與線上參與連結。</small>}</label></>;
  const summary=<>    {value.visibility==='referral'&&<p className="field-hint">海報、影片與活動說明都會公開。請勿在這些內容中放入線上參與連結或 QR 碼。</p>}
    <p className="field-hint">審核：{reviewerFor(value,guilds)}的公會長，或平台管理員。</p></>;
  const registrationPolicy=<label className="field">報名方式<select aria-label="報名方式" disabled={disabled||registrationLocked} value={value.registration_policy} onChange={e=>set('registration_policy',e.target.value as EventDraft['registration_policy'])}><option value="community_member">社群帳號登入後報名（建議）</option><option value="guest_allowed">允許訪客以姓名與 Email 報名</option></select><small>公開活動頁不等於開放訪客報名；公會／工坊的參與範圍仍適用。發布後不能更改。</small></label>;
  const revealInvalid=(event:FormEvent<HTMLDivElement>)=>{
    const target=event.target as HTMLElement;
    // Open synchronously before native validation attempts to focus the field.
    let parent=target.parentElement;
    while(parent&&parent!==event.currentTarget){if(parent instanceof HTMLDetailsElement)parent.open=true;parent=parent.parentElement;}
  };
  if(progressive&&!guildLocked)return <div className="experience-fields" onInvalidCapture={revealInvalid}>
    <label className="field">活動名稱<input disabled={disabled} required maxLength={120} value={value.title} onChange={e=>set('title',e.target.value)}/></label>
    <label className="field">開始時間<input disabled={disabled} required type="datetime-local" value={value.starts_at} onChange={e=>updateStartsAt(e.target.value)}/></label>
    <label className="field">地點<input disabled={disabled} required maxLength={300} value={value.location} onChange={e=>set('location',e.target.value)}/></label>
    <details className="event-form-options"><summary>選填設定</summary><div className="experience-fields">{kind}{body}{capacity}{audience}{registrationPolicy}
    <label className="field">需要哪些幫手（選填）<textarea data-event-help-need maxLength={500} disabled={disabled} value={value.help_need??''} onChange={e=>set('help_need',e.target.value)}/></label>
    <EventPrizeFields value={value.prize_details??[]} onChange={next=>set('prize_details',next)} disabled={disabled}/></div></details>
    <small>{value.visibility==='guild'?'僅公會成員':'公開'} · 時間依裝置時區</small>
  </div>;
  return <div className="experience-fields" onInvalidCapture={revealInvalid}>
    <label className="field">活動名稱<input disabled={disabled} required maxLength={120} value={value.title} onChange={e=>set('title',e.target.value)}/></label>
    {!progressive&&kind}{body}
    {registrationPolicy}
    {progressive?<details className="event-form-options"><summary>更多設定：活動類型、人數、公會與參與範圍</summary><div className="experience-fields">{kind}{capacity}{audience}</div></details>:<>{capacity}{audience}</>}
    {progressive&&<label className="field">需要哪些幫手（選填）<textarea data-event-help-need disabled={disabled} maxLength={500} rows={3} value={value.help_need??''} onChange={e=>set('help_need',e.target.value)} placeholder="例如：需要 2 位夥伴在活動前 30 分鐘協助報到"/><small>需求會隨活動一起審核、依活動參與範圍顯示。幫忙申請與活動報名分開；幫手名單不公開。請勿填寫私人聯絡方式。</small></label>}
    {progressive&&<EventPrizeFields value={value.prize_details??[]} onChange={next=>set('prize_details',next)} disabled={disabled}/>}
    {!progressive&&<p className="field-hint">獎品可在完成加入後，從「社群活動」編輯待審核活動時設定。</p>}
    {progressive&&<p className="event-review-summary">核准後的參與範圍：{{workshop:'僅自由工坊會員',guild:'僅主辦公會成員',referral:'公開頁面，須會員分享連結報名',open:'完全公開，所有人可查看'}[value.visibility]}。核准後才開放報名。</p>}
    {summary}
  </div>;
}

// A typed cover address shows in the preview only when the server would store it (the same https rule).
const typedCover=(value?:string|null)=>{if(!value)return null;const cover=normalizeShareUrl(value);return cover.ok?cover.url:null;};

function EventDraftPreview({value,banner,existingBanner}:{value:EventDraft;banner:File|null;existingBanner?:string|null}) {
  const [localBanner,setLocalBanner]=useState<string|null>(null);
  useEffect(()=>{
    if(!banner){setLocalBanner(null);return;}
    const url=URL.createObjectURL(banner);setLocalBanner(url);
    return()=>URL.revokeObjectURL(url);
  },[banner]);
  const hasTime=Number.isFinite(Date.parse(value.starts_at))&&(!value.ends_at||Number.isFinite(Date.parse(value.ends_at)));
  const visibility={workshop:'僅自由工坊會員可查看',guild:'僅指定公會成員可查看',referral:'活動頁公開，報名需要會員分享連結',open:'活動頁公開，所有人可查看'}[value.visibility];
  const image=localBanner??typedCover(value.source_cover_url)??existingBanner;
  return <details className="help-box"><summary>送出前預覽活動</summary><section className="stack" aria-label="活動送審預覽">
    <p className="field-hint">這份內容尚未公開。</p>
    {image&&<img referrerPolicy="no-referrer" className="experience-banner-image" src={image} alt="活動海報預覽"/>}
    <h4>{value.title.trim()||'尚未填寫活動名稱'}</h4>
    {value.help_need?.trim()&&<p className="multiline-text">需要幫手：{value.help_need}</p>}
    <p className="multiline-text">{value.description.trim()||'尚未填寫活動說明'}</p>
    <EventPrizeDraftPreview value={value.prize_details??[]}/>
    <dl className="experience-meta"><div><dt>參與範圍</dt><dd>{visibility}</dd></div><div><dt>報名方式</dt><dd>{value.registration_policy==='community_member'?'社群帳號登入後報名':'允許訪客（仍依參與範圍限制）'}</dd></div><div><dt>時間</dt><dd>{hasTime?formatEventTime(value.starts_at,value.ends_at):'尚未填寫'}</dd></div><div><dt>形式與場地</dt><dd>{modeLabel[value.mode]} · {value.location.trim()||'尚未填寫場地'}</dd></div><div><dt>人數上限</dt><dd>{value.capacity?`${value.capacity} 人`:'未設上限'}</dd></div></dl>
    {value.online_url&&<p className="multiline-text">{value.visibility==='referral'?'報名後的私人線上資訊（不放在公開活動頁）':'線上參與連結'}：{value.online_url}</p>}
  </section></details>;
}

type EventsPanelProps={deferred?:boolean;client:PortalClient;session:SessionPayload;locationHash:string;registerLeave:(guard:(()=>boolean)|null)=>void;onList:()=>void;participationEnabled?:boolean;renderMemberCards?:(eventId:string)=>ReactNode;renderMissions?:(eventId:string,onBlockedChange:(blocked:boolean)=>void)=>ReactNode};
export function EventsPanel(props:EventsPanelProps){
  // Drafts, selected files and in-flight commands belong to one account/session.
  const owner=useRef({client:props.client,generation:props.client.sessionGeneration,userId:props.session.user.user_id,key:0});
  if(owner.current.client!==props.client||owner.current.generation!==props.client.sessionGeneration||owner.current.userId!==props.session.user.user_id){
    owner.current={client:props.client,generation:props.client.sessionGeneration,userId:props.session.user.user_id,key:owner.current.key+1};
  }
  return <EventsPanelSession key={owner.current.key} {...props}/>;
}
function EventsPanelSession({deferred=false,client,session,locationHash,registerLeave,onList,participationEnabled=false,renderMemberCards,renderMissions}:EventsPanelProps) {
  const {t}=useLanguage();
  const saveOwner=useRef({active:true,generation:client.sessionGeneration,csrfToken:client.csrfToken});
  // Revoke the old owner during commit, before passive cleanup or ACK microtasks.
  useLayoutEffect(()=>{saveOwner.current.active=true;return()=>{saveOwner.current.active=false;};},[]);
  const isSaveOwner=()=>saveOwner.current.active&&saveOwner.current.generation===client.sessionGeneration&&saveOwner.current.csrfToken===client.csrfToken;
  const saveFlight=useRef(false);
  const [items,setItems]=useState<CommunityEvent[]>([]),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  // Initial calendar insertion can scroll the submit target between pointer events.
  // Later refreshes must still allow a new draft after a confirmed save.
  const [initialLoadPending,setInitialLoadPending]=useState(true);
  const loadRequest=useRef(0);
  const [photoTarget,setPhotoTarget]=useState<PrizePhotoTarget|null>(null),[photoState,setPhotoState]=useState<PrizePhotoWork>({pending:false,dirty:false,refreshing:false});
  const photoWork=useRef<PrizePhotoWork>({pending:false,dirty:false,refreshing:false}),photoTrigger=useRef<HTMLButtonElement|null>(null),photoLocation=useRef(locationHash),photoFloors=useRef(new Map<string,number>());
  const photoContext=useRef({target:photoTarget,location:locationHash});photoContext.current={target:photoTarget,location:locationHash};
  const photoReturnFocus=useRef<{owner:typeof saveOwner.current;location:string;trigger:HTMLButtonElement|null;source:Element|null}|null>(null);
  const photoListHeading=useRef<HTMLHeadingElement|null>(null),photoPageReturn=useRef<HTMLButtonElement|null>(null);
  useLayoutEffect(()=>{
    const request=photoReturnFocus.current;
    if(!request||photoTarget)return;
    photoReturnFocus.current=null;
    if(!isSaveOwner()||request.owner!==saveOwner.current||request.location!==locationHash||document.visibilityState==='hidden'||document.activeElement!==request.source&&document.activeElement!==document.body)return;
    // The editor may have discarded a draft or finished after the card moved.
    // Restore only after parent disabled states and the new DOM have committed.
    if(request.trigger?.isConnected&&!request.trigger.disabled)request.trigger.focus();
    else (photoPageReturn.current??photoListHeading.current)?.focus();
  },[photoTarget,locationHash]);
  const [photoReadRequired,setPhotoReadRequired]=useState(false),photoReadBarrier=useRef(false);
  const photoMutationBlocked=photoState.pending||photoState.dirty||photoState.refreshing||photoReadRequired;
  const photoLocked=()=>photoWork.current.pending||photoWork.current.dirty||photoWork.current.refreshing||photoReadBarrier.current;
  const onPhotoState=useCallback((value:PrizePhotoWork)=>{
    if(!saveOwner.current.active||saveOwner.current.generation!==client.sessionGeneration||saveOwner.current.csrfToken!==client.csrfToken)return;
    if(value.pending&&!photoWork.current.pending){loadRequest.current++;setLoading(false);}
    photoWork.current=value;setPhotoState(value);
  },[client]);
  const onPhotoConfirmed=useCallback((eventId:string,version:number)=>{
    if(!saveOwner.current.active||saveOwner.current.generation!==client.sessionGeneration)return;
    photoFloors.current.set(eventId,Math.max(photoFloors.current.get(eventId)??1,version));
    photoReadBarrier.current=true;setPhotoReadRequired(true);setLoadError('照片操作已確認，正在重新讀取目前活動。若未更新，請按「重試」。');
    loadRequest.current++;setLoading(false);
  },[client]);
  const onPhotoCurrent=useCallback((result:CommunityEvent)=>{
    if(!saveOwner.current.active||saveOwner.current.generation!==client.sessionGeneration)return;
    photoFloors.current.set(result.event_id,Math.max(photoFloors.current.get(result.event_id)??1,result.aggregate_version));
    photoReadBarrier.current=false;setPhotoReadRequired(false);
    loadRequest.current++;setLoading(false);setLoadError('');
    setItems(current=>current.some(item=>item.event_id===result.event_id)?current.map(item=>item.event_id===result.event_id&&item.aggregate_version<=result.aggregate_version?result:item):[result,...current]);
  },[client]);
  const createTrigger=useRef<HTMLButtonElement|null>(null),createForm=useRef<HTMLFormElement|null>(null),upcomingHeading=useRef<HTMLHeadingElement|null>(null),focusHelp=useRef(false);
  const [creating,setCreating]=useState(false),[draft,setDraft]=useState<EventDraft>(blankEvent);
  const draftBaseline=useRef(draft);
  useEffect(()=>{if(creating){const target=createForm.current?.querySelector<HTMLElement>(focusHelp.current?'[data-event-help-need]':'input');target?.focus();focusHelp.current=false;}},[creating]);
  const [editing,setEditing]=useState<string|null>(null),[editDraft,setEditDraft]=useState<EventDraft>(blankEvent);
  const editBaseline=useRef<{eventId:string;version:number;draft:EventDraft}|null>(null);
  function beginEdit(item:CommunityEvent){
    if(!eventPrizeDetailsSchema.safeParse((item.prize_details===undefined?[]:item.prize_details)).success||!validEventPrizePhotos(item.prize_photos===undefined?[]:item.prize_photos,item.event_id,item.prize_details??[])){setNotice('獎品資料無法確認，請重新讀取活動。草稿未被更改。');return;}
    const value=fromEvent(item);editBaseline.current={eventId:item.event_id,version:item.aggregate_version,draft:value};setEditing(item.event_id);setEditDraft(value);
  }
  const [bannerFile,setBannerFile]=useState<File|null>(null),[editBannerFile,setEditBannerFile]=useState<File|null>(null),[videoFile,setVideoFile]=useState<File|null>(null),[editVideoFile,setEditVideoFile]=useState<File|null>(null),[bannerError,setBannerError]=useState(''),[saving,setSaving]=useState(false);
  const [preparingBanner,setPreparingBanner]=useState(false),[mediaUnknown,setMediaUnknown]=useState(false);
  const mediaSave=useRef<MediaSave|null>(null);
  const bannerSelection=useRef(0);
  useEffect(()=>()=>{bannerSelection.current++;},[client,session.user.user_id]);
  function cancelBannerPreparation(){bannerSelection.current++;setPreparingBanner(false);setBannerError('');}
  const [guilds,setGuilds]=useState<Guild[]>([]),[bulletins,setBulletins]=useState<Bulletin[]|null>(null);
  const [bulletinLoading,setBulletinLoading]=useState(true),[bulletinError,setBulletinError]=useState(''),bulletinRequest=useRef(0);
  const reviewTrigger=useRef<HTMLButtonElement|null>(null);
  const [reviewing,setReviewing]=useState<string|null>(null),[reviewReason,setReviewReason]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    setNotice('');
  },[client,session.user.user_id,client.sessionGeneration,locationHash]);

  const [attendeesFor,setAttendeesFor]=useState<{event_id:string;title:string;locationHash:string}|null>(null),attendeesTrigger=useRef<HTMLButtonElement|null>(null);
  // Use the shell's accepted route, never an unaccepted browser hash.
  const currentAttendeesFor=attendeesFor?.locationHash===locationHash?attendeesFor:null;
  const [reports,setReports]=useState<Record<string,ReferralView>>({}),reportRequests=useRef<Record<string,number>>({});
  useEffect(()=>{reportRequests.current={};setReports({});},[client,session.user.user_id]);
  // Only the shell's accepted location may switch the editor. A rejected hash
  // or history change must not hide an unsaved draft before the shell restores it.
  const management=/^#events\/[0-9a-f-]{36}\/(?:manage|attendance|attendees|schedule|waitlist-policy)(?:\/[^?]*)?(?:\?.*)?$/.test(locationHash)||/[?&]edit=1(?:&|$)/.test(locationHash);
  const [manageSection,setManageSection]=useState(locationHash.includes('/attendance')?'attendance':'');
  const selectedId=/^#events\/([0-9a-f-]{36})(?:\/(?:manage|attendance|attendees|schedule|waitlist-policy)(?:\/[^?]*)?)?(?:\?.*)?$/.exec(locationHash)?.[1]??(!locationHash?/^\/events\/([0-9a-f-]{36})\/?$/.exec(window.location.pathname)?.[1]??null:null);
  // Invalidate a failed read at the first retry commit, before its effect runs.
  const [selectedAttempt,setSelectedAttempt]=useState(0);
  const [selectedRead,setSelectedRead]=useState<{client:PortalClient;generation:number;eventId:string;attempt:number;item:CommunityEvent|null;loading:boolean;failed:boolean}|null>(null);
  // A detail read belongs to its accepted route and transport owner, never the
  // next route while its own read is still pending or has failed.
  const currentSelectedRead=selectedRead?.client===client&&selectedRead.generation===client.sessionGeneration&&selectedRead.eventId===selectedId&&selectedRead.attempt===selectedAttempt?selectedRead:null;
  const selectedItem=currentSelectedRead?.item??null;
  const {mutate,busy,error,lastFailureUnknown}=useModuleMutation(client);
  const saveAttempt=useRef<EventSaveAttempt|null>(null);
  const reviewAttempt=useRef<{eventId:string;version:number;decision:'approve'|'reject';reason:string}|null>(null);
  const actionAttempt=useRef<EventActionAttempt|null>(null);
  const recoveringAction=lastFailureUnknown&&actionAttempt.current!==null;
  const recoveringSave=lastFailureUnknown&&saveAttempt.current!==null;
  const recoveringReview=lastFailureUnknown&&reviewAttempt.current!==null;
  // A lost response recovers the exact original command, including its version.
  // Known rejections allow the member to correct the draft before submitting.
  useEffect(()=>{if(!saving&&!busy&&!lastFailureUnknown){saveAttempt.current=null;reviewAttempt.current=null;actionAttempt.current=null;}},[saving,busy,lastFailureUnknown]);
  const original=items.find(item=>item.event_id===editing)??(selectedItem?.event_id===editing?selectedItem:null);
  const dirty=JSON.stringify(draft)!==JSON.stringify(draftBaseline.current)||Boolean(bannerFile||videoFile||editBannerFile||editVideoFile||preparingBanner)
    ||Boolean(editing&&(!original||JSON.stringify(editDraft)!==JSON.stringify(editBaseline.current?.draft)))
    ||Boolean(reviewing&&reviewReason.trim());
  function discardDrafts(){
    photoWork.current={pending:false,dirty:false,refreshing:false};setPhotoState(photoWork.current);setPhotoTarget(null);
    cancelBannerPreparation();const fresh=blankEvent();draftBaseline.current=fresh;setDraft(fresh);
    setCreating(false);setEditing(null);editBaseline.current=null;setBannerFile(null);setVideoFile(null);setEditBannerFile(null);setEditVideoFile(null);
    setReviewing(null);setReviewReason('');
  }
  const helperBlocked=useRef(false),missionBlocked=useRef(false),attendanceBlocked=useRef(false),attendanceScope=useRef<string|null>(null);
  const participationPending=useRef(new Set<()=>boolean>());
  const participationOwner=useRef({client,userId:session.user.user_id,generation:client.sessionGeneration,eventId:selectedId});
  if(participationOwner.current.client!==client||participationOwner.current.userId!==session.user.user_id||participationOwner.current.generation!==client.sessionGeneration||participationOwner.current.eventId!==selectedId){
    participationOwner.current={client,userId:session.user.user_id,generation:client.sessionGeneration,eventId:selectedId};
  }
  const owner=participationOwner.current;
  const registerParticipationPending=useCallback((isPending:()=>boolean)=>{
    const current=()=>participationOwner.current===owner&&client.sessionGeneration===owner.generation&&isPending();
    participationPending.current.add(current);
    // Remove this child only. Its cleanup cannot unlock a newer registration.
    return()=>{participationPending.current.delete(current);};
  },[client,owner]);
  const onAttendanceBlocked=useCallback((blocked:boolean)=>{attendanceBlocked.current=blocked;},[]);
  const onMissionBlocked=useCallback((blocked:boolean)=>{missionBlocked.current=blocked;},[]);
  const onHelperBlocked=useCallback((blocked:boolean)=>{helperBlocked.current=blocked;},[]);
  const leaveGuard=useRef<()=>boolean>(()=>true);
  leaveGuard.current=()=>{
    if(photoWork.current.pending){setNotice('獎品照片操作尚未確認，請先確認原照片操作後再離開。');return false;}
    if(photoWork.current.dirty&&!window.confirm('獎品照片尚未儲存。要捨棄照片預覽並離開嗎？'))return false;
    if([...participationPending.current].some(isPending=>isPending())){setNotice('候補或提醒操作尚未確認，請先重試原操作後再離開。');return false;}
    if(attendanceBlocked.current){setNotice('到場操作尚未確認，請先重試原操作後再離開。');return false;}
    if(missionBlocked.current){setNotice('小任務操作尚未確認，請先重試原操作後再離開。');return false;}
    if(helperBlocked.current){setNotice('幫忙操作尚未確認，請先重試原操作後再離開。');return false;}
    if(saving||busy){setNotice('正在處理活動，請等候完成後再離開。');return false;}
    if(mediaUnknown){setNotice('媒體保存結果尚未確認，請先確認原操作後再離開。');return false;}
    if(lastFailureUnknown){setNotice('尚未確認原操作的結果，請先重試原操作後再離開。');return false;}
    return !dirty||window.confirm('活動有尚未儲存的內容。要捨棄變更並離開嗎？');
  };
  const acceptedLocation=useRef(locationHash);
  useEffect(()=>{if(acceptedLocation.current!==locationHash){acceptedLocation.current=locationHash;setAttendeesFor(null);attendeesTrigger.current=null;discardDrafts();setManageSection(locationHash.includes('/attendance')?'attendance':'');}},[locationHash]);
  const unloading=useRef(false);unloading.current=dirty||saving||busy||preparingBanner||lastFailureUnknown||mediaUnknown;
  useEffect(()=>{
    registerLeave(()=>leaveGuard.current());
    const beforeUnload=(event:BeforeUnloadEvent)=>{if(unloading.current||photoWork.current.pending||photoWork.current.dirty||helperBlocked.current||missionBlocked.current||attendanceBlocked.current||[...participationPending.current].some(isPending=>isPending())){event.preventDefault();event.returnValue='';}};
    window.addEventListener('beforeunload',beforeUnload);
    return()=>{registerLeave(null);window.removeEventListener('beforeunload',beforeUnload);};
  },[registerLeave]);
  // The event list and guild directory still settle together: the directory
  // supplies membership restrictions for authoring and managing activities.
  const loadEvents=useCallback(async()=>{
    // A deferred detail owns only its single event read, including after mutations.
    if(deferred){setInitialLoadPending(false);setLoading(false);setSelectedAttempt(value=>value+1);return;}
    const token=++loadRequest.current,generation=client.sessionGeneration;
    const current=()=>loadRequest.current===token&&client.sessionGeneration===generation;
    setLoading(true);setLoadError('');
    try{const [events,directory]=await Promise.all([
      client.get<{items:CommunityEvent[]}>('/events'),client.get<{items:Guild[]}>('/guilds/directory?projection=memberships')]);
      if(!current())return;
      const stalePhoto=events.items.some(item=>item.aggregate_version<(photoFloors.current.get(item.event_id)??1));
      setItems(current=>events.items.map(item=>item.aggregate_version<(photoFloors.current.get(item.event_id)??1)?current.find(old=>old.event_id===item.event_id)??item:item));
      if(stalePhoto)setLoadError('活動照片有較新的版本，請重新讀取。');
      else if([...photoFloors.current].every(([id,version])=>events.items.some(item=>item.event_id===id&&item.aggregate_version>=version))){photoReadBarrier.current=false;setPhotoReadRequired(false);}
      setGuilds(directory.items);
    }catch(cause){if(current())setLoadError(cause instanceof Error?cause.message:'活動暫時無法載入。');}
    finally{if(current()){setLoading(false);setInitialLoadPending(false);}}
  },[client,deferred]);
  // Announcements are independently authorized display data, not an eligibility input.
  const loadBulletins=useCallback(async()=>{
    // A deferred member sees only the event detail, which has no announcement board.
    if(deferred)return;
    const owner=saveOwner.current,generation=client.sessionGeneration;
    const inScope=()=>saveOwner.current===owner&&owner.active&&owner.generation===generation&&client.sessionGeneration===generation&&owner.csrfToken===client.csrfToken;
    if(!inScope())return;
    const token=++bulletinRequest.current,current=()=>inScope()&&bulletinRequest.current===token;
    // Do not retain potentially restricted announcements across a failed authority refresh.
    setBulletins(null);setBulletinLoading(true);setBulletinError('');
    try{
      const announcements=requireItems<Bulletin>(await client.get<unknown>('/events/bulletins'),'活動公告');
      if(announcements.some(item=>!item||typeof item.bulletin_id!=='string'||typeof item.message!=='string'||typeof item.created_at!=='string'||!Number.isFinite(Date.parse(item.created_at))))throw new Error('活動公告回應格式不正確。');
      if(current())setBulletins(announcements);
    }catch(cause){if(current())setBulletinError(cause instanceof Error?cause.message:'活動公告暫時無法載入。');}
    finally{if(current())setBulletinLoading(false);}
  },[client,deferred]);
  // Mutation callers still await both refreshes; neither lane can overwrite the
  // other lane's error, readiness, data or version floors.
  const load=useCallback(async()=>{await Promise.all([loadEvents(),loadBulletins()]);},[loadEvents,loadBulletins]);
  useEffect(()=>{void load();return()=>{loadRequest.current++;bulletinRequest.current++;};},[load]);
  useEffect(()=>{
    // An opened event waits for the first list read. A listed event needs no detail read, and an
    // unlisted one gets a single read after it, not one at mount plus another when the list lands.
    if(!selectedId||initialLoadPending||items.some(item=>item.event_id===selectedId)){setSelectedRead(null);return;}
    let active=true;
    const owner={client,generation:client.sessionGeneration,eventId:selectedId,attempt:selectedAttempt};
    const current=()=>active&&client.sessionGeneration===owner.generation;
    setSelectedRead({...owner,item:null,loading:true,failed:false});
    void client.get<CommunityEvent>(`/events/${selectedId}`)
      .then(item=>{if(current())setSelectedRead({...owner,item:item?.event_id===selectedId?item:null,loading:false,failed:false});})
      .catch(cause=>{if(current())setSelectedRead({...owner,item:null,loading:false,failed:!(cause instanceof ApiError&&[401,403,404].includes(cause.status))});});
    return()=>{active=false;};
  },[client,client.sessionGeneration,initialLoadPending,items,selectedId,selectedAttempt]);
  useEffect(()=>{if(selectedId)referralCode(selectedId)},[selectedId]);
  const resumedEvent=useRef<string|null>(null);
  useEffect(()=>{
    const params=new URLSearchParams(locationHash.split('?')[1]??'');
    if(params.get('edit')!=='1'||!selectedId||resumedEvent.current===selectedId)return;
    const item=items.find(value=>value.event_id===selectedId);
    if(!item||item.organizer_ref!==session.user.user_id||!['pending','published'].includes(item.state)||Date.parse(item.starts_at)<=Date.now()||internExchange(item,guilds))return;
    resumedEvent.current=selectedId;cancelBannerPreparation();setEditBannerFile(null);setEditVideoFile(null);beginEdit(item);setCreating(false);
  },[locationHash,selectedId,items,guilds,session.user.user_id]);
  async function chooseBanner(file:File|null,editingFile=false){
    const token=++bannerSelection.current,generation=client.sessionGeneration;
    const current=()=>token===bannerSelection.current&&generation===client.sessionGeneration;
    const setFile=editingFile?setEditBannerFile:setBannerFile;
    setBannerError('');setPreparingBanner(Boolean(file));
    if(!file){setFile(null);return;}
    try{const prepared=await prepareSocialImage(file);if(current())setFile(prepared);}
    catch(cause){if(current())setBannerError(cause instanceof Error?cause.message:'圖片無法處理，活動草稿仍保留。');}
    finally{if(current())setPreparingBanner(false);}
  }
  function chooseVideo(file:File|null,editingFile=false){
    setBannerError('');
    if(file&&(!['video/mp4','video/webm'].includes(file.type)||file.size>20*1024*1024||file.size===0)){
      setBannerError('影片請選擇 20 MiB 以下的 MP4 或 WebM。');return;
    }
    if(editingFile)setEditVideoFile(file);else setVideoFile(file);
  }
  function publishEvent(result:CommunityEvent){
    // A read started before this confirmed write must not replace its version.
    loadRequest.current++;setLoading(false);setLoadError('');
    setItems(current=>current.some(item=>item.event_id===result.event_id)
      ?current.map(item=>item.event_id===result.event_id?result:item):[result,...current]);
  }
  async function finishMedia(pending:MediaSave):Promise<boolean>{
    if(!isSaveOwner())return false;
    try{
      for(const kind of ['banner','video'] as const){
        const file=pending[kind];if(!file)continue;
        pending.command??=await prepareEventMedia(client,pending.result,file,kind);
        if(!isSaveOwner())return false;
        const receipt=await sendEventMedia(client,pending.command);
        if(!isSaveOwner())return false;
        pending.result=currentMediaEvent(pending.result,receipt);
        pending[kind]=null;pending.command=null;pending.unknownCommand=null;
      }
    }catch(cause){
      if(!isSaveOwner())return false;
      // Uncertainty belongs to this exact dispatched upload, not the whole
      // banner/video pipeline. Local preparation/session refusals are not sends.
      const unknown=Boolean(pending.command&&(pending.unknownCommand===pending.command||cause instanceof ApiError&&cause.network));
      pending.unknownCommand=unknown?pending.command:null;
      mediaSave.current=unknown?pending:null;setMediaUnknown(unknown);
      publishEvent(pending.result);
      setBannerError(unknown?'媒體保存結果尚未確認，請先確認原操作。':cause instanceof Error?cause.message:'媒體未能保存，請重試。');
      setCreating(false);beginEdit(pending.result);
      setBannerFile(null);setVideoFile(null);setEditBannerFile(pending.banner);setEditVideoFile(pending.video);
      // Unknown outcomes reconcile the exact command before any further write.
      if(!unknown)void load();
      return unknown;
    }
    if(!isSaveOwner())return false;
    mediaSave.current=null;setMediaUnknown(false);publishEvent(pending.result);
    discardDrafts();setNotice(pending.editing?(pending.result.state==='pending'?'活動已更新，仍待審核。':'活動已更新。'):'活動已發布。');
    announceInboxChange();window.dispatchEvent(new Event('freedom-world-facts-updated'));void load();
    return false;
  }
  async function reconcileMedia(){
    if(!isSaveOwner()||saveFlight.current)return;
    const pending=mediaSave.current;if(!pending?.command)return;
    saveFlight.current=true;
    setSaving(true);setBannerError('');
    try{
      // If this read fails, keep the command and lock. The member can retry
      // reconciliation without issuing metadata or a different upload command.
      pending.result=await readEventMedia(client,pending.command);
      if(!isSaveOwner())return;
      publishEvent(pending.result);
      await finishMedia(pending);
    }catch(cause){if(isSaveOwner())setBannerError('尚未確認媒體保存結果，請重試確認保存。');}
    finally{saveFlight.current=false;if(isSaveOwner())setSaving(false);}
  }
  async function save(event:FormEvent) {
    event.preventDefault();if(photoLocked()||actionAttempt.current||reviewAttempt.current||!isSaveOwner()||saveFlight.current||saving||busy||mediaUnknown||preparingBanner||bannerError)return;
    if(lastFailureUnknown&&!saveAttempt.current){setNotice('尚未確認原操作的結果，請先重試原操作。');return;}
    const current=original;
    if(!saveAttempt.current&&current&&(!eventPrizeDetailsSchema.safeParse(current.prize_details===undefined?[]:current.prize_details).success||!validEventPrizePhotos(current.prize_photos===undefined?[]:current.prize_photos,current.event_id,current.prize_details??[]))){setNotice('獎品資料無法確認，請重新讀取活動。草稿未被更改。');return;}
    if(!saveAttempt.current&&editing&&(!current||editBaseline.current?.eventId!==editing||current.aggregate_version!==editBaseline.current.version)){setNotice('活動已有較新的版本。這份草稿仍保留，請先複製需要的內容，再返回並重新開啟編輯。');return;}
    if(!saveAttempt.current&&current){
      const retained=new Set(eventPrizePayload(editDraft.prize_details??[]).map(prize=>prize.prize_id));
      const removed=(current.prize_photos===undefined?[]:current.prize_photos).filter(photo=>!retained.has(photo.prize_id));
      if(removed.length&&!window.confirm(`這次儲存會移除 ${removed.length} 項獎品及其已保存照片。確定儲存嗎？取消不會更改活動。`))return;
    }
    let attempt=saveAttempt.current;
    // Validate local date conversion before acquiring either pending-save lock.
    try{attempt??={...(current
      ?{path:`/events/${current.event_id}/update`,body:eventPayload(editDraft),version:editBaseline.current!.version,editing:true}
      :{path:'/events',body:eventPayload(draft),editing:false}),eventId:current?.event_id??null,organizerId:session.user.user_id,helpNeed:current?.help_need??null,registrationPolicy:current?.registration_policy,state:current?.state??'published',prizes:eventPrizePayload((current?editDraft:draft).prize_details??eventPrizeDrafts(current?.prize_details??[])),
      banner:current?editBannerFile:bannerFile,video:current?editVideoFile:videoFile};}
    catch{setNotice('請確認開始與結束時間，年份須為四位數。活動內容仍保留。');return;}
    saveFlight.current=true;setSaving(true);setNotice('');saveAttempt.current=attempt;
    try{
      const saved=await mutate<CommunityEvent>(attempt.path,attempt.body,attempt.version,value=>eventSaveReceipt(value,attempt));
      if(!saved||!isSaveOwner())return;
      saveAttempt.current=null;
      const pending:MediaSave={result:saved,banner:attempt.banner,video:attempt.video,editing:attempt.editing,command:null,unknownCommand:null};
      // Only an explicit retry may read back and replay an uncertain upload.
      await finishMedia(pending);
    }finally{saveFlight.current=false;if(isSaveOwner())setSaving(false);}
  }
  async function removeBanner(item:CommunityEvent){
    if(photoLocked()||actionAttempt.current||reviewAttempt.current||saveAttempt.current||saving||busy||recoveringSave||recoveringReview||recoveringAction||mediaUnknown){setNotice('請先完成或重試原活動儲存操作。');return;}
    setBannerError('');setSaving(true);
    try{await client.post(`/events/${item.event_id}/banner/remove`,{},{ifMatch:item.aggregate_version});await load();setNotice('Banner 已移除。');}
    catch(cause){setBannerError(cause instanceof Error?cause.message:'Banner 未能移除。');}
    finally{setSaving(false);}
  }
  async function removeVideo(item:CommunityEvent){
    if(photoLocked()||actionAttempt.current||reviewAttempt.current||saveAttempt.current||saving||busy||recoveringSave||recoveringReview||recoveringAction||mediaUnknown){setNotice('請先完成或重試原活動儲存操作。');return;}
    setBannerError('');setSaving(true);
    try{await client.post(`/events/${item.event_id}/video/remove`,{},{ifMatch:item.aggregate_version});await load();setNotice('影片已移除。');}
    catch(cause){setBannerError(cause instanceof Error?cause.message:'影片未能移除。');}
    finally{setSaving(false);}
  }
  async function sendEventAction(attempt:EventActionAttempt){
    if(photoLocked()||saving||busy||recoveringSave||recoveringReview||mediaUnknown)return;
    const result=await mutate<CommunityEvent>(attempt.path,attempt.body,attempt.version,value=>{
      const receipt=value as Partial<CommunityEvent>|null;
      if(!receipt||receipt.event_id!==attempt.eventId||!Number.isSafeInteger(receipt.aggregate_version)||Number(receipt.aggregate_version)<1
        ||(attempt.kind==='cancel'?(receipt.state!=='cancelled'||Number(receipt.aggregate_version)<=attempt.version!):receipt.my_rsvp!==(attempt.body.going?'going':'cancelled')))throw new Error('活動操作結果尚未確認。');
      return receipt as CommunityEvent;
    });
    if(result){actionAttempt.current=null;setNotice('原活動操作已確認，正在重新讀取目前狀態。');await load();}
  }
  async function action(item:CommunityEvent,kind:'cancel'|'rsvp',going=false) {
    if(photoLocked()||actionAttempt.current||reviewAttempt.current||saveAttempt.current||saving||busy||lastFailureUnknown||mediaUnknown){setNotice('請先完成或重試原活動操作。');return;}
    setNotice('');
    const code=kind==='rsvp'&&going?referralCode(item.event_id):null;
    if(kind==='rsvp'&&going&&item.visibility==='referral'&&!code){setNotice('請從會員分享的活動連結進入，才能報名這場活動。');return;}
    const attempt:EventActionAttempt={eventId:item.event_id,path:`/events/${item.event_id}/${kind}`,kind,body:kind==='cancel'?{}:{going,referral_code:code},version:kind==='cancel'?item.aggregate_version:undefined};
    actionAttempt.current=attempt;await sendEventAction(attempt);
  }
  async function review(item:CommunityEvent,decision:'approve'|'reject'){
    if(photoLocked()||actionAttempt.current||saveAttempt.current||saving||busy||recoveringSave||recoveringAction||mediaUnknown){setNotice('請先完成或重試原活動儲存操作。');return;}
    const frozen=reviewAttempt.current;
    if(lastFailureUnknown&&!frozen){setNotice('請先重試原操作。');return;}
    if(frozen&&(frozen.eventId!==item.event_id||frozen.decision!==decision)){setNotice('請先重試原審核，不要改送另一個決定。');return;}
    const reason=frozen?.reason??reviewReason.trim();if(!reason){setNotice('請填寫審核理由。');return;}
    const attempt=frozen??{eventId:item.event_id,version:item.aggregate_version,decision,reason};reviewAttempt.current=attempt;
    const result=await mutate<CommunityEvent>(`/events/${attempt.eventId}/review`,{decision:attempt.decision,reason:attempt.reason},attempt.version,value=>{
      const receipt=value as Partial<CommunityEvent>|null;
      if(!receipt||receipt.event_id!==attempt.eventId||!Number.isSafeInteger(receipt.aggregate_version)||receipt.aggregate_version!==attempt.version+1||receipt.state!==(attempt.decision==='approve'?'published':'rejected'))throw new Error('審核結果尚未確認。');
      return receipt as CommunityEvent;
    });
    if(result){reviewAttempt.current=null;setReviewing(null);setReviewReason('');setNotice('原審核已確認，活動目前狀態以下方最新資料為準。');announceInboxChange();window.dispatchEvent(new Event('freedom-world-facts-updated'));await load();}
  }
  async function report(item:CommunityEvent,offset=0){
    const id=item.event_id,token=(reportRequests.current[id]??0)+1,generation=client.sessionGeneration;
    reportRequests.current[id]=token;
    setReports(current=>{const previous=current[id]??{items:[],total:0,next_offset:null};return {...current,[id]:{...previous,loading:true,error:'',request_offset:offset}}});
    try{
      const page=await client.get<ReferralPage>(`/events/${id}/referrals?limit=20&offset=${offset}`);
      if(reportRequests.current[id]!==token||client.sessionGeneration!==generation)return;
      setReports(current=>{const previous=current[id]?.items??[];return {...current,[id]:{...page,items:offset?[...previous,...page.items]:page.items,loading:false,error:'',request_offset:offset}}});
    }catch(cause){
      if(reportRequests.current[id]!==token||client.sessionGeneration!==generation)return;
      setReports(current=>{const previous=current[id]??{items:[],total:0,next_offset:null};return {...current,[id]:{...previous,loading:false,error:cause instanceof Error?cause.message:'分享統計暫時無法讀取。',request_offset:offset}}});
    }
  }
  function openCreate(help=false){
    if(!leaveGuard.current())return;
    discardDrafts();focusHelp.current=help;setCreating(true);
    // Already-open forms do not trigger the effect again.
    if(creating)createForm.current?.querySelector<HTMLElement>(help?'[data-event-help-need]':'input')?.focus();
  }
  function closeCreate(){if(leaveGuard.current()){discardDrafts();createTrigger.current?.focus();}}
  const upcoming=items.filter(item=>item.state==='published'&&Date.parse(item.ends_at)>Date.now());
  const pending=items.filter(item=>item.state==='pending');
  const endedPublished=[...items.filter(item=>item.state==='published'&&Date.parse(item.ends_at)<=Date.now())].sort((a,b)=>Date.parse(b.starts_at)-Date.parse(a.starts_at)||a.event_id.localeCompare(b.event_id));
  const closed=items.filter(item=>item.state==='rejected'||item.state==='cancelled');
  const calendarEvents=items.filter(item=>item.state==='published');
  const render=(item:CommunityEvent)=>{
    const started=Date.parse(item.starts_at)<=Date.now(),ended=item.state==='published'&&Date.parse(item.ends_at)<=Date.now(),mine=item.organizer_ref===session.user.user_id;
    const exchangeBlocked=internExchange(item,guilds);
    const canJoin=item.state==='published'&&!started;
    const missingReferral=item.visibility==='referral'&&!referralCode(item.event_id,false);
    const referral=reports[item.event_id];
    const statusLabel=item.state==='pending'?'待審核':item.state==='rejected'?'未通過審核':item.state==='cancelled'?'已取消':ended?'已結束':started?'進行中':'開放報名';
    const cardState=item.state==='pending'?'審核中':item.state==='rejected'?'未通過審核':item.state==='cancelled'?'已取消':ended?'已結束':started?'進行中':item.my_rsvp==='going'?'已報名':item.capacity!==null&&item.attending_count>=item.capacity?'名額已滿':null;
    const link=participationUrl(item.location),onlineLink=participationUrl(item.online_url??'');
    const helpers=!deferred&&selectedId===item.event_id&&item.help_need&&(item.state==='published'||item.state==='cancelled')&&<EventHelpers key={`${session.user.user_id}:${client.sessionGeneration}:${item.event_id}`} client={client} eventId={item.event_id} userId={session.user.user_id} isOrganizer={mine} referralCode={referralCode(item.event_id)} onBlockedChange={onHelperBlocked}/>;
    return <article className={ended?'card experience-card experience-card-ended':'card experience-card'} key={item.event_id}>
      <div className="experience-card-head"><div><span className="experience-kicker">{kindLabel[item.event_kind]??'其他活動'} · {modeLabel[item.mode]} · {item.visibility==='guild'?'公會內部 · ':item.visibility==='workshop'?'工坊會員 · ':item.visibility==='referral'?'推薦連結公開 · ':'完全公開 · '}{statusLabel}</span><h3>{item.title}{ended&&<span className="event-ended-badge">已結束</span>}</h3></div>{item.state==='published'&&<span className="experience-count">{item.attending_count}{item.capacity===null?' 人報名':` / ${item.capacity} 人`}</span>}</div>
      {management&&mine&&<>
        {!editing&&manageSection===''&&((!started&&['pending','published'].includes(item.state)&&!exchangeBlocked)||started)&&<div className="experience-actions">
          {!started&&['pending','published'].includes(item.state)&&!exchangeBlocked&&<button type="button" className="btn btn-primary" disabled={photoMutationBlocked||busy||saving||mediaUnknown||!eventPrizeDetailsSchema.safeParse(item.prize_details===undefined?[]:item.prize_details).success} onClick={()=>{if(leaveGuard.current())beginEdit(item);}}>編輯活動</button>}
          {started&&<button type="button" className="btn btn-primary" onClick={()=>setManageSection('attendance')}>報到</button>}
        </div>}
        {manageSection==='cancel'&&<div className="stack"><p>取消後會通知已報名者。</p><button type="button" className="btn btn-secondary btn-danger" disabled={busy} onClick={()=>{void action(item,'cancel');setManageSection('');}}>確認取消活動</button><button type="button" className="btn btn-ghost btn-small" onClick={()=>setManageSection('')}>返回</button></div>}
        {manageSection==='announcement'&&<EventAnnouncement key={`${item.event_id}:${client.sessionGeneration}`} client={client} event={item} registerPending={registerParticipationPending} onChanged={()=>void load()} onClose={()=>setManageSection('')}/>}
        {manageSection===''&&<details className="event-form-options"><summary>更多</summary>
          {!editing&&<div className="experience-actions">
            <button type="button" className="btn btn-ghost btn-small" onClick={event=>{attendeesTrigger.current=event.currentTarget;setAttendeesFor({event_id:item.event_id,title:item.title,locationHash});}}>報名名單</button>
            {item.state==='published'&&<button type="button" className="btn btn-ghost btn-small" onClick={()=>setManageSection('announcement')}>通知參加者</button>}
            {['pending','published'].includes(item.state)&&<button type="button" className="btn btn-ghost btn-small" disabled={photoMutationBlocked||busy||saving||mediaUnknown} onClick={()=>{if(!photoLocked())setManageSection('cancel');}}>取消活動</button>}
          </div>}
          {participationEnabled&&item.state==='published'&&!started&&!exchangeBlocked&&<EventParticipationOrganizer client={client} session={session} event={item} onChanged={()=>void load()}/>}
<EventPrizeDetails value={item.prize_details} eventId={item.event_id} photos={item.prize_photos} renderPhotoAction={management&&mine&&['pending','published'].includes(item.state)&&!started&&!exchangeBlocked?prize=><button type="button" className="btn btn-ghost btn-small" disabled={photoMutationBlocked||busy||saving||saveFlight.current||lastFailureUnknown||mediaUnknown||Boolean(editing)||creating||Boolean(reviewing)||!validEventPrizePhotos(item.prize_photos===undefined?[]:item.prize_photos,item.event_id,item.prize_details??[])} onClick={e=>{if(!isSaveOwner()||saveFlight.current||saving||busy||lastFailureUnknown||mediaUnknown||editing||creating||reviewing||photoLocked()||!leaveGuard.current())return;discardDrafts();photoTrigger.current=e.currentTarget;photoLocation.current=locationHash;setPhotoTarget({event:item,prize});}}>{`管理 ${prize.name} 的照片`}</button>:undefined}/>
          <button type="button" className="btn btn-ghost btn-small" onClick={()=>void report(item)}>分享報名統計</button>
      {referral&&<div className="event-referral-report"><h4>依分享會員統計報名</h4>{referral.error&&<div className="banner banner-error" role="alert">{referral.error}<button type="button" className="btn btn-ghost" onClick={()=>void report(item,referral.request_offset)}>重試</button></div>}{referral.items.length?<ul>{referral.items.map(row=><li key={row.user_id}>{row.member_name}：點擊 {row.clicks}・報名 {row.registrations} 人</li>)}</ul>:!referral.loading&&!referral.error?<p>尚無分享報名紀錄。</p>:null}{referral.loading&&<p role="status">正在讀取分享統計…</p>}{referral.items.length>0&&<p className="field-hint">目前顯示 {referral.items.length} / {referral.total} 位分享會員。</p>}{referral.next_offset!==null&&!referral.loading&&!referral.error&&<button type="button" className="btn btn-ghost" onClick={()=>void report(item,referral.next_offset!)}>載入更多</button>}</div>}
        </details>}
      </>}
      {management&&mine&&helpers}
      {!management&&<>
      {!deferred&&(item.source_cover_url||item.banner_url)&&<img loading={selectedId===item.event_id?'eager':'lazy'} referrerPolicy="no-referrer" className="experience-banner-image" src={item.source_cover_url??item.banner_url!} alt="活動海報" width={item.banner_orientation==='portrait'?900:1200} height={item.banner_orientation==='portrait'?1200:675}/>}
      {!deferred&&item.video_url&&<video className="experience-video" controls preload="metadata" aria-label={`${item.title} 的活動影片`}><source src={item.video_url} type={item.video_mime??undefined}/></video>}
      {item.topic&&<p>主題：{item.topic}</p>}<p className="multiline-text">{item.description}</p>{!deferred&&<EventPrizeDetails value={item.prize_details} eventId={item.event_id} photos={item.prize_photos} renderPhotoAction={management&&mine&&['pending','published'].includes(item.state)&&!started&&!exchangeBlocked?prize=><button type="button" className="btn btn-ghost btn-small" disabled={photoMutationBlocked||busy||saving||saveFlight.current||lastFailureUnknown||mediaUnknown||Boolean(editing)||creating||Boolean(reviewing)||!validEventPrizePhotos(item.prize_photos===undefined?[]:item.prize_photos,item.event_id,item.prize_details??[])} onClick={e=>{if(!isSaveOwner()||saveFlight.current||saving||busy||lastFailureUnknown||mediaUnknown||editing||creating||reviewing||photoLocked()||!leaveGuard.current())return;discardDrafts();photoTrigger.current=e.currentTarget;photoLocation.current=locationHash;setPhotoTarget({event:item,prize});}}>{`管理 ${prize.name} 的照片`}</button>:undefined}/>}<dl className="experience-meta"><div><dt>時間</dt><dd>{formatEventTime(item.starts_at,item.ends_at)}</dd></div><div><dt>地點</dt><dd>{link?<a href={link} target="_blank" rel="noopener noreferrer">開啟參與連結 ↗</a>:item.location}</dd></div>{onlineLink&&<div><dt>線上參與</dt><dd><a href={onlineLink} target="_blank" rel="noopener noreferrer">開啟線上連結 ↗</a></dd></div>}<div><dt>發佈者</dt><dd>{item.organizer_name}（會員活動）</dd></div></dl>
      {canJoin&&item.my_rsvp!=='going'&&missingReferral&&<p className="banner banner-info">這場活動須從會員分享的連結報名，請向分享者取得連結。登入不會取代分享碼。</p>}
      {item.registration_policy==='community_member'&&<p className="field-hint">報名方式：使用本社群帳號報名。</p>}
      {item.help_need&&(selectedId!==item.event_id?<span className="pill">徵求幫手</span>:<div className="event-help-need"><h4>這場活動需要幫手</h4><p className="multiline-text">{item.help_need}</p></div>)}
      {item.state==='rejected'&&item.review_reason&&<p className="banner banner-info">審核理由：<span className="multiline-text">{item.review_reason}</span></p>}
      {exchangeBlocked&&<p className="field-hint">{INTERN_WRITE}</p>}
      <div className="experience-actions">{selectedId!==item.event_id?<><a className="btn btn-secondary" href={'#explore/events/'+item.event_id}>{cardState?'查看活動':'查看並報名'}</a>{cardState&&<span className="field-hint">{cardState}</span>}</>:canJoin&&<button type="button" className={item.my_rsvp==='going'?'btn btn-secondary btn-danger':'btn btn-primary'} disabled={photoMutationBlocked||busy||saving||recoveringSave||recoveringReview||recoveringAction||mediaUnknown||(item.my_rsvp!=='going'&&(missingReferral||item.capacity!==null&&item.attending_count>=item.capacity))} onClick={()=>void action(item,'rsvp',item.my_rsvp!=='going')}>{item.my_rsvp==='going'?'取消報名':item.capacity!==null&&item.attending_count>=item.capacity?'名額已滿':'我要參加'}</button>}{!deferred&&<>{selectedId===item.event_id&&item.state==='published'&&<a className="btn btn-ghost" href={`/events/${item.event_id}`}>活動專頁</a>}{item.state==='published'&&!ended&&<ShareButton title={item.title} fallbackUrl={`/events/${item.event_id}`} makeLink={promotionLink(client,'event',item.event_id)} label="分享活動" disabled={photoMutationBlocked||saving||busy||recoveringReview||recoveringAction||mediaUnknown}/>}{mine&&<a className="btn btn-ghost btn-small" href={`#explore/events/${item.event_id}/manage`}>管理活動</a>}{item.can_review&&<button type="button" className="btn btn-secondary" disabled={photoMutationBlocked||busy||saving||recoveringSave||recoveringReview||recoveringAction||mediaUnknown} onClick={event=>{if(!leaveGuard.current())return;discardDrafts();reviewTrigger.current=event.currentTarget;setReviewing(item.event_id);setReviewReason('');}}>審核活動</button>}</>}</div>

      {helpers}
      {selectedId===item.event_id&&item.state==='published'&&item.mode!=='online'&&renderMemberCards?.(item.event_id)}
      {participationEnabled&&selectedId===item.event_id&&<EventParticipation allowReminders={!deferred} client={client} session={session} eventId={item.event_id} eventVersion={item.aggregate_version} rsvpState={item.my_rsvp} referralCode={referralCode(item.event_id)} onChanged={()=>void load()} registerPendingCommand={registerParticipationPending}/>}
      </>}
      {editing===item.event_id&&<form className="experience-editor" onSubmit={e=>void save(e)}><button type="button" className="btn btn-ghost btn-small" onClick={event=>{attendeesTrigger.current=event.currentTarget;setAttendeesFor({event_id:item.event_id,title:item.title,locationHash});}}>報名名單</button><EventFields progressive value={editDraft} onChange={setEditDraft} guilds={guilds} guildLocked registrationLocked={item.state==='published'} disabled={photoMutationBlocked||saving||busy||lastFailureUnknown||mediaUnknown}/>{internExchange(editDraft,guilds)&&<p className="field-hint">{INTERN_WRITE}</p>}{item.state==='pending'&&<details className="event-form-options"><summary>加上海報或影片（選填）</summary><div className="experience-fields"><label className="field">活動海報（選填）<input type="file" accept="image/jpeg,image/png,image/webp" disabled={photoMutationBlocked||saving||busy||recoveringSave||recoveringReview||recoveringAction||mediaUnknown||internExchange(editDraft,guilds)} onChange={e=>void chooseBanner(e.target.files?.[0]??null,true)}/><small>直式、橫式皆可；JPEG、PNG 或 WebP，20 MB 內會自動調整大小。{editBannerFile?` 已選擇 ${editBannerFile.name}`:''}</small></label>{preparingBanner&&<p className="field-hint" role="status">正在處理圖片…</p>}<label className="field">活動影片（選填）<input type="file" accept="video/mp4,video/webm" disabled={photoMutationBlocked||saving||busy||recoveringSave||recoveringReview||recoveringAction||mediaUnknown||internExchange(editDraft,guilds)} onChange={e=>chooseVideo(e.target.files?.[0]??null,true)}/><small>MP4 或 WebM，20 MiB 以下。{editVideoFile?` 已選擇 ${editVideoFile.name}`:''}</small></label></div></details>}<label className="field">封面網址（選填）<input disabled={photoMutationBlocked||saving||busy||lastFailureUnknown||mediaUnknown} type="url" maxLength={2048} value={editDraft.source_cover_url??''} onChange={e=>setEditDraft({...editDraft,source_cover_url:e.target.value||null})}/></label><EventDraftPreview value={editDraft} banner={editBannerFile} existingBanner={item.banner_url}/><div className="experience-actions"><button className="btn btn-primary" disabled={photoMutationBlocked||busy||saving||mediaUnknown||preparingBanner||Boolean(bannerError)||internExchange(editDraft,guilds)}>儲存修改</button>{mediaUnknown?<button type="button" className="btn btn-ghost" disabled={photoMutationBlocked||saving||busy} onClick={()=>void reconcileMedia()}>重試確認保存</button>:bannerError&&(editBannerFile||editVideoFile)&&<button type="button" className="btn btn-ghost" onClick={()=>setBannerError('')}>重試保存</button>}{item.state==='pending'&&item.banner_url&&<button type="button" className="btn btn-ghost" disabled={photoMutationBlocked||saving||busy||recoveringSave||recoveringReview||recoveringAction||mediaUnknown||internExchange(editDraft,guilds)} onClick={()=>void removeBanner(item)}>移除海報</button>}{item.state==='pending'&&item.video_url&&<button type="button" className="btn btn-ghost" disabled={photoMutationBlocked||saving||busy||recoveringSave||recoveringReview||recoveringAction||mediaUnknown||internExchange(editDraft,guilds)} onClick={()=>void removeVideo(item)}>移除影片</button>}<button type="button" className="btn btn-ghost" disabled={saving} onClick={()=>{if(leaveGuard.current())discardDrafts();}}>返回</button></div></form>}
      {reviewing===item.event_id&&<div className="experience-editor"><label className="field">審核理由<textarea disabled={photoMutationBlocked||busy||saving||lastFailureUnknown||mediaUnknown} required minLength={1} maxLength={500} value={reviewReason} onChange={e=>setReviewReason(e.target.value)}/></label><div className="experience-actions">{recoveringReview&&<button type="button" className="btn btn-primary" disabled={photoMutationBlocked||busy||saving} onClick={()=>{const attempt=reviewAttempt.current;if(attempt)void review(item,attempt.decision);}}>重試原審核</button>}<button type="button" className="btn btn-secondary" disabled={photoMutationBlocked||busy||saving||lastFailureUnknown||mediaUnknown||!reviewReason.trim()} onClick={()=>void review(item,'approve')}>核准並公告</button><button type="button" className="btn btn-secondary" disabled={photoMutationBlocked||busy||saving||lastFailureUnknown||mediaUnknown||!reviewReason.trim()} onClick={()=>void review(item,'reject')}>退回</button><button type="button" className="btn btn-ghost" onClick={()=>{if(leaveGuard.current()){setReviewing(null);setReviewReason('');reviewTrigger.current?.focus();}}}>返回</button></div></div>}
    </article>;
  };
  const actionRecovery=recoveringAction&&<div className="banner banner-info" role="status"><p>原報名或取消操作還沒確認，請勿再送出另一個活動操作。</p><button type="button" className="btn btn-ghost" disabled={photoMutationBlocked||busy||saving} onClick={()=>{if(actionAttempt.current)void sendEventAction(actionAttempt.current);}}>重試原活動操作</button></div>;
  const photoEditor=photoTarget&&photoLocation.current===locationHash&&<EventPrizePhotoEditor client={client} userId={session.user.user_id} target={photoTarget} onState={onPhotoState} onConfirmed={onPhotoConfirmed} onCurrent={onPhotoCurrent} onClose={()=>{if(!isSaveOwner()||photoContext.current.target!==photoTarget||photoContext.current.location!==locationHash)return;const source=document.activeElement;photoReturnFocus.current=source===document.body||source?.closest('.event-prize-photo-editor')?{owner:saveOwner.current,location:locationHash,trigger:photoTrigger.current,source}:null;photoWork.current={pending:false,dirty:false,refreshing:false};setPhotoState(photoWork.current);setPhotoTarget(null);}}/>;
  const detailRecovery=currentSelectedRead?.failed&&<div role="alert" className="banner banner-error">活動暫時無法載入，請重新讀取。<button type="button" className="btn btn-ghost" onClick={()=>setSelectedAttempt(attempt=>attempt+1)}>重新讀取活動</button></div>;
  const selected=selectedId&&(items.find(item=>item.event_id===selectedId)??selectedItem);
  if(attendanceScope.current!==selectedId)attendanceScope.current=null;
  if(selected&&selected.organizer_ref===session.user.user_id)attendanceScope.current=selectedId;
  if(deferred)return <section className="experience-panel event-flow stack" aria-label="活動專頁">
    {selected?render(selected):!currentSelectedRead||currentSelectedRead.loading?<p role="status">正在載入活動…</p>
      :<div role="alert">{t('auth.unavailableObject')} <button className="btn btn-secondary btn-small" onClick={()=>void load()}>{t('auth.reloadObject')}</button></div>}
    {actionRecovery}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
  </section>;
  if(selectedId)return <section className="experience-panel event-flow stack" aria-label={management?"管理活動":"活動專頁"}>{!management&&<AgentHandoff screen="events" task="協助我參加這場活動" resourceId={selectedId} features={participationEnabled?['FREEDOM_EVENT_PARTICIPATION_ENABLED']:[]}/>}<div className="experience-actions"><button className="btn btn-ghost" type="button" ref={photoPageReturn} onClick={onList}>返回活動列表與行事曆</button>{management&&<a className="btn btn-ghost" href={'/events/'+selectedId}>活動專頁</a>}</div>{selected?(management&&selected.organizer_ref!==session.user.user_id?<p>只有主辦者可管理活動。</p>:render(selected)):detailRecovery||<p role="status">{loading||!currentSelectedRead||currentSelectedRead.loading?'正在載入活動…':'找不到這場活動，或目前無法查看。'}</p>}{management&&manageSection==='attendance'&&attendanceScope.current===selectedId&&<><EventAttendance client={client} eventId={selectedId} userId={session.user.user_id} canView={Boolean(selected&&selected.organizer_ref===session.user.user_id)} onBlockedChange={onAttendanceBlocked}/><button type="button" className="btn btn-ghost btn-small" onClick={()=>{if(leaveGuard.current())setManageSection('');}}>返回</button></>}{!management&&renderMissions?.(selectedId,onMissionBlocked)}<EventAttendees key={locationHash} client={client} event={currentAttendeesFor} onClose={()=>{setAttendeesFor(null);attendeesTrigger.current?.focus();attendeesTrigger.current=null;}}/>{photoEditor}{loadError&&<div role="alert" className="banner banner-error">{loadError}<button className="btn btn-ghost" onClick={()=>void load()}>重試</button></div>}{actionRecovery}{notice&&<p role="status" className="banner banner-info">{notice}</p>}{error&&<p role="alert" className="banner banner-error">{error}</p>}{bannerError&&<p role="alert" className="banner banner-error">{bannerError}</p>}</section>;
  return <section className="experience-panel event-flow stack" aria-label="活動發佈區">
    <AgentHandoff screen="events" task="協助我查看、分享或報名活動" features={participationEnabled?['FREEDOM_EVENT_PARTICIPATION_ENABLED']:[]}/>
    <EventAttendees key={locationHash} client={client} event={currentAttendeesFor} onClose={()=>{setAttendeesFor(null);attendeesTrigger.current?.focus();attendeesTrigger.current=null;}}/>
    <div className="experience-intro"><div><h2 ref={photoListHeading} tabIndex={-1}>一起參加活動，也可以自己辦。</h2><p>選一場活動報名，或填好時間、地點，送出你的活動。發布後即可報名。</p></div>{!creating&&<button type="button" className="btn btn-primary" ref={createTrigger} data-guide-anchor="events:submit-event" disabled={photoMutationBlocked||initialLoadPending||saving||mediaUnknown} onClick={()=>openCreate()}>辦活動</button>}</div>
    <nav className="event-jobs" aria-label="你想做什麼"><button type="button" className="btn btn-ghost" disabled={initialLoadPending} onClick={()=>{upcomingHeading.current?.scrollIntoView({block:'start'});upcomingHeading.current?.focus();}}>報名參加</button>{!creating&&<button type="button" className="btn btn-ghost" disabled={photoMutationBlocked||initialLoadPending||saving||mediaUnknown} onClick={()=>openCreate(true)}>找幫手</button>}<p className="field-hint">找幫手：填寫活動與協助需求，發布後讓夥伴申請。</p></nav>
    {creating&&<form ref={createForm} className="card experience-editor" onSubmit={e=>void save(e)}><h3>辦一場活動</h3><p className="field-hint">填好名稱、時間和地點即可發布。其他設定可展開選填。</p><EventFields progressive value={draft} onChange={setDraft} guilds={guilds} disabled={photoMutationBlocked||saving||busy||lastFailureUnknown||mediaUnknown}/>{internExchange(draft,guilds)&&<p className="field-hint">{INTERN_WRITE}</p>}<details className="event-form-options"><summary>加上海報或影片（選填）</summary><div className="experience-fields"><label className="field">活動海報（選填）<input type="file" accept="image/jpeg,image/png,image/webp" disabled={photoMutationBlocked||saving||busy||recoveringSave} onChange={e=>void chooseBanner(e.target.files?.[0]??null)}/><small>直式、橫式皆可；JPEG、PNG 或 WebP，20 MB 內會自動調整大小。{bannerFile?` 已選擇 ${bannerFile.name}`:''}</small></label>{preparingBanner&&<p className="field-hint" role="status">正在處理圖片…</p>}<label className="field">活動影片（選填）<input type="file" accept="video/mp4,video/webm" disabled={photoMutationBlocked||saving||busy||recoveringSave} onChange={e=>chooseVideo(e.target.files?.[0]??null)}/><small>MP4 或 WebM，20 MiB 以下。{videoFile?` 已選擇 ${videoFile.name}`:''}</small></label></div></details><EventDraftPreview value={draft} banner={bannerFile}/><div className="experience-actions"><button className="btn btn-primary" disabled={photoMutationBlocked||busy||saving||mediaUnknown||preparingBanner||Boolean(bannerError)||internExchange(draft,guilds)}>發布</button><button type="button" className="btn btn-ghost" disabled={saving} onClick={closeCreate}>返回</button></div></form>}
    {photoEditor}{actionRecovery}{notice&&<p role="status" className="banner banner-info">{notice}</p>}{error&&<p role="alert" className="banner banner-error">{error}</p>}{bannerError&&<p role="alert" className="banner banner-error">{bannerError}</p>}{loadError&&<div role="alert" className="banner banner-error">{loadError}<button className="btn btn-ghost" onClick={()=>void load()}>重試</button></div>}
    {loading&&<p role="status">正在載入活動…</p>}
    {!loading&&<>{pending.length>0&&<><div className="experience-heading"><h2>待審核活動</h2><span>{pending.length} 場</span></div><div className="experience-grid">{pending.map(render)}</div></>}
      <EventCalendar events={calendarEvents} onOpen={id=>{window.location.hash=`events/${id}`}}/>
      <div className="experience-heading"><h2 ref={upcomingHeading} tabIndex={-1}>即將舉辦</h2><span>{upcoming.length} 場</span></div>{upcoming.length?<div className="experience-grid">{upcoming.map(render)}</div>:<p className="empty">目前沒有即將舉辦的活動。你可以提交第一場。</p>}
      {endedPublished.length>0&&<section aria-label="過去的活動"><div className="experience-heading"><h2>過去的活動</h2><span>{endedPublished.length} 場</span></div><div className="experience-grid">{endedPublished.map(render)}</div></section>}
      {closed.length>0&&<details className="experience-history"><summary>已取消或退回（{closed.length}）</summary><div className="experience-grid">{closed.map(render)}</div></details>}
      <section className="stack" aria-label="系統公告欄">
        <div className="experience-heading"><h2>系統公告欄</h2>{bulletins!==null&&<span>最近 {bulletins.length} 則</span>}</div>
        {bulletinLoading?<p role="status">正在載入公告…</p>:bulletinError?<div role="alert" className="banner banner-error">公告暫時無法載入。{bulletinError}<button type="button" className="btn btn-ghost" onClick={()=>void loadBulletins()}>重新載入公告</button></div>:bulletins!==null&&(bulletins.length?<ol className="experience-bulletins">{bulletins.map(item=><li key={item.bulletin_id}><span>{item.message}</span><time dateTime={item.created_at}>{formatIsoLocal(item.created_at)}</time></li>)}</ol>:<p className="empty">目前沒有活動公告。</p>)}
      </section>
    </>}
  </section>;
}

function EventAnnouncement({client,event,registerPending,onChanged,onClose}:{client:PortalClient;event:CommunityEvent;registerPending:(pending:()=>boolean)=>()=>void;onChanged:()=>void;onClose:()=>void}){
 const [message,setMessage]=useState(''),[sent,setSent]=useState(false);
 const {mutate,busy,error,lastFailureUnknown}=useModuleMutation(client);
 const attempt=useRef<{message:string;version:number}|null>(null),blocked=useRef(false),draft=useRef(message);
 draft.current=message;
 blocked.current=busy||lastFailureUnknown;
 useEffect(()=>registerPending(()=>blocked.current||Boolean(draft.current.trim())),[registerPending]);
 async function send(e:FormEvent){
  e.preventDefault();if(busy)return;
  const tuple=attempt.current??{message:message.trim(),version:event.aggregate_version};attempt.current=tuple;
  const result=await mutate(`/events/${event.event_id}/announcements`,{message:tuple.message},tuple.version,value=>{
   const row=value as {event_id?:string;recorded?:boolean;event_version?:number;announcement_id?:string};
   if(row.event_id!==event.event_id||row.recorded!==true||row.event_version!==tuple.version+1||typeof row.announcement_id!=='string')throw new Error('invalid_announcement_receipt');return row;
  });
  if(result){attempt.current=null;setMessage('');setSent(true);onChanged();}
 }
 useEffect(()=>{if(!busy&&!lastFailureUnknown)attempt.current=null;},[busy,lastFailureUnknown]);
 return <form className="stack" onSubmit={e=>void send(e)}><h3>通知參加者</h3><label className="field">通知內容<textarea required maxLength={300} disabled={busy||lastFailureUnknown} value={message} onChange={e=>{setMessage(e.target.value);setSent(false);}}/></label><small>每天最多 3 次，限已報名者。</small><button className="btn btn-primary" disabled={busy}>{lastFailureUnknown?'重試原通知':'送出通知'}</button><button type="button" className="btn btn-ghost btn-small" disabled={busy||lastFailureUnknown} onClick={()=>{if(!message.trim()||window.confirm('通知尚未送出，確定離開？'))onClose();}}>返回</button>{sent&&<p role="status">通知已記錄。</p>}{error&&<p role="alert">{error}</p>}</form>;
}

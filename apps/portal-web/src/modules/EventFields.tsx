import {useState,type FormEvent} from 'react';
import {EventPrizeFields} from './EventPrizeFields';
import {localTime,type EventDraft,type Guild} from './event-draft';
import './MemberExperience.css';
import './EventsPanel.css';

const reviewerFor=(value:EventDraft,guilds:Guild[])=>value.event_kind==='guild_skill_exchange'
  ?guilds.find(guild=>guild.guild_key===value.guild_key)?.name??'所選主辦公會'
  :value.mode==='online'?'會員與社群營運公會':'活動與空間公會';
const capacityChoices=['10','20','30','50','100','200','500'];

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

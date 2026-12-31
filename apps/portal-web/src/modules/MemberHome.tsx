import type {PortalClient} from '../api';
import {portalHash} from '../portal-route';
import {readCreditSummary,homeCreditText} from '../share/credit-summary';
import {ShareListingPrompt} from '../share/ShareListingControl';
import {RecentEvents} from '../share/RecentEvents';
import {useLanguage} from '../language';
import {FirstParticipation} from './FirstParticipation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ModulePanelProps } from './shared';
import type { TabId } from '../types';
import type { MemberCardData } from './Membership';
import {loadHomeLabels, loadOwnCard, peekHomeEntry, takeHomeEntry, type HomeOnboarding} from './member-labels';
import { MemberAvatar } from './MemberAvatar';
import { promotionLink, ShareButton } from '../share/ShareButton';
import { logConsoleEvent } from '../game-console-core';
import { consoleChannel } from '../game-console-routing';
import './HomeDesign.css';
import {HomeRecommendations} from './HomeRecommendations';
import {SkillBookIntro, type IntroBook} from './SkillBookIntro';
import {openMemberChat} from './chat-entry';
import {SocialZone} from './SocialZone';
import {SECTION_LABELS} from '../../../../contracts/guild-launchpad/v1/guild-preferences';
import {consumeHomeJournalIntent, createHomeReadCycle, loadHomeNextSteps, observeHomeReturns, resolveHomeJournalUrl, type HomeRefreshReason} from './member-home-loading';

// Open the public aiSNS journal only when the member asks to read it.
const journalEnv = (import.meta as ImportMeta & {env?: Record<string, string | undefined>}).env;
const journalUrl = resolveHomeJournalUrl(journalEnv?.VITE_COMMUNITY_JOURNAL_URL);

function HomeJournal({onOpen}: {onOpen: () => boolean}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null), frame = useRef<HTMLIFrameElement>(null), titleId = useId();
  useEffect(() => {
    if (!consumeHomeJournalIntent()) return;
    setOpen(true);
  }, []);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  function close() { dialog.current?.close(); setOpen(false); trigger.current?.focus({preventScroll: true}); }
  useEffect(() => {
    if (!open || !journalUrl) return;
    const origin = new URL(journalUrl).origin;
    function onMessage(event: MessageEvent) {
      if (event.origin === origin && event.source === frame.current?.contentWindow && event.data === 'freedom-journal:close') close();
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [open]);
  return <section className="home-journal-entry" aria-label="共創日誌">
    {journalUrl ? <>
      <button ref={trigger} type="button" className="btn btn-ghost" aria-haspopup="dialog" onClick={() => { if (onOpen()) setOpen(true); }}>閱讀共創誌</button>
      <dialog ref={dialog} className="home-journal-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }} onClose={() => setOpen(false)}>
        <header><h2 id={titleId}>共創日誌</h2><a className="btn btn-ghost" href={journalUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">另開共創誌</a><button type="button" className="btn btn-ghost" onClick={close} autoFocus aria-label="關閉共創日誌">關閉</button></header>
        {open && <iframe ref={frame} title="共創日誌內容" src={journalUrl} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer"/>}
      </dialog>
    </> : <p role="status">日誌尚未公開</p>}
  </section>;
}

// The third next-step button follows real work facts, in this order: a claim of mine that is not finished (/dashboard, work.ts),
// then the open task board, then work sharing. Titles stay on their own pages and no count is shown.
const taskActions = {
  resume: { tab: 'workbench', label: '回到任務協作', hint: '你有認領中的工作還沒結案，可以回到「任務協作」繼續。' },
  tasks: { tab: 'tasks', label: '查看社群任務', hint: '社群任務板有開放中的任務，可自行挑選一件參與。' },
  showcase: { tab: 'showcase', label: '分享作品與需求', hint: null },
} satisfies Record<string, { tab: TabId; label: string; hint: string | null }>;

type HomeScope = ReturnType<typeof createHomeReadCycle>;
type HomeValue<T> = {scope: HomeScope; value: T};
type HomeMember = HomeValue<MemberCardData> & {reason: HomeRefreshReason; grants?: unknown[]};
type HomeGuildScope = {scope: HomeScope; guildKey: string | null};
type HomeGuildValue<T> = {guildScope: HomeGuildScope; value: T};

function HomeCreditLine({client}:{client:PortalClient}){
  const [text,setText]=useState<string|null>(null);
  useEffect(()=>{
    const cycle=createHomeReadCycle(()=>client.sessionGeneration);
    function refresh(reason:HomeRefreshReason){
      const ticket=cycle.begin(reason);
      if(!ticket)return;
      setText(null);
      void readCreditSummary(client,ticket.signal).then(rows=>{
        if(!ticket.isCurrent())return;
        setText(homeCreditText(rows));
        ticket.complete(true);
      }).catch(()=>ticket.complete(false));
    }
    function published(){
      cycle.cancel();
      refresh('manual');
    }
    refresh('initial');
    const stop=observeHomeReturns({page:document,window,
      visible:()=>document.visibilityState==='visible',
      online:()=>navigator.onLine!==false,
    },()=>refresh('automatic'));
    window.addEventListener('freedom-share-published',published);
    return ()=>{
      cycle.cancel();
      stop();
      window.removeEventListener('freedom-share-published',published);
    };
  },[client]);
  return <a className="home-credit-line" data-summary={text!==null} href={portalHash('promotion')}>{text??'查看我的貢獻'}</a>;
}

export function MemberHome({ listingEnabled=false, client, session, onNavigate, openHomeJournal, firstParticipationEnabled=false, shortVideos=false, bookmarksEnabled=false, focusPost }: ModulePanelProps&{listingEnabled?:boolean;openHomeJournal:()=>boolean; firstParticipationEnabled?:boolean; shortVideos?:boolean; bookmarksEnabled?:boolean;focusPost?:{id:string;sequence:number}}) {
  const {t} = useLanguage();
  const sessionGeneration = client.sessionGeneration;
  const participationSession = `${session.user.user_id}:${sessionGeneration}`;
  const initialEvents = useMemo(() => peekHomeEntry(client, session.user.user_id)?.events,
    [client, session.user.user_id, sessionGeneration]);
  const scope = useMemo(() => createHomeReadCycle(() => client.sessionGeneration),
    [client, session.user.user_id, sessionGeneration]);
  const [memberValue, setMemberValue] = useState<HomeMember | null>(null);
  const [openedRecommendationScope,setOpenedRecommendationScope]=useState<HomeScope|null>(null);
  const personalDetails=useRef<HTMLDetailsElement>(null);
  // A new session never inherits the previous recommendation or its retained state.
  // If a replacement client keeps an already open disclosure, load only the new scope.
  useEffect(()=>{if(personalDetails.current?.open)setOpenedRecommendationScope(scope);},[scope]);
  const [labelValue, setLabelValue] = useState<HomeValue<Record<string, string> | null> | null>(null);
  const [onboardingValue, setOnboardingValue] = useState<HomeValue<HomeOnboarding | null> | null>(null);
  const [loadState, setLoadState] = useState<{scope: HomeScope; loading: boolean; error: string | null} | null>(null);
  const [bookValue, setBookValue] = useState<HomeGuildValue<IntroBook | null> | null>(null);
  const [taskValue, setTaskValue] = useState<HomeGuildValue<keyof typeof taskActions | null> | null>(null);
  const [publishedValue, setPublishedValue] = useState<{scope: HomeScope; shareId: string; url: string; title: string; kind: string; seq: number} | null>(null);
  // Hide the old session's view synchronously, before effect cleanup can run.
  const currentMember = memberValue?.scope === scope ? memberValue : null;
  const member = currentMember?.value ?? null;
  // Undefined while pending, null after failure (show the ID until a card refresh retries).
  const labels = labelValue?.scope === scope ? labelValue.value : undefined;
  const onboarding = onboardingValue?.scope === scope ? onboardingValue.value : null;
  const loading = loadState?.scope === scope ? loadState.loading : true;
  const loadError = loadState?.scope === scope ? loadState.error : null;
  const publishedShare = publishedValue?.scope === scope ? publishedValue : null;
  const guildKey = member?.primary_guild?.guild_key ?? null;
  // Same-session, same-guild refreshes keep mounted dialogs and focused actions.
  // Returning to a previous guild creates a new lifetime, never a cached view.
  const guildScope = useMemo<HomeGuildScope>(() => ({scope, guildKey}), [scope, guildKey]);
  const guideBook = bookValue?.guildScope === guildScope ? bookValue.value : null;
  const taskAction = taskValue?.guildScope === guildScope ? taskValue.value : null;
  const summary = useRef<HTMLElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const focusFrame = useRef<number | null>(null);
  const publishedRef = useRef<HTMLElement>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const publishedSeq = useRef(0);
  const focusedSeq = useRef(0);

  useEffect(() => {
    function onSharePublished(event: Event) {
      const detail = (event as CustomEvent<{shareId?: string; url?: string; title?: string; kind?: string}>).detail;
      if (!detail?.shareId) return;
      const seq = ++publishedSeq.current;
      setPublishedValue({
        scope: scopeRef.current,
        shareId: detail.shareId,
        url: detail.url ?? `#shares/${detail.shareId}`,
        title: detail.title?.trim() || '新分享',
        kind: detail.kind ?? 'link',
        seq,
      });
    }
    window.addEventListener('freedom-share-published', onSharePublished);
    return () => window.removeEventListener('freedom-share-published', onSharePublished);
  }, []);

  useEffect(() => {
    if (!publishedShare || focusedSeq.current === publishedShare.seq) return;
    focusedSeq.current = publishedShare.seq;
    publishedRef.current?.focus();
  }, [publishedShare]);

  const load = useCallback((reason: HomeRefreshReason = 'manual') => {
    const ticket = scope.begin(reason);
    if (!ticket) return;
    // A valid card refresh can retry absent labels, without making a label read part of the card's authority.
    setLabelValue(previous => previous?.value === null ? null : previous);
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = null;
    setLoadState(previous => ({scope, loading: true, error: previous?.scope === scope ? previous.error : null}));
    // Automatic reads retain normal client diagnostics; only home UI errors are quiet.
    const options = {signal: ticket.signal};
    const userId = session.user.user_id;
    const entry = reason === 'initial' ? takeHomeEntry(client, userId) : undefined;
    const card = entry ? entry.card ?? loadOwnCard(client, userId)
      : client.get<MemberCardData>(`/members/${userId}`, options);
    void card.then(data => {
      if (!ticket.isCurrent()) return;
      const priorFocus = document.activeElement;
      const retrying = reason === 'manual' && alertRef.current?.contains(priorFocus);
      setMemberValue({scope, value: data, reason, grants: entry?.onboarding.skill_books});
      setLoadState({scope, loading: false, error: null});
      ticket.complete(true);
      if (retrying) focusFrame.current = requestAnimationFrame(() => {
        focusFrame.current = null;
        if (!ticket.isCurrent() || (document.activeElement !== document.body && document.activeElement !== priorFocus)) return;
        // Retry recovery reveals the summary, but background refresh never moves focus.
        let disclosure = summary.current?.closest('details');
        while (disclosure) {
          disclosure.open = true;
          disclosure = disclosure.parentElement?.closest('details') ?? null;
        }
        summary.current?.focus();
      });
    }).catch((error: unknown) => {
      if (!ticket.isCurrent()) return;
      ticket.complete(false);
      setLoadState(previous => ({scope, loading: false,
        error: reason === 'automatic' ? (previous?.scope === scope ? previous.error : null)
          : `名片暫時無法載入。${error instanceof Error ? error.message : ''}`}));
    });
    const progress = entry ? Promise.resolve(entry.onboarding) : client.get<HomeOnboarding>('/me/onboarding', options);
    void progress.then(data => {
      if (ticket.isCurrent()) setOnboardingValue({scope, value: data});
    }).catch(() => {
      if (ticket.isCurrent() && reason !== 'automatic') setOnboardingValue({scope, value: null});
    });
  }, [client, session.user.user_id, scope]);

  useEffect(() => {
    setMemberValue(null); setLabelValue(null); setOnboardingValue(null);
    setBookValue(null); setTaskValue(null);
    load('initial');
    const profileUpdated = () => {
      scope.cancel();
      load('automatic');
    };
    window.addEventListener('freedom-profile-updated', profileUpdated);
    return () => {
      window.removeEventListener('freedom-profile-updated', profileUpdated);
      scope.cancel();
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
      focusFrame.current = null;
    };
  }, [load, scope]);

  // No interval or hidden-tab polling; return events share the same freshness gate.
  useEffect(() => observeHomeReturns({page: document, window,
    visible: () => document.visibilityState === 'visible',
    online: () => navigator.onLine !== false,
  }, () => load('automatic')), [load]);

  const retry = () => { if (!loading) load('manual'); };

  const showAssessment = onboarding?.entry_mode === 'quick' && onboarding.assessment_completed !== true;
  const nickname = member?.nickname ?? session.user.display_name;
  const featured = (member?.featured_capabilities ?? member?.capabilities.slice(0, 3) ?? []).slice(0, 3);
  // The definition is only needed for built-in labels in the personal disclosure.
  // Keep this read independent from the card and never apply an earlier login's reply.
  const needsLabels = featured.some(id => !id.startsWith('custom:'));
  useEffect(() => {
    if (openedRecommendationScope !== scope || !needsLabels || labels !== undefined) return;
    let active = true;
    const settle = (value: Record<string, string> | null) => {
      if (active && client.sessionGeneration === sessionGeneration) setLabelValue({scope, value});
    };
    void loadHomeLabels(client).then(settle, () => settle(null));
    return () => { active = false; };
  }, [client, scope, sessionGeneration, openedRecommendationScope, needsLabels, labels]);
  function skillLabel(id: string) {
    if (id.startsWith('custom:')) return id.slice(7);
    return labels === undefined ? '正在載入能力名稱…' : labels?.[id] ?? id;
  }
  const primaryGuild = member?.primary_guild ?? null;
  const internPrimary = Boolean(primaryGuild && member?.member_tiers?.some(tier => tier.guild_key === primaryGuild.guild_key && tier.member_tier === 'intern'));
  useEffect(() => {
    if (!currentMember || !guildScope.guildKey) return;
    const controller = new AbortController();
    void loadHomeNextSteps<IntroBook>({client, guildKey: guildScope.guildKey, signal: controller.signal,
      grants: currentMember.grants, preserveOnFailure: currentMember.reason === 'automatic',
      onBook: value => setBookValue({guildScope, value}),
      onTask: value => setTaskValue({guildScope, value}),
    });
    return () => { controller.abort(); };
    // Each confirmed card refresh also refreshes work/grants, even in the same guild.
  }, [client, currentMember, guildScope]);

  const nextStep = useMemo<{ message: string; label: string; action: 'guilds' | 'skills' } | null>(() => {
    if (!member) return null;
    if (member.primary_guild) return { action: 'skills', label: '前往技能書架',
      message: '到技能書架選一本技能書閱讀，開始練習。' };
    // The member card separates secondary guilds from other joined guilds.
    if (member.secondary_guilds.length > 0 || (member.joined_guilds?.length ?? 0) > 0)
      return { action: 'guilds', label: '設定主要公會',
        message: '從已加入的公會選擇主要公會。' };
    return { action: 'guilds', label: '探索職業公會',
      message: '加入感興趣的公會，再選擇主要公會。' };
  }, [member]);

  useEffect(() => {
    if (!nextStep) return;
    // Each confirmed load gets a fresh event, including a return to an earlier guild state.
    logConsoleEvent({channel:consoleChannel('guide_next_step'), kind:'guide', source:'下一步',
      action: nextStep.action, message: nextStep.message});
  }, [nextStep]);

  return <div className="member-home freedom-home">
    {loadError && <div ref={alertRef} role="alert" className="banner banner-error home-load-error">
      <p>{loadError}下方動態仍可使用。</p>
      <button type="button" className="btn btn-ghost" aria-disabled={loading} onClick={retry}>{loading ? '正在重新載入名片…' : '重新載入名片'}</button>
    </div>}
    <div className="home-layout">
    <div className="home-main">
    <details className="home-participation-disclosure" key={participationSession}>
    {/* Collapsed by default, so surface the same unfinished-claim fact (dashboard `now`) without a count or titles.
        The tag is a description, keeping the summary's accessible name stable. */}
    <summary aria-describedby={primaryGuild && taskAction === 'resume' ? 'home-explore-work' : undefined}><span>{t('home.explore')}</span>{primaryGuild && taskAction === 'resume' && <span id="home-explore-work" className="pill home-explore-work" aria-hidden="true">{t('home.workToResume')}</span>}<span className="home-explore-indicator" aria-hidden="true"><span className="home-explore-open">{t('home.expand')} ＋</span><span className="home-explore-close">{t('home.collapse')} −</span></span></summary>
    <div className="home-exploration-content" data-guide-anchor="home:shortcuts">
    {nextStep && <section className="home-next-step" aria-label="公會與技能書建議">
      <div className="home-next-copy">
      <h2 className="home-next-eyebrow">公會與學習</h2>
      <p id="home-next-step-description">{nextStep.message}</p>
      {internPrimary && <p className="field-hint guild-intern-notice" role="status">你是這個公會的實習成員：可以閱讀公會內容、在公會聊天室聊天。想發布或編輯，可以在聊天室跟會長打聲招呼，會長能把你設為正式成員。</p>}
      {primaryGuild && taskAction && taskActions[taskAction].hint && <p id="home-next-task-hint">{taskActions[taskAction].hint}</p>}
      {primaryGuild ? <div className="home-next-actions">
        {guideBook
          ? <SkillBookIntro key={guideBook.id ?? guideBook.book_id} book={guideBook} label={t('home.readBook')} describedBy="home-next-step-description"/>
          : <button type="button" className="btn btn-ghost" aria-describedby="home-next-step-description" onClick={() => onNavigate?.('skills')}>前往技能書架</button>}
        <button type="button" className="btn btn-ghost" aria-describedby="home-next-step-description" onClick={() => openMemberChat('guild', primaryGuild.guild_key)}>進入{primaryGuild.name}聊天室</button>
        {taskAction && <button type="button" className="btn btn-ghost" aria-describedby={taskActions[taskAction].hint ? 'home-next-step-description home-next-task-hint' : 'home-next-step-description'} onClick={() => onNavigate?.(taskActions[taskAction].tab)}>{taskActions[taskAction].label}</button>}
      </div> : <div className="home-next-actions"><button type="button" className="btn btn-ghost" aria-describedby="home-next-step-description" onClick={() => onNavigate?.(nextStep.action)}>{nextStep.label}</button></div>}
      {primaryGuild && <FirstParticipation client={client} session={session} onNavigate={onNavigate} primaryGuild={primaryGuild} firstParticipationEnabled={firstParticipationEnabled}/>}
      </div>
    </section>}

    </div>
    </details>
    <div className="home-discovery-links">
      <ShareButton title="自由工坊" fallbackUrl="/" makeLink={promotionLink(client, 'platform', 'workshop')} text="自由工坊：加入公會、領取 Repo 技能書，和夥伴一起供貨、開店與做開源作品。" label="分享自由工坊" buttonClassName="btn btn-secondary btn-small"/>
      <nav aria-label="共創誌">
        <HomeJournal onOpen={openHomeJournal}/>
      </nav>
      <a className="btn btn-secondary btn-small" href={portalHash('community-search', '', 'view=shares')}>探索大家的分享</a>
      <HomeCreditLine key={participationSession} client={client}/>
    </div>
    {listingEnabled&&<ShareListingPrompt client={client} key={participationSession}/>}
    <div className="home-recent-events"><RecentEvents client={client} initial={initialEvents}/></div>
    <section className="home-timeline" aria-label="首頁社群動態">{publishedShare && <article ref={publishedRef} tabIndex={-1} className="card home-published-share"><span className="pill">{publishedShare.kind === 'repository' ? '開源專案' : publishedShare.kind === 'post' ? '貼文' : publishedShare.kind === 'event' ? '活動' : '網址'}</span><h2 className="home-published-share-title">{publishedShare.title}</h2><a className="btn btn-secondary btn-small" href={publishedShare.url}>看分享頁</a></article>}<SocialZone focusPost={focusPost} client={client} bookmarksEnabled={bookmarksEnabled} shortVideos={shortVideos} viewer={{name: nickname, avatarUrl: member?.avatar_url}}/></section>
    </div>
    <details key={participationSession} ref={personalDetails} className="home-personal home-disclosure" onToggle={event=>{if(event.currentTarget.open)setOpenedRecommendationScope(scope);}}>
    <summary>我的名片與推薦夥伴</summary>
    <aside className="home-rail">
    <section ref={summary} tabIndex={-1} className="member-card home-member-summary guild-base-hero" data-guide-anchor="home:member-summary" aria-label="我的會員摘要" aria-busy={loading}>
      <div className="home-member-identity">
        <MemberAvatar nickname={nickname} avatarUrl={member?.avatar_url} className="home-member-initial"/>
        <div>
          <p className="home-member-name">{nickname}{member?.positioning_title && <span className="positioning-title">{member.positioning_title}</span>}</p>
          {member ? <p className="home-member-guild">{member.category_primaries ? member.category_primaries.map(item => `${SECTION_LABELS[item.category]} · ${item.guild?.name??'尚未選擇'}`).join('　') : member.primary_guild ? `主要公會 · ${member.primary_guild.name}` : '尚未設定主要公會'}</p>
            : loading && <p className="home-member-guild" role="status">正在載入名片…</p>}
          {showAssessment && <p className="home-assessment-hint">完成定位後，名片會顯示擅長能力，也更容易遇到合適的夥伴。</p>}
        </div>
      </div>
      {featured.length > 0 && <div className="member-featured home-member-skills" aria-label="擅長的能力">
        {featured.map(id => <span className="pill" key={id}>{skillLabel(id)}</span>)}
      </div>}
      <div className="home-member-actions">
        <a className="btn btn-ghost" href="#me/settings">編輯個人頁</a>
        {showAssessment && <button type="button" className="btn btn-ghost" onClick={() => onNavigate?.('positioning')}>補做定位測驗</button>}
      </div>
    </section>
    {openedRecommendationScope===scope&&<HomeRecommendations client={client}/>}
    </aside>
    </details>
    </div>
  </div>;
}

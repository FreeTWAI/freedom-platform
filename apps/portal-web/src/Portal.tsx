// Public routes, sign-in and the session and onboarding gates for the member workspace.
import { GuestWallHome } from './modules/PublicObjectWall'
import {mayHaveGuestTesterProgress} from '../../../modules/tester-map/progress-storage';
import {RecentEvents, readRecentEvents} from './share/RecentEvents';
import {guildTool} from './guild-tools/catalog';
import {canonicalHash,currentLegacyHash,legacyHash,replaceLegacyAddress,resolvePortalRoute,safePortalReturn} from './portal-route';
import {parseProfileRoute,canOpenGuestProfile} from './modules/profile-publication-route';
import {skillAcquisitionFromSearch,skillReadingPath,validateSkillReturn} from '../../../packages/shared/skill-acquisition';
import {EmailCodeForm} from './modules/auth/EmailCodeForm';
import {DisplayNamePrompt} from './modules/auth/DisplayNamePrompt';
import {PasswordField} from './modules/auth/PasswordField';
import {type GoogleCallbackEntry} from './modules/GoogleSignIn';
import { client, describeError, type ActionError } from './portal-session'
import { ErrorPanel } from './portal-feedback'
import React, { lazy, useCallback, useEffect, useRef, useState } from 'react'
import { PageLoadBoundary } from './LazyPage'
import { RequestFeedback } from './RequestFeedback'
import { MEMBER_ACCESS_EXPIRED_MESSAGE } from './access-fetch'
import { ApiError } from './api'
import {EntryResources} from './modules/EntryResources'
import {dropMemberEntry, offerHomeEntry, offerPositioningEntry} from './modules/member-labels'
import type { OnboardingView } from './modules/Onboarding'
import { PlatformPurpose, entryIntentFromHash, entryIntentLabel, type EntryIntent } from './PlatformPurpose'
import {readEventParticipationToken} from './modules/event-participation-token'
import {PageTools} from './PageTools'
import { BrandPoster, CommunityLinks, PolicyLinks } from './modules/CommunityBrand'
import type { SiteConfig } from './modules/Community'
import { PublicDiscovery, publicDiscoveryPath, publicShareReturnPath, validatePublicReturn } from './modules/PublicDiscovery'
import {anonymousSharedPost,memberPostReturn,publicPostReturn} from './modules/public-post-return'
import { TOOL_ONLY_GUILDS, guildKeyFromHash, guildActionFromHash } from './modules/guild-launchpad-route'
import { setSharingDraftAccount } from './modules/authoring-drafts'
import type { SessionPayload } from './types'
import {LanguageProvider,LanguagePicker,useLanguage} from './language'
export {LanguageProvider}
import {authErrorMessage} from './auth-messages'
import {AppInstallProvider,InstallAppButton} from './AppInstall'
export {AppInstallProvider}
import { HostedOrderPage } from './features/commerce'
import {DemoBanner,eventIdFromLocation,isShareRoute} from './PortalCommon'
import {memberEntry,takePortalSession} from './member-entry'

const EmailChangeConfirm = lazy(() => import('./modules/EmailChange').then(m => ({default: m.EmailChangeConfirm})))
const EmailVerificationConfirm = lazy(() => import('./modules/EmailVerification').then(m => ({default: m.EmailVerificationConfirm})))
const GameConsoleProvider = lazy(() => import('./GameConsole').then(m => ({default:m.GameConsoleProvider})))
const GameConsolePopout = lazy(() => import('./GameConsole').then(m => ({default:m.GameConsolePopout})))
const authEntry=()=>import('./auth-entry')
const GoogleButton=lazy(()=>authEntry().then(m=>({default:m.GoogleSignIn})))
const GoogleCallback=lazy(()=>authEntry().then(m=>({default:m.GoogleCallback})))
function GoogleSignIn(props:React.ComponentProps<typeof GoogleButton>){
  return <React.Suspense fallback={null}><GoogleButton {...props}/></React.Suspense>
}

const Arcade=lazy(()=>import('./games/AbsurdDaily').then(m=>({default:m.AbsurdDaily})));
const PublicGuildLaunchpad = lazy(() => import('./guild-blocks/GuildLaunchpadPage').then(m => ({default: m.PublicGuildLaunchpad})))
const PublicArPage=lazy(()=>import('./modules/community-ar/Panel').then(m=>({default:m.PublicArPage})))
const VisitorProfile = lazy(() => import('./modules/VisitorProfile').then(m => ({default:m.VisitorProfile})))
const PublicMemberPage = lazy(() => import('./modules/PublicMemberPage').then(m => ({default: m.PublicMemberPage})))
const Onboarding = lazy(() => import('./modules/Onboarding').then(m => ({default: m.Onboarding})))
const AdminPanel = lazy(() => import('./modules/AdminPanel').then(m => ({default: m.AdminPanel})))
const GitHubCallback = lazy(() => import('./modules/GitHubCallback').then(m => ({default: m.GitHubCallback})))
const PublicEventPage = lazy(() => import('./modules/PublicEventPage').then(m => ({default: m.PublicEventPage})))
const CommunityHub = lazy(() => import('./modules/CommunityHub').then(m=>({default:m.CommunityHub})))
const NewbieVillage = lazy(() => import('./modules/NewbieVillage').then(m => ({default: m.NewbieVillage})))
const DeferredParticipation = lazy(() => import('./modules/DeferredParticipation').then(m => ({default: m.DeferredParticipation})))
const WelcomePreview = lazy(() => import('./modules/WelcomePreview').then(m => ({default: m.WelcomePreview})))
const TesterMap = lazy(() => import('./modules/TesterMap').then(m => ({default: m.TesterMap})))
const RegisteredTools = lazy(() => import('./frame-tools/RegisteredTools').then(m => ({default: m.RegisteredTools})))
const CommunitySearch = lazy(() => import('./modules/CommunitySearch').then(m => ({default: m.CommunitySearch})))
const LiffEntry=lazy(()=>import('./line/LiffEntry'));

const DEMO_ACCOUNTS = [
  { email: 'maker@local.test', label: '作者示範帳號' },
  { email: 'reviewer@local.test', label: '回饋示範帳號' },
  { email: 'client@local.test', label: '委託示範帳號' },
] as const
const DEMO_PASSWORD = 'freedom-local-demo'
const onboardingStarted=(userId:string)=>{try{return sessionStorage.getItem(`freedom-onboarding-started:${userId}`)==='yes'}catch{return false}}
const rememberOnboarding=(userId:string,started:boolean)=>{try{if(started)sessionStorage.setItem(`freedom-onboarding-started:${userId}`,'yes');else sessionStorage.removeItem(`freedom-onboarding-started:${userId}`)}catch{/* Keep the in-memory choice. */}}


// Capture once before React StrictMode and before any return-path snapshot.
export async function preparePortal(){
  const initialGoogleCallback=location.pathname==='/google/callback'
    ? (await authEntry()).captureGoogleCallback() : null
  const storefront=new URLSearchParams(location.search).has('return_to') ? await authEntry() : null
  return <App initialGoogleCallback={initialGoogleCallback} storefront={storefront}/>
}
type PortalEntry={initialGoogleCallback:GoogleCallbackEntry|null;storefront:Awaited<ReturnType<typeof authEntry>>|null}

function App({initialGoogleCallback,storefront}:PortalEntry) {
  const liffRoute=window.location.pathname==='/liff'||window.location.pathname==='/liff/';
  if(!liffRoute)replaceLegacyAddress();
  // Old pop-out links now enter the same member message panel.
  const legacyConsole=new URL(window.location.href)
  const adminRoute=window.location.pathname==='/admin'||window.location.pathname.startsWith('/admin/')
  const popout=legacyConsole.searchParams.get('game-console')==='popout'
  if(popout&&!adminRoute&&!liffRoute){
    legacyConsole.searchParams.delete('game-console');legacyConsole.searchParams.delete('scope');legacyConsole.hash='messages'
    window.history.replaceState(null,'',legacyConsole)
  }
  const arToken=/^\/ar\/([A-Za-z0-9_-]{43})\/?$/.exec(window.location.pathname)?.[1]
  const page = liffRoute?<LiffEntry/>:initialGoogleCallback?.intent==='link'?<main className="centered"><div className="card stack"><BrandPoster compact slot="callback"/><GoogleCallback client={client} entry={initialGoogleCallback}/></div></main> : arToken?<PublicArPage client={client} token={arToken}/> : popout&&adminRoute ? <GameConsolePopout client={client}/> : window.location.pathname==='/github/callback' ? <GitHubCallback/>
    : adminRoute ? <AdminConsoleShell/> : <MemberApp initialGoogleCallback={initialGoogleCallback} storefront={storefront}/>
  return <LanguageProvider><AppInstallProvider><RequestFeedback/><PageLoadBoundary label="自由工坊" resetKey={window.location.pathname}>{page}</PageLoadBoundary></AppInstallProvider></LanguageProvider>
}

const resetTokenFromHash=()=>/^#reset-password\/([A-Za-z0-9_-]{43})$/.exec(window.location.hash)?.[1]??null
const eventReturnPath=()=>{
  const id=eventIdFromLocation();if(!id)return null;
  const hash=/^#events\/[^?]+(?:\?(.*))?$/.exec(currentLegacyHash());
  const refs=new URLSearchParams(hash?hash[1]??'':window.location.search).getAll('ref');
  const query=refs.length===1&&/^[A-Za-z0-9_-]{16,32}$/.test(refs[0])?`?ref=${refs[0]}`:'';
  // Keep the explicit native-app entry on reload; no private capability or other query survives.
  const app=!hash&&new URLSearchParams(window.location.search).get('app')==='1';
  return hash?`/#events/${id}${query}`:`/events/${id}${query}${app?(query?'&app=1':'?app=1'):''}`;
}
const eventLoginFromLocation=()=>Boolean(eventIdFromLocation()&&window.history.state?.freedomEventLogin===window.location.href)
const memberCardFromLocation=()=>/^\/member-cards\/([A-Za-z0-9_-]{43})\/?$/.exec(window.location.pathname)?.[1]??null
const clearResetHash=()=>window.history.replaceState(null,'',window.location.pathname+window.location.search)

function AdminConsoleShell(){
  const [memberId,setMemberId]=useState<string|null>(null)
  useEffect(()=>{let live=true;void client.getSession().then(session=>{if(live){client.csrfToken=session.csrf_token;setMemberId(session.user.user_id)}}).catch(()=>{if(live)setMemberId(null)});return()=>{live=false}},[])
  return <GameConsoleProvider client={memberId?client:undefined} userId={memberId??undefined} feedEnabled={false} headless>
    <AdminPanel memberClient={memberId?client:undefined}/>
  </GameConsoleProvider>
}

const LANDING_COPY = {
  freeJoin: { 'zh-Hant': '免費加入', en: 'Join for free', ja: '無料で参加', ko: '무료 가입', es: 'Únete gratis' },
  more: { 'zh-Hant': '更多', en: 'More', ja: 'もっと見る', ko: '더보기', es: 'Más' },
  signInRequired: {
    'zh-Hant': '請先登入以查看此頁。',
    en: 'Please sign in to view this page.',
    ja: 'このページを見るにはログインしてください。',
    ko: '이 페이지를 보려면 로그인해 주세요.',
    es: 'Inicia sesión para ver esta página.',
  },
  unknownRoute: {
    'zh-Hant': '找不到這個頁面，請先登入。',
    en: 'Page not found. Please sign in.',
    ja: 'ページが見つかりません。ログインしてください。',
    ko: '페이지를 찾을 수 없습니다. 로그인해 주세요.',
    es: 'Página no encontrada. Inicia sesión.',
  },
} as const

export function resolveSignedOutHash(
  rawHash: string,
  options: { hasDedicatedReturn?: boolean } = {},
): { returnHash: string | null; notice: string | null } {
  if (options.hasDedicatedReturn) return { returnHash: null, notice: null }
  const trimmed = rawHash.trim()
  if (!trimmed || trimmed === '#') return { returnHash: null, notice: null }
  const canonical = canonicalHash(trimmed)
  if (
    canonical === '#home' ||
    /^#join\/(?:supplier|showcase|tasks)$/.test(canonical) ||
    /^#(?:reset-password|verify-email|change-email)\//.test(canonical)
  ) {
    return { returnHash: null, notice: null }
  }
  if (safePortalReturn(canonical)) return { returnHash: canonical, notice: LANDING_COPY.signInRequired['zh-Hant'] }
  return { returnHash: null, notice: LANDING_COPY.unknownRoute['zh-Hant'] }
}

export function resolvePostSignInHash(currentHash: string, pendingReturnHash?: string | null): string | null {
  const trimmed = currentHash.trim()
  const canonical = trimmed && trimmed !== '#' ? canonicalHash(trimmed) : ''
  if (canonical && /^#join\/(?:supplier|showcase|tasks)$/.test(canonical)) return canonical
  if (pendingReturnHash && safePortalReturn(pendingReturnHash)) return pendingReturnHash
  if (canonical && safePortalReturn(canonical)) return canonical
  return canonical ? '#home' : null
}

function MemberApp({initialGoogleCallback,storefront}:PortalEntry) {
  const [googleCallback,setGoogleCallback]=useState(initialGoogleCallback);
  const {t}=useLanguage()
  const [phase, setPhase] = useState<'boot' | 'login' | 'ready'>(initialGoogleCallback?'login':'boot')
  const [needsName,setNeedsName]=useState(false)
  const [choosingGuild,setChoosingGuild]=useState(false)
  const [session, setSession] = useState<SessionPayload | null>(null)
  const [member,setMember]=useState<Awaited<ReturnType<typeof memberEntry>>|{error:unknown}>()
  useEffect(() => {
    if (!session || !mayHaveGuestTesterProgress()) return;
    let active = true; const generation = client.sessionGeneration;
    void import('./modules/tester-map/import-progress').then(({importGuestTesterProgress}) => {
      if (active && client.sessionGeneration === generation) return importGuestTesterProgress(client);
    }).catch(() => { /* Keep guest progress; the tester map offers the same import retry. */ });
    return () => { active = false };
  }, [session?.user.user_id, session?.csrf_token])
  const [bootError, setBootError] = useState<ActionError | null>(null)
  const [loginNotice, setLoginNotice] = useState<string | null>(null)
  const [publicReturnNotice, setPublicReturnNotice] = useState<string | null>(null)
  const [site, setSite] = useState<SiteConfig | null>(null)
  const [onboarding, setOnboarding] = useState<OnboardingView | null>(null)
  const [gateError, setGateError] = useState('')
  const [exploring,setExploring]=useState(true)
  const [resetToken,setResetToken]=useState(resetTokenFromHash)
  const [emailVerificationToken,setEmailVerificationToken]=useState(()=>/^#verify-email\/([A-Za-z0-9_-]{43})$/.exec(window.location.hash)?.[1]??null);
  const [publicEventId,setPublicEventId]=useState(eventIdFromLocation)
  const [eventLoginRequested,setEventLoginRequested]=useState(eventLoginFromLocation)
  const [locationHash,setLocationHash]=useState(currentLegacyHash)
  const [profileLoginRequested,setProfileLoginRequested]=useState(()=>window.history.state?.freedomProfileLogin===window.location.hash);
  const profileRoute=parseProfileRoute(locationHash);
  const beginProfileLogin=()=>{window.history.pushState({...window.history.state,freedomProfileLogin:window.location.hash},'');setProfileLoginRequested(true);};
  const returnToProfile=()=>{if(window.history.state?.freedomProfileLogin===window.location.hash)window.history.back();else setProfileLoginRequested(false);};
  useEffect(()=>{const update=()=>setProfileLoginRequested(window.history.state?.freedomProfileLogin===window.location.hash);window.addEventListener('popstate',update);window.addEventListener('hashchange',update);return()=>{window.removeEventListener('popstate',update);window.removeEventListener('hashchange',update);};},[]);
  const [entryIntent,setEntryIntent]=useState<EntryIntent|null>(entryIntentFromHash)
  const [siteLoaded,setSiteLoaded]=useState(false)
  const [testerLoginRequested,setTesterLoginRequested]=useState(false)
  const beginTesterLogin=()=>setTesterLoginRequested(true)
  const [launchpadLoginRequested,setLaunchpadLoginRequested]=useState(false)
  const [sharedCardToken,setSharedCardToken]=useState(memberCardFromLocation)
  const [memberLoginRequested,setMemberLoginRequested]=useState(false)
  const returnToWorkshop=()=>{window.history.replaceState(null,'','/#home');setSharedCardToken(null);setMemberLoginRequested(false);window.dispatchEvent(new HashChangeEvent('hashchange'));}
  const editOwnCard=()=>{window.history.replaceState(null,'','/#account');setSharedCardToken(null);setMemberLoginRequested(false);window.dispatchEvent(new HashChangeEvent('hashchange'));}
  useEffect(()=>{const changed=()=>{setSharedCardToken(memberCardFromLocation());setMemberLoginRequested(false)};window.addEventListener('popstate',changed);return()=>window.removeEventListener('popstate',changed)},[])
  useEffect(()=>{const changed=()=>setResetToken(resetTokenFromHash());window.addEventListener('hashchange',changed);return()=>window.removeEventListener('hashchange',changed)},[])
  useEffect(()=>{const changed=()=>setEmailVerificationToken(/^#verify-email\/([A-Za-z0-9_-]{43})$/.exec(window.location.hash)?.[1]??null);window.addEventListener('hashchange',changed);return()=>window.removeEventListener('hashchange',changed)},[]);
  useEffect(()=>{const changed=()=>{setLocationHash(legacyHash(replaceLegacyAddress()));setEntryIntent(entryIntentFromHash());setPublicEventId(eventIdFromLocation());setEventLoginRequested(eventLoginFromLocation());setTesterLoginRequested(false);setLaunchpadLoginRequested(false)};window.addEventListener('hashchange',changed);window.addEventListener('popstate',changed);return()=>{window.removeEventListener('hashchange',changed);window.removeEventListener('popstate',changed)}},[])
  const sessionGeneration = useRef(0)
  const pendingMemberReturnRef = useRef<string | null>(null)
  const gateRead = useRef(0)
  const entryRoute = useRef(0)
  const loadOnboarding = useCallback(async () => {
    if (!session) return
    const route = entryRoute.current
    const request = ++gateRead.current, generation = sessionGeneration.current, login = client.sessionGeneration
    const current = () => request === gateRead.current && generation === sessionGeneration.current && login === client.sessionGeneration
    setGateError('')
    try {
      const value = await client.get<OnboardingView>('/me/onboarding')
      if (!current()) return
      const {tab} = resolvePortalRoute(window.location.hash)
      if ((!value.required || value.completed) && route === entryRoute.current) {
        if (tab === 'home' || tab === 'messages') offerHomeEntry(client, session.user.user_id, value, readRecentEvents(client))
        if (tab === 'positioning') offerPositioningEntry(client, session.user.user_id, value)
      }
      setOnboarding(value)
    } catch (error) {
      if (current()) setGateError(describeError(error).message)
    }
  }, [session])
  useEffect(() => () => { entryRoute.current++; dropMemberEntry(client) }, [session, locationHash])
  const loadSite=useCallback(() => { void client.get<SiteConfig>('/site?projection=flags').then(value => { setSite(value); setSiteLoaded(true) }).catch(() => { setSite(null); setSiteLoaded(true) }) }, [])
  useEffect(loadSite,[loadSite])
  useEffect(() => { if (session) void loadOnboarding(); else setOnboarding(null) }, [session, loadOnboarding])
  useEffect(() => {
    if (!session || !onboarding || onboarding.required && !onboarding.completed || !entryIntent) return
    // Only a chosen entry is forwarded, after the server confirms that the joining gate is complete.
    if(/^#join\/(?:supplier|showcase|tasks)$/.test(window.location.hash)){
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${entryIntent}`)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    }
    setEntryIntent(null)
  }, [session, onboarding, entryIntent])

  const applySession = useCallback((next: SessionPayload & {needs_display_name?:boolean}) => {
    // Public reading can resume before the member workspace's onboarding gate.
    const postReturn=window.location.pathname==='/'&&currentLegacyHash()==='#account'?publicPostReturn(window.location.search):null
    if(postReturn){window.location.replace(postReturn);return}
    const memberReturn=window.location.pathname==='/'?memberPostReturn(window.location.search,currentLegacyHash()):null
    if(memberReturn){window.history.replaceState(null,'',memberReturn);window.dispatchEvent(new HashChangeEvent('hashchange'))}
    else{
      const targetHash=resolvePostSignInHash(window.location.hash,pendingMemberReturnRef.current)
      pendingMemberReturnRef.current=null
      if(targetHash&&window.location.hash!==targetHash){
        window.history.replaceState(window.history.state,'',`${window.location.pathname}${window.location.search}${targetHash}`)
        setLocationHash(targetHash)
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      }
    }
    if(eventLoginFromLocation()){
      const state={...window.history.state};delete state.freedomEventLogin;delete state.freedomEventAuthMode
      window.history.replaceState(Object.keys(state).length?state:null,'')
    }
    if(window.history.state?.freedomProfileLogin){const state={...window.history.state};delete state.freedomProfileLogin;window.history.replaceState(state,'');}
    setProfileLoginRequested(false);setTesterLoginRequested(false);
    sessionGeneration.current += 1
    client.csrfToken = next.csrf_token
    setSharingDraftAccount(next.user.user_id, client.sessionGeneration)
    setOnboarding(null)
    setNeedsName(next.needs_display_name===true)
    setChoosingGuild(false)
    setExploring(!onboardingStarted(next.user.user_id))
    // Resolve both exports together. Nested lazy reveals otherwise wait for React's timer.
    void memberEntry().then(setMember,error=>setMember({error}))
    setSession(next)
    setEventLoginRequested(false)
    setPhase('ready')
    setBootError(null)
    setLoginNotice(null)
  }, [])

  const toLogin = useCallback((notice?: string) => {
    window.dispatchEvent(new Event('freedom-game-console-session-end'))
    sessionGeneration.current += 1
    client.csrfToken = null
    setSharingDraftAccount(null, client.sessionGeneration)
    setOnboarding(null)
    setExploring(true)
    setSession(null)
    setPhase('login')
    if (notice) setLoginNotice(notice)
  }, [])

  const bootstrap = useCallback(async () => {
    setPhase('boot')
    setBootError(null)
    function anonymous(){
      const sharedPost=window.location.pathname==='/'?anonymousSharedPost(window.location.search,currentLegacyHash()):null
      if(sharedPost){window.location.replace(sharedPost);return}
      toLogin()
    }
    try {
      const entryUrl = window.location.href, generation = sessionGeneration.current
      const next = await takePortalSession()
      if(!next){anonymous();return}
      const skillReturn = !window.location.hash && window.location.pathname === '/' ? skillAcquisitionFromSearch(window.location.search) : null
      if (skillReturn) {
        const allowed = await validateSkillReturn(skillReturn)
        if (generation !== sessionGeneration.current) return
        if (window.location.href === entryUrl && allowed) { window.location.assign(skillReadingPath(skillReturn)!); return }
      }
      applySession(next)
    } catch (err) {
      if (err instanceof ApiError && err.accessExpired) {
        setLoginNotice(null)
        setBootError(describeError(err))
        setPhase('login')
        return
      }
      if (err instanceof ApiError && err.unauthorized) {
        anonymous()
        return
      }
      setBootError(describeError(err))
      setPhase('login')
    }
  }, [applySession, toLogin])

  useEffect(() => {
    client.onUnauthorized = () => {
      if (client.accessExpired) {
        window.dispatchEvent(new Event('freedom-game-console-session-end'))
        sessionGeneration.current += 1
        client.csrfToken = null
        setSharingDraftAccount(null, client.sessionGeneration)
        setOnboarding(null)
        setSession(null)
        setLoginNotice(null)
        setBootError({ message: MEMBER_ACCESS_EXPIRED_MESSAGE, network: false, conflict: false, accessExpired: true })
        setPhase('login')
        return
      }
      toLogin('登入已過期，請重新登入。')
    }
    if(!initialGoogleCallback)void bootstrap()
    return () => {
      client.onUnauthorized = null
    }
  }, [bootstrap, toLogin])

  // A request owned by an unmounted workspace may finish after re-login.
  const renderedSessionGeneration = sessionGeneration.current
  const leaveCurrentSession = useCallback((notice?: string) => {
    if (sessionGeneration.current === renderedSessionGeneration) toLogin(notice)
  }, [renderedSessionGeneration, toLogin])
  const onSessionExpired = useCallback(() => leaveCurrentSession('登入已過期，請重新登入。'), [leaveCurrentSession])
  // Explicit sign-out scrubs the pending return ref, URL hash, and top-level hash state so the next member lands on home.
  // Session expiry keeps leaveCurrentSession directly so the same member can re-authenticate and return to their page.
  const finishExplicitSignOut = useCallback(() => {
    pendingMemberReturnRef.current = null
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setLocationHash('')
    leaveCurrentSession()
  }, [leaveCurrentSession])
  const eventLogin=(mode:'login'|'register'='login')=>{
    const destination=eventReturnPath();if(!destination)return;
    // Scrub unallowlisted query/fragment data before creating any auth history entry.
    window.history.replaceState(null,'',destination);
    setLocationHash(legacyHash(replaceLegacyAddress()));setPublicEventId(eventIdFromLocation());
    window.history.pushState({freedomEventLogin:window.location.href,freedomEventAuthMode:mode},'');
    setEventLoginRequested(true);
  };
  const returnToEvent=()=>{if(eventLoginFromLocation())window.history.back();else setEventLoginRequested(false)};

  if (phase === 'boot'||googleCallback&&!siteLoaded||phase==='ready'&&!member) {
    // No demo banner here: the flags can answer before the session, and a banner arriving above this line would push it down.
    return (
      <div className="app-frame">
        <div className="centered">
          <p className="muted" role="status">
            正在確認登入狀態…
          </p>
        </div>
      </div>
    )
  }
  if(!googleCallback&&!resetToken&&publicEventId&&readEventParticipationToken(locationHash)&&!eventLoginRequested)return <PublicEventPage client={client} id={publicEventId} participationEnabled={site?.event_participation_enabled===true} onLogin={()=>eventLogin()}/>;

  const emailChangeToken=/^#change-email\/([A-Za-z0-9_-]{43})$/.exec(locationHash)?.[1];
  if(emailChangeToken)return <PageLoadBoundary key={emailChangeToken} label="確認變更登入 Email"><EmailChangeConfirm client={client} token={emailChangeToken}/></PageLoadBoundary>;
  if(emailVerificationToken)return <PageLoadBoundary key={emailVerificationToken} label="驗證登入信箱"><EmailVerificationConfirm client={client} token={emailVerificationToken}/></PageLoadBoundary>;
  if (resetToken || phase !== 'ready' || !session) {
    // Authentication callbacks take precedence over every guest publication entry.
    const publicToolRoute=resolvePortalRoute(window.location.hash);
    const catalogGuild=guildKeyFromHash(window.location.hash);
    if(!googleCallback&&!resetToken&&catalogGuild&&(guildActionFromHash(publicToolRoute.hash)==='tools'||TOOL_ONLY_GUILDS.some(key=>key===catalogGuild)&&[undefined,'start'].includes(guildActionFromHash(publicToolRoute.hash)))&&!publicToolRoute.toolId)return <main className="main stack"><BrandPoster compact slot="main"/><PageLoadBoundary label="公會工具"><RegisteredTools guildKey={catalogGuild} site={site}/></PageLoadBoundary></main>;
    const publicTool=publicToolRoute.guildKey&&publicToolRoute.toolId?guildTool(publicToolRoute.guildKey,publicToolRoute.toolId):undefined;
    if(!googleCallback&&!resetToken&&publicToolRoute.guildKey&&publicToolRoute.toolId&&!publicTool)return <main className="main stack"><BrandPoster compact slot="main"/><PageLoadBoundary label="公會工具"><RegisteredTools guildKey={publicToolRoute.guildKey} toolId={publicToolRoute.toolId}/></PageLoadBoundary></main>;
    if(!googleCallback&&!resetToken&&publicTool&&(['arcade','village'].includes(publicTool.tool_id)||publicTool.tool_id==='tester-map'&&!testerLoginRequested))return <main className="main stack"><BrandPoster compact slot="main"/>
      {publicTool.tab&&<header className="topbar"><h1>{t(`nav.${publicTool.tab}`)}</h1><PageTools pageId={publicTool.tab} client={client}/></header>}
      {publicTool.tool_id==='tester-map'?<a className="btn btn-secondary btn-small tester-map-back" href={canonicalHash('#tester-map')} onClick={event=>{event.preventDefault();beginTesterLogin();}}>{t('testerMap.back')}</a>:publicTool.tool_id==='village'?<a className="btn btn-secondary btn-small" href="#home">{t('nv.back')}</a>:null}
      <PageLoadBoundary label={publicTool.title}><RegisteredTools guildKey={publicTool.guild_key} tool={publicTool} site={site}><PageLoadBoundary label={publicTool.title}>{publicTool.tool_id==='arcade'?<Arcade/>:publicTool.tool_id==='village'?<NewbieVillage/>:<TesterMap reportClient={client} onLogin={beginTesterLogin}/>}</PageLoadBoundary></RegisteredTools></PageLoadBoundary></main>;
    if(!googleCallback&&!resetToken&&!profileLoginRequested&&profileRoute?.kind==='visitor'&&canOpenGuestProfile(locationHash,window.location.search))return <div className="app-frame"><main className="main stack"><BrandPoster compact slot="main"/><h1>個人頁</h1><VisitorProfile client={client} id={profileRoute.id} onLogin={beginProfileLogin}/><a className="btn btn-secondary btn-small" href="#home">返回自由工坊</a></main></div>;
    if(!googleCallback&&!resetToken&&sharedCardToken&&!memberLoginRequested)return <PublicMemberPage client={client} token={sharedCardToken} onLogin={()=>setMemberLoginRequested(true)} onReturn={returnToWorkshop}/>;
    if(!googleCallback&&!resetToken&&locationHash.split('?')[0]==='#community-hub')return <div className="app-frame"><main className="main stack"><BrandPoster compact slot="main"/><header className="topbar"><h1>{t('nav.community-hub')}</h1><PageTools pageId="community-hub" client={client}/></header><a className="btn btn-secondary btn-small community-hub-back" href="#home">{t('communityHub.back')}</a><PageLoadBoundary label={t('nav.community-hub')}><CommunityHub/></PageLoadBoundary></main></div>;
    if(!googleCallback&&!resetToken&&locationHash.split('?')[0]==='#community-search'){
      if(!siteLoaded)return <div className="app-frame"><div className="centered"><p className="muted" role="status">正在確認公開頁面…</p></div></div>;
      if(site?.community_search_enabled===true)return <div className="app-frame"><main className="main stack"><BrandPoster compact slot="main"/><header className="topbar"><h1>搜尋社群內容</h1><PageTools pageId="community-search" client={client}/></header><a className="btn btn-secondary btn-small community-search-action" href="#home">返回登入</a><PageLoadBoundary label="搜尋社群內容"><CommunitySearch client={client} authKey={null}/></PageLoadBoundary></main></div>;
    }
    if(!googleCallback&&!resetToken&&publicEventId&&!eventLoginRequested)return <PublicEventPage client={client} id={publicEventId} revalidatePublic={site?.community_discovery_enabled===true} participationEnabled={site?.event_participation_enabled===true} onLogin={()=>eventLogin()} onJoin={site?.registration_enabled?()=>eventLogin('register'):undefined}/>;
    const launchpadKey=guildKeyFromHash(locationHash);
    if(!googleCallback&&!resetToken&&launchpadKey&&site?.guild_launchpad_enabled===true&&!launchpadLoginRequested)return <PageLoadBoundary label="自由工坊" resetKey={launchpadKey}><PublicGuildLaunchpad key={launchpadKey} client={client} guildKey={launchpadKey} entryAction={guildActionFromHash(locationHash)} onLogin={()=>setLaunchpadLoginRequested(true)} pageTools={<PageTools pageId="guilds" compact/>}/></PageLoadBoundary>;
    if(!resetToken&&launchpadKey&&!siteLoaded)return <div className="app-frame"><div className="centered"><p className="muted" role="status">正在確認公開頁面…</p></div></div>;
    const onReturnToGuild=!resetToken&&launchpadKey&&launchpadLoginRequested&&site?.guild_launchpad_enabled===true?()=>setLaunchpadLoginRequested(false):undefined;
    const onReturnToEvent=!resetToken&&publicEventId&&eventLoginRequested?returnToEvent:undefined;
    const hasDedicatedReturn=Boolean(
      resetToken||entryIntent||onReturnToGuild||onReturnToEvent||
      (profileLoginRequested&&profileRoute?.kind==='visitor')||sharedCardToken||
      (window.location.pathname==='/'&&currentLegacyHash()==='#account'&&Boolean(publicPostReturn(window.location.search)))||
      (window.location.pathname==='/'&&Boolean(memberPostReturn(window.location.search,currentLegacyHash())))||
      Boolean(publicShareReturnPath(new URLSearchParams(window.location.search).get('return_to')) ?? publicDiscoveryPath(new URLSearchParams(window.location.search).get('return_to')))||
      Boolean(skillAcquisitionFromSearch(window.location.search))||
      Boolean(storefront?.storefrontReturnFromSearch(window.location.search) ?? null)
    );
    const signedOutRoute=resolveSignedOutHash(locationHash,{hasDedicatedReturn});
    if(signedOutRoute.returnHash)pendingMemberReturnRef.current=signedOutRoute.returnHash;
    else if(!locationHash||canonicalHash(locationHash)==='#home')pendingMemberReturnRef.current=null;
    return (
      <div className="app-frame">
        {site?.demo_accounts_enabled && <DemoBanner />}
        {sharedCardToken&&<button type="button" className="btn btn-ghost" onClick={()=>setMemberLoginRequested(false)}>返回邀請名片</button>}
        {profileLoginRequested&&profileRoute?.kind==='visitor'&&<button type="button" className="btn btn-secondary btn-small" onClick={returnToProfile}>取消登入，返回個人頁</button>}
        <LoginView storefront={storefront}
          site={site} siteLoaded={siteLoaded} reloadSite={loadSite}
          initialMode={eventLoginRequested&&site?.registration_enabled&&window.history.state?.freedomEventAuthMode==='register'?'register':'login'}
          googleCallback={googleCallback}
          notice={loginNotice??signedOutRoute.notice}
          memberReturnHash={signedOutRoute.returnHash}
          bootError={bootError}
          onRetrySession={() => void bootstrap()}
          onLoggedIn={(next, returnNotice) => { setGoogleCallback(null);applySession(next); setPublicReturnNotice(returnNotice ?? null) }}
          onReturnToGuild={onReturnToGuild}
          onReturnToEvent={onReturnToEvent}
          entryIntent={entryIntent}
          onChooseEntry={intent=>{setEntryIntent(intent);if(!window.location.hash||window.location.hash==='#home'||!safePortalReturn(window.location.hash))window.location.hash=`join/${intent}`}}
          resetToken={resetToken}
          onCancelReset={()=>{clearResetHash();setResetToken(null)}}
          onPasswordReset={next=>{clearResetHash();setResetToken(null);if(next)applySession(next);else toLogin('密碼已重設。請使用新密碼登入，並輸入驗證器代碼或備用碼。')}}
        />
      </div>
    )
  }

  if('error' in member!)throw member.error
  const {MemberProviders,MemberWorkspace}=member!
  const deferred=site?.email_code_login_enabled===true&&onboarding?.required&&!onboarding.completed&&
    !choosingGuild&&(isShareRoute(locationHash)||Boolean(publicEventId))
  if(needsName)return <DisplayNamePrompt client={client} session={session} onDone={next=>{if(next)setSession(next);setNeedsName(false)}}/>
  return (
    <PageLoadBoundary label="自由工坊">
    <MemberProviders key={`${session.user.user_id}:${client.sessionGeneration}`} session={session} site={site}>
    {publicReturnNotice && <p className="banner banner-info" role="status">{publicReturnNotice}</p>}
    {!deferred&&publicEventId&&onboarding?.required&&!onboarding.completed&&<p className="banner banner-info" role="status">完成加入公會後會返回這場活動，完整定位可稍後補做。返回後仍需自行確認報名，不會自動參加。</p>}
    {!onboarding ? <div className="centered"><div className="card stack"><h1>自由工坊</h1>{gateError ? <><p role="alert">{gateError}</p><button className="btn btn-primary" onClick={() => void loadOnboarding()}>重新載入定位進度</button></> : <p role="status">正在確認你的定位旅程…</p>}</div></div>
    : deferred ? <PageLoadBoundary label="自由工坊" resetKey={locationHash}>
      <DeferredParticipation key={locationHash} client={client} session={session} hash={locationHash} eventId={publicEventId}
        participationEnabled={site?.event_participation_enabled===true} onChooseGuild={()=>setChoosingGuild(true)}
        onLogout={()=>void client.logout(crypto.randomUUID()).then(()=>finishExplicitSignOut()).catch(error=>setGateError(describeError(error).message))}/>
      {gateError&&<p role="alert">{gateError}</p>}
    </PageLoadBoundary>
    : onboarding.required && !onboarding.completed && site?.commerce_checkout_enabled===true && locationHash==='#reservations' ? <div className="app-frame"><main className="main stack"><BrandPoster compact slot="main"/><div className="card stack"><h1>我的訂單</h1><PageLoadBoundary label="我的訂單"><HostedOrderPage key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} locationHash={locationHash} registerLeave={()=>{}} replaceLocation={()=>{}} checkoutOrders={{userId:session.user.user_id,csrfToken:session.csrf_token,readOnly:true,onSessionExpired:()=>leaveCurrentSession('登入已過期，請重新登入。')}}/></PageLoadBoundary><div className="actions"><a className="btn btn-small btn-ghost" href="/#home">返回工坊</a></div></div></main></div>
    : onboarding.required && !onboarding.completed ? exploring&&!onboardingStarted(session.user.user_id)
      ? <WelcomePreview client={client} name={session.user.display_name} entryLabel={publicEventId?'原本的活動報名':entryIntent?t(`intent.${entryIntent}`):undefined} onCompleted={()=>{rememberOnboarding(session.user.user_id,false);void loadOnboarding()}} onStart={()=>{rememberOnboarding(session.user.user_id,true);setExploring(false)}} onLogout={() => void client.logout(crypto.randomUUID()).then(() => finishExplicitSignOut()).catch(error => setGateError(describeError(error).message))}/>
      : <Onboarding client={client} initial={onboarding} profileName={session.user.display_name} onExplore={()=>{rememberOnboarding(session.user.user_id,false);setExploring(true)}} onCompleted={() => { rememberOnboarding(session.user.user_id,false);if(window.location.hash&&!safePortalReturn(window.location.hash))window.location.hash = 'home'; void loadOnboarding() }} onLogout={() => void client.logout(crypto.randomUUID()).then(() => finishExplicitSignOut()).catch(error => setGateError(describeError(error).message))}/>
    : sharedCardToken ? <PublicMemberPage client={client} token={sharedCardToken} session={session} onLogin={()=>{}} onReturn={returnToWorkshop} onEdit={editOwnCard}/> : <>
    <MemberWorkspace key={`${session.user.user_id}:${client.sessionGeneration}`}
      site={site}
      session={session}
      onLoggedOut={finishExplicitSignOut}
      onSessionExpired={onSessionExpired}
    />
    </>}
    </MemberProviders>
    </PageLoadBoundary>
  )
}

function LoginEntryBrand() {
  return <img className="login-entry-logo" src="/brand/freedom-workshop-compact-transparent.webp" alt="自由工坊" width="396" height="132" fetchPriority="high"/>;
}

export function isPublicShareReturn(path: string | null): path is string {
  return publicShareReturnPath(path) !== null
}

// Join and the purpose entries move focus to the email field on the next frame. A member who is
// already in one of the form's fields by then stays there, so what they type is not split between
// two fields.
function memberInFormField(form: HTMLFormElement | null) {
  const active = document.activeElement
  return Boolean(active && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName) && form?.contains(active))
}

function reloadGuestSite(){window.location.reload()}

function warmMemberOnInput(card:HTMLElement|null){
  if(!card)return
  const warm=()=>void memberEntry().catch(()=>{ /* PageLoadBoundary handles the import on success. */ })
  card.addEventListener('input',warm,{once:true})
  return ()=>card.removeEventListener('input',warm)
}

export function LoginView({
  storefront,
  site, siteLoaded=true, reloadSite=reloadGuestSite,
  initialMode='login',
  googleCallback,
  notice,
  memberReturnHash=null,
  bootError,
  onRetrySession,
  onLoggedIn,
  entryIntent,
  onChooseEntry,
  resetToken,
  onCancelReset,
  onPasswordReset,
  onReturnToGuild,
  onReturnToEvent,
}: {
  storefront?:PortalEntry['storefront']
  site: SiteConfig | null
  siteLoaded?:boolean
  reloadSite?:()=>void
  initialMode?:'login'|'register'
  googleCallback?:GoogleCallbackEntry|null
  notice: string | null
  memberReturnHash?: string | null
  bootError: ActionError | null
  onRetrySession: () => void
  onLoggedIn: (session: SessionPayload, returnNotice?: string) => void
  entryIntent: EntryIntent | null
  onChooseEntry: (intent: EntryIntent) => void
  resetToken:string|null
  onCancelReset:()=>void
  onPasswordReset:(session?:SessionPayload)=>void
  onReturnToGuild?:()=>void
  onReturnToEvent?:()=>void
}) {
  const [passwordMode,setPasswordMode]=useState(false)
  const [mode, setMode] = useState<'login' | 'register' | 'request-reset'>(initialMode)
  const [returnPath] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get('return_to')
    return publicShareReturnPath(raw) ?? publicDiscoveryPath(raw)
  })
  const [skillReturn] = useState(() => skillAcquisitionFromSearch(window.location.search))
  const [skillEntryUrl] = useState(() => window.location.href)
  const skillReturnRequest = useRef<AbortController | null>(null)
  const [storefrontReturn] = useState(() => storefront?.storefrontReturnFromSearch(window.location.search) ?? null)
  const postEntryUrl=window.location.href
  const postReturnPath=!resetToken&&window.location.pathname==='/'&&currentLegacyHash()==='#account'?publicPostReturn(window.location.search):null
  const memberPostPath=!resetToken&&window.location.pathname==='/'?memberPostReturn(window.location.search,currentLegacyHash()):null
  const authEpoch = useRef(0)
  const emailInput = useRef<HTMLInputElement>(null)
  const authForm = useRef<HTMLFormElement>(null)
  const discoveryEnabled = site?.community_discovery_enabled === true && !resetToken && !onReturnToEvent
  const join = useCallback(() => {
    setPasswordMode(false);setMode('register'); setError(null); setResetNotice('')
    requestAnimationFrame(() => {
      if (memberInFormField(authForm.current)) return
      authForm.current?.scrollIntoView({ block: 'start' }); emailInput.current?.focus({ preventScroll: true })
    })
  }, [])
  useEffect(() => { if ((discoveryEnabled||postReturnPath||(!resetToken&&skillReturn)) && site?.registration_enabled && new URLSearchParams(window.location.search).get('join') === '1') join() }, [discoveryEnabled,postReturnPath,site?.registration_enabled,resetToken,skillReturn,join])
  const activeMode=resetToken?'confirm-reset':mode
  const storefrontReturnEnabled = site?.commerce_checkout_enabled === true && !resetToken
  useEffect(() => () => { authEpoch.current++; skillReturnRequest.current?.abort() }, [activeMode])
  useEffect(() => {
    if(!postReturnPath&&!memberPostPath)return
    const moved=()=>{authEpoch.current++}
    window.addEventListener('hashchange',moved);window.addEventListener('popstate',moved)
    return()=>{window.removeEventListener('hashchange',moved);window.removeEventListener('popstate',moved)}
  },[postReturnPath,memberPostPath])
  useEffect(()=>{
    if(!googleCallback)return;
    const moved=()=>{authEpoch.current++;skillReturnRequest.current?.abort()};
    window.addEventListener('hashchange',moved);window.addEventListener('popstate',moved);
    return()=>{window.removeEventListener('hashchange',moved);window.removeEventListener('popstate',moved)};
  },[googleCallback]);
  const [nickname, setNickname] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword,setConfirmPassword]=useState('')
  const [totpRequired,setTotpRequired]=useState(false)
  const [loginCode,setLoginCode]=useState('')
  const codeInput=useRef<HTMLInputElement>(null)
  // Only credential/mode changes invalidate a challenge, not code entry itself.
  useEffect(()=>{
    if(totpRequired)setTotpRequired(false)
    if(loginCode)setLoginCode('')
  },[activeMode,email,password])
  const [resetNotice,setResetNotice]=useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const {language,t}=useLanguage()
  const errorDetails=error?{...describeError(error),message:totpRequired&&error instanceof ApiError&&error.status===401&&!error.accessExpired?t('error.totpInvalid'):authErrorMessage(error,language)}:null

  async function completeSession(session:SessionPayload,epoch:number,registered:boolean) {
      if (!session?.user || !session.csrf_token) {
        throw new Error('登入回應不完整')
      }
      if (epoch !== authEpoch.current) return
      if(postReturnPath||memberPostPath){
        if(window.location.href!==postEntryUrl)return
        if(postReturnPath){window.location.assign(postReturnPath);return}
        onLoggedIn(session);return
      }
      if (storefront && storefrontReturnEnabled && storefrontReturn) {
        const allowed = await storefront.successfulStorefrontReturn(storefrontReturn, session)
        if (epoch !== authEpoch.current) return
        if (allowed) { window.location.assign(storefrontReturn); return }
        onLoggedIn(session, registered
          ? '帳號已建立。原本的商店目前無法確認或已停止公開，你仍可繼續逛工坊。'
          : '登入成功。原本的商店目前無法確認或已停止公開，你仍可繼續逛工坊。')
      } else if (skillReturn) {
        // Same-document Back/Forward can retain this form while changing the entry.
        if (window.location.href !== skillEntryUrl) { onLoggedIn(session); return }
        const controller = new AbortController(); skillReturnRequest.current?.abort(); skillReturnRequest.current = controller
        const allowed = await validateSkillReturn(skillReturn, {signal: controller.signal})
        if (epoch !== authEpoch.current || controller.signal.aborted) return
        if (window.location.href !== skillEntryUrl) { onLoggedIn(session); return }
        if (allowed) { window.location.assign(skillReadingPath(skillReturn)!); return }
        onLoggedIn(session, t('auth.skillReturnUnavailable'))
      } else if (isPublicShareReturn(returnPath)) {
        let allowed = false
        try {
          const response = await fetch(returnPath, { cache: 'no-store', credentials: 'omit', redirect: 'error' })
          allowed = response.ok && response.headers.get('content-type')?.includes('text/html') === true
        } catch { /* Auth succeeded even when original content cannot be checked. */ }
        if (epoch !== authEpoch.current) return
        if (allowed) { window.location.assign(returnPath); return }
        onLoggedIn(session, '原本的公開內容目前無法確認或已停止公開，你仍可繼續逛工坊。')
      } else if (registered && discoveryEnabled && returnPath) {
        let allowed = false
        try { allowed = await validatePublicReturn(returnPath) } catch { /* Registration succeeded even when original content cannot be checked. */ }
        if (googleCallback && epoch !== authEpoch.current) return
        if (allowed) { window.location.assign(returnPath); return }
        onLoggedIn(session, '帳號已建立。原本的公開內容目前無法確認或已停止公開，你仍可繼續逛工坊。')
      } else onLoggedIn(session)
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    const epoch = authEpoch.current
    try {
      if(activeMode==='request-reset'){
        await client.post('/auth/reset/request',{email:email.trim()},{skipAuthHandler:true})
        setResetNotice('若此信箱有可用帳號，且寄送服務正常，請在 30 分鐘內查看重設連結。')
        return
      }
      if(activeMode==='confirm-reset'){
        if(password!==confirmPassword)throw new Error('兩次輸入的新密碼不一致。')
        const session=await client.post<SessionPayload|{reset:true;totp_required:true;expires_after_minutes:number}>('/auth/reset/confirm',{token:resetToken,password},{skipAuthHandler:true,suppressConsole:true})
        if(session&&'reset' in session&&session.reset&&session.totp_required){
          setPassword('');setConfirmPassword('');setPasswordMode(true);setMode('login')
          onPasswordReset()
          return
        }
        if(!session||!('user' in session))throw new Error('登入回應不完整')
        if(!session?.user||!session.csrf_token)throw new Error('登入回應不完整')
        onPasswordReset(session)
        return
      }
      if(activeMode==='login')void memberEntry().catch(()=>{ /* PageLoadBoundary handles the import on success. */ })
      const session = activeMode === 'register'
        ? await client.register({email:email.trim(),password,nickname:nickname.trim()})
        : await client.login(email.trim(), password, totpRequired?loginCode.trim():undefined)
      await completeSession(session,epoch,activeMode==='register')
    } catch (err) {
      if(activeMode==='login'&&err instanceof ApiError&&err.code==='totp_required'){
        setTotpRequired(true);setLoginCode('')
        requestAnimationFrame(()=>codeInput.current?.focus())
      }else setError(err)
    } finally {
      setPending(false)
    }
  }

  const accessExpired = Boolean(bootError?.accessExpired || errorDetails?.accessExpired)
  const codeEnabled=site?.email_code_login_enabled===true
  const codeForm=codeEnabled&&!passwordMode&&(activeMode==='login'||activeMode==='register')
  const requestReset=site?.password_recovery_enabled?()=>{setMode('request-reset');setError(null);setResetNotice('')}:undefined
  const plain = !resetToken && !returnPath && !skillReturn
    && !storefrontReturn && !postReturnPath && !memberPostPath && !entryIntent
    && !onReturnToGuild && !onReturnToEvent && !accessExpired && !notice && !memberReturnHash
  const isLanding = !discoveryEnabled && plain
  const isPlainLanding = plain && initialMode==='login' && !googleCallback && !bootError && window.location.pathname==='/'
    && new URLSearchParams(window.location.search).get('join')!=='1' && (!window.location.hash||window.location.hash==='#home')
  const wall = discoveryEnabled && isPlainLanding
  const [moreOpened,setMoreOpened]=useState(false)
  const joinPrimaryOnLanding = !codeEnabled && isLanding && activeMode === 'login' && Boolean(site?.registration_enabled)
  const displayNotice = !notice ? null
    : notice === LANDING_COPY.signInRequired['zh-Hant'] ? LANDING_COPY.signInRequired[language]
    : notice === LANDING_COPY.unknownRoute['zh-Hant'] ? LANDING_COPY.unknownRoute[language]
    : language === 'zh-Hant' ? notice : authErrorMessage({ message: notice }, language)
  if(googleCallback)return <main className="login-layout"><section className="login-story"><LoginEntryBrand/></section><div className="login-form-area"><div className="card login-card"><GoogleCallback client={client} entry={googleCallback} onLoggedIn={(next,registered)=>completeSession(next,authEpoch.current,registered)}/></div></div></main>
  if(isPlainLanding&&!siteLoaded)return <p role="status">{t('wall.loading')}</p>
  const tools=<div className="login-entry-tools"><LanguagePicker className="login-language-row"/><InstallAppButton/></div>
  const form=<div className="login-form-area">
      <section ref={warmMemberOnInput} className="card login-card" aria-labelledby="login-heading">
        <header className="login-card-heading"><h2 id="login-heading">{t(accessExpired?'auth.accessExpired':codeForm?site?.registration_enabled?'auth.codeJoin':'auth.codeLogin':activeMode==='register'?'auth.join':activeMode==='request-reset'?'auth.forgot':activeMode==='confirm-reset'?'auth.newPasswordTitle':'auth.login')}</h2></header>
        {onReturnToEvent&&<p className="purpose-next-destination">{codeEnabled?t('auth.backToEvent'):'登入後返回這場活動，再由你確認報名。新帳號先完成加入公會，完整定位可稍後補做。'}</p>}
        {postReturnPath&&<p className="purpose-next-destination"><a href={postReturnPath}>返回貼文繼續閱讀</a><br/>{activeMode==='register'?'建立帳號後會回到這篇貼文，加入公會可稍後完成。':'登入後會回到這篇貼文。'}</p>}
        {memberPostPath&&<p className="purpose-next-destination">登入後會回到指定貼文，並確認你的閱覽權限。</p>}
        {entryIntent&&!accessExpired&&activeMode!=='confirm-reset'&&activeMode!=='request-reset'&&<p className="purpose-next-destination" role="status">{language==='zh-Hant'?`${activeMode==='register'?'加入':'登入'}後前往：${entryIntentLabel(entryIntent)}。`:t('auth.destination',{destination:t(`intent.${entryIntent}`)})}</p>}
        {!skillReturn && isPublicShareReturn(returnPath) && <p className="purpose-next-destination"><a href={returnPath}>返回原本頁面</a><br/>{activeMode==='register'?'建立帳號後會回到這頁，加入公會可稍後完成。':'登入後會回到這頁。'}</p>}
        {!skillReturn && !isPublicShareReturn(returnPath) && discoveryEnabled && returnPath && activeMode === 'register' && <p className="muted">建立帳號後，會先確認並返回原本的公開內容；選公會與完整定位可以稍後再做。</p>}
        {skillReturn && !accessExpired && (activeMode === 'login' || activeMode === 'register') && <div className="purpose-next-destination">
          <p>{t('auth.skillReturnHint')}</p><a href={skillReadingPath(skillReturn)!}>{t('auth.skillReturnRead')}</a>
        </div>}
        {storefrontReturnEnabled && storefrontReturn && activeMode === 'login' && <p className="muted">登入後會返回原本的商店頁面。</p>}
        {storefrontReturnEnabled && storefrontReturn && activeMode === 'register' && <p className="muted">建立帳號後，會先確認並返回原本的商店頁面；選公會與完整定位可以稍後再做。</p>}
        {displayNotice && !accessExpired && (
          <p className="banner banner-info" role="status">
            {displayNotice}
          </p>
        )}
        {bootError && (
          <ErrorPanel error={{...bootError,message:authErrorMessage(bootError,language)}} onReload={onRetrySession} reloadLabel={t('auth.checkSession')} />
        )}
        {errorDetails && <ErrorPanel error={errorDetails} />}
        {resetNotice&&<p className="banner banner-info" role="status">{t('auth.resetNotice')}</p>}
        {!accessExpired&&codeForm&&<EmailCodeForm key={activeMode+postEntryUrl} client={client} email={email} onEmailChange={setEmail}
          registrationEnabled={Boolean(site?.registration_enabled)} onPending={setPending}
          onForgot={requestReset}
          onPassword={()=>{setPasswordMode(true);setMode('login');setError(null)}}
          notice={site?.registration_enabled?<PolicyLinks context="join"/>:undefined}
          onComplete={(next,registered)=>completeSession(next,authEpoch.current,registered)}/>}
        {!accessExpired && !codeForm && <form ref={authForm} className="stack" onSubmit={(event) => void onSubmit(event)}>
          {activeMode==='register'&&<p className="registration-progress">{t('auth.progress')}</p>}
          {activeMode!=='confirm-reset'&&<label className="field">
            <span className="field-label">{t('auth.email')}</span>
            <input
              ref={emailInput}
              name="email"
              type="email"
              inputMode="email" autoCapitalize="none" spellCheck={false}
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={pending}
            />
          </label>}
          {activeMode!=='request-reset'&&<PasswordField key={activeMode}
            label={t(activeMode==='confirm-reset'?'auth.newPassword':'auth.password')}
            value={password} onChange={setPassword} disabled={pending} language={language}
            autoComplete={activeMode==='register'||activeMode==='confirm-reset'?'new-password':'current-password'}
            minLength={activeMode==='register'||activeMode==='confirm-reset'?12:undefined}
            hint={activeMode==='register'||activeMode==='confirm-reset'?t('auth.passwordHint'):undefined}/>}
          {activeMode==='login'&&totpRequired&&<label className="field"><span className="field-label">{t('auth.totpCode')}</span><input ref={codeInput} name="code" type="text" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required maxLength={64} value={loginCode} onChange={event=>setLoginCode(event.target.value)} disabled={pending} aria-describedby="login-totp-hint"/><span id="login-totp-hint" className="field-hint">{t('auth.totpHint')}</span></label>}
          {activeMode==='confirm-reset'&&<label className="field">{t('auth.confirmPassword')}<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)} disabled={pending}/></label>}
          {activeMode==='register'&&<><label className="field"><span className="field-label" id="register-nickname-label">{t('auth.nickname')}</span><input name="nickname" maxLength={60} autoComplete="nickname" aria-labelledby="register-nickname-label" aria-describedby="register-nickname-hint" placeholder={t('auth.optionalName')} value={nickname} onChange={event=>setNickname(event.target.value)} disabled={pending}/><span className="field-hint" id="register-nickname-hint">{t('auth.nicknameHint')}</span></label><p className="field-hint">{t(site?.password_recovery_enabled?'auth.recoveryAvailable':'auth.recoveryUnavailable')}</p></>}
          {activeMode==='request-reset'&&<p className="field-hint">{t('auth.resetHint')}</p>}
          {activeMode==='register'&&<PolicyLinks context="join"/>}
          <button className={`btn ${joinPrimaryOnLanding?'btn-secondary':'btn-primary'}`} type="submit" disabled={pending} aria-busy={pending}>
            {t(pending?'auth.pending':activeMode==='register'?'auth.createExplore':activeMode==='request-reset'?'auth.sendReset':activeMode==='confirm-reset'?'auth.savePassword':'auth.login')}
          </button>
        </form>}
        {!accessExpired&&(activeMode==='login'||activeMode==='register')&&<GoogleSignIn client={client} disabled={pending} showJoinNotice={activeMode==='login'&&site?.registration_enabled===true}/>}
        {onReturnToGuild&&<button type="button" className="btn btn-ghost" disabled={pending} onClick={onReturnToGuild}>返回公會啟動台</button>}
        {onReturnToEvent&&<button type="button" className="btn btn-ghost btn-small" disabled={pending} onClick={onReturnToEvent}>返回活動</button>}
        {!accessExpired&&<div className="login-secondary-actions">
          {codeEnabled&&passwordMode&&activeMode==='login'&&<button type="button" className="btn btn-secondary btn-small" disabled={pending} onClick={()=>{
            setPassword('');setLoginCode('');setTotpRequired(false);setError(null);setResetNotice('');setPasswordMode(false)
          }}>{t('auth.useEmailCode')}</button>}
          {!codeEnabled&&!wall&&!isLanding&&activeMode==='login'&&site?.registration_enabled&&<button type="button" className="btn btn-secondary" disabled={pending} onClick={join}>{LANDING_COPY.freeJoin[language]}</button>}
          {!codeEnabled&&activeMode==='register'&&<button type="button" className="btn btn-secondary" disabled={pending} onClick={()=>{setMode('login');setError(null);setResetNotice('')}}>{t('auth.memberLogin')}</button>}
          {!codeForm&&requestReset&&activeMode==='login'&&<button type="button" className="btn btn-ghost" disabled={pending} onClick={requestReset}>{t('auth.forgotButton')}</button>}
          {activeMode==='request-reset'&&<button type="button" className="btn btn-ghost" disabled={pending} onClick={()=>{setMode('login');setError(null);setResetNotice('')}}>{t('auth.backLogin')}</button>}
          {activeMode==='confirm-reset'&&<button type="button" className="btn btn-ghost" disabled={pending} onClick={onCancelReset}>{t('auth.backLogin')}</button>}
        </div>}
      </section></div>
  const purpose=<PlatformPurpose variant="public" disabled={pending||accessExpired} onAction={target=>{
            if(target!=='supplier'&&target!=='showcase'&&target!=='tasks')return
            onChooseEntry(target);setPasswordMode(false);setMode(site?.registration_enabled?'register':'login');setError(null);setResetNotice('')
            requestAnimationFrame(()=>{if(!memberInFormField(authForm.current))emailInput.current?.focus()})
          }}/>
  const more = !accessExpired&&activeMode!=='confirm-reset'&&<details className="login-more" onToggle={e=>{if(e.currentTarget.open)setMoreOpened(true)}}>
        <summary>{LANDING_COPY.more[language]}</summary>
        {(!wall||moreOpened)&&<div className="login-more-body">
          {!codeForm&&site?.demo_accounts_enabled&&activeMode==='login'&&<aside className="help-box" aria-label={t('auth.demo')}>
            <p>
              {language==='zh-Hant'?<>示範帳號（虛構身分，不是真實人士）。密碼皆為 </>:t('auth.demoHint')} <code>{DEMO_PASSWORD}</code>。
            </p>
            <div className="chip-row">
              {DEMO_ACCOUNTS.map((account,index) => (
                <button
                  key={account.email}
                  type="button"
                  className="chip"
                  disabled={pending}
                  onClick={() => {
                    setEmail(account.email)
                    setPassword(DEMO_PASSWORD)
                  }}
                >
                  {t(index===0?'auth.demoMaker':index===1?'auth.demoReviewer':'auth.demoClient')}
                  <span className="chip-email">{account.email}</span>
                </button>
              ))}
            </div>
          </aside>}
          <EntryResources client={client} communitySearchEnabled={!resetToken&&site?.community_search_enabled===true}/>
          {!discoveryEnabled&&purpose}
          <div className="login-more-tools"><PageTools pageId="registration" compact/></div>
          {!wall&&<RecentEvents/>}
          <p className="login-language-scope field-hint">{t('language.scope')}</p>
          {!wall&&<CommunityLinks/>}
        </div>}
      </details>
  if(wall)return <GuestWallHome brand={<LoginEntryBrand/>} tools={tools} form={form} more={more}
    purpose={purpose} links={<CommunityLinks/>} pending={pending} onDisabled={reloadSite}
    joinLabel={site?.registration_enabled?LANDING_COPY.freeJoin[language]:undefined}
    onOpen={mode=>{
      if(mode==='register'){join();return}
      setMode('login');setError(null);setResetNotice('')
      requestAnimationFrame(()=>{if(!memberInFormField(authForm.current))emailInput.current?.focus()})
    }}/>
  return (
    <main className={`login-layout${discoveryEnabled ? ' discovery-login-layout' : ''}`}>
      {tools}
      {discoveryEnabled ? <section className="login-story discovery-story"><LoginEntryBrand/><PublicDiscovery onJoin={join} registrationEnabled={Boolean(site?.registration_enabled)}/></section> : <section className="login-story"><LoginEntryBrand/><div className="login-story-copy"><h1>{t('auth.headline')}</h1>{joinPrimaryOnLanding && <div className="login-landing-cta"><button type="button" className="btn btn-primary" onClick={join}>{LANDING_COPY.freeJoin[language]}</button></div>}{!isLanding && <p className="login-purpose-intro">{t('auth.intro')}</p>}</div></section>}
      {isPlainLanding&&!site&&<div role="status">{t('wall.unavailable')} <button className="btn btn-small btn-secondary" onClick={reloadSite}>{t('feedback.retry')}</button></div>}
      {form}
      {more}
      <footer className="community-footer"><PolicyLinks context="footer"/></footer>
    </main>
  )
}

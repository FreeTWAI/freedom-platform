// Member-only providers, workspace and navigation.
import {guildTool} from './guild-tools/catalog';
import {FeatureFinder} from './features/FeatureFinder';
import {ToolShareResume} from './frame-tools/ToolShareResume';
import type {FinderTool} from './features/types';
import {canonicalHash,legacyHash,replaceLegacyAddress,resolvePortalRoute,PORTAL_PLACES} from './portal-route';
import {SeasonalWelcome} from './seasonal/SeasonalTheme';
import {useSeasonalTheme} from './seasonal/useSeasonalTheme';
import {activateHomeLink} from './brand-home-link';
import {requestHomeJournalOpen} from './modules/member-home-loading';
import { client, PortalContext, describeError, isOwnRef, type ActionError, type PortalContextValue } from './portal-session'
import { ErrorPanel } from './portal-feedback'
import { Navigation, TAB_TITLES } from './Navigation'
import { TAB_GUIDANCE } from './features/metadata'
import { renderPortalFeature } from './features/registry'
import React, { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PageLoadBoundary } from './LazyPage'
import { ApiError } from './api'
import {CHAT_ENTRY_EVENT,isChatEntry,type ChatEntry} from './modules/chat-entry'
import { loadOwnCard } from './modules/member-labels'
import type { MemberCardData } from './modules/Membership'
import { MemberAvatar } from './modules/MemberAvatar'
import { GitHubSocialProvider } from './modules/GitHubSocialContext'
import { AuthorClaimProvider } from './modules/AuthorClaim'
import { SettingsMenu } from './modules/SettingsMenu'
import {NotificationBell,type BellAction} from './modules/NotificationBell'
import {FloatingMessages} from './modules/FloatingMessages'
import './SocialLayout.css'
import {DevelopmentAccessProvider} from './modules/DevelopmentAccess'
import { GameConsoleProvider, useGameConsole } from './GameConsole'
import {PageTools} from './PageTools'
import {PlatformHelperHost} from './PlatformHelperHost';
import {GuideHost,type GuideHelperAction} from './modules/newcomer-guides/GuideHost'
import { logConsoleEvent } from './game-console-core'
import { consoleChannel } from './game-console-routing'
import {AdminReportsEntry,MemberReportingProvider} from './modules/MemberReporting'
import type { SiteConfig } from './modules/Community'
import { guildKeyFromHash, guildActionFromHash } from './modules/guild-launchpad-route'
import {useShareNavigation} from './share/useShareNavigation'
import {ShareBoxLauncher as ShareLauncher} from './share/ShareBox'
import type { SessionPayload, TabId } from './types'
import {useLanguage} from './language'
import {DemoBanner,eventIdFromLocation,isShareRoute} from './PortalCommon'
// The workspace title, tools and guide read these routes, so they stay in the
// member chunk: loading them on demand would hide the whole workspace.
import {parseSellerConsoleRoute} from '../../../modules/agent-commerce/seller-console/route';
import {orderNotificationDestination} from '../../../modules/agent-commerce/checkout/notification-action';
import {parseSupplierConsoleRoute} from '../../../modules/agent-commerce/supplier-console/ui/route';
import {buyerRoute} from './modules/hosted-order-route'

const MemberMessages = lazy(() => import('./modules/MemberMessages').then(m => ({default: m.MemberMessages})))
const ShareRoute = lazy(() => import('./share/ShareRoute').then(m => ({default: m.ShareRoute})))
const LineShareEntry=lazy(()=>import('./line/LineShareEntry'));

const isMessagesHash=(hash:string)=>legacyHash(hash).split('?')[0]==='#messages'
const isMessagesHistoryEntry=(state:unknown)=>Boolean(state&&typeof state==='object'&&(state as Record<string,unknown>).freedomMessagesOpen===true)
function messagesHistoryState(open:boolean,state:unknown=window.history.state){
  const next:Record<string,unknown>=state&&typeof state==='object'?{...state}:{}
  // This is only presentation state. Conversation IDs and drafts stay in React.
  if(open)next.freedomMessagesOpen=true
  else delete next.freedomMessagesOpen
  return Object.keys(next).length?next:null
}

export function MemberProviders({session,site,children}:{session:SessionPayload;site:SiteConfig|null;children:React.ReactNode}) {
  return (
    <MemberReportingProvider key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} enabled={site?.member_reporting_enabled===true}>
    <GameConsoleProvider key={session.user.user_id+':'+client.sessionGeneration} client={client} userId={session.user.user_id} session={session} site={site} feedEnabled={false} headless>
    <GitHubSocialProvider client={client} session={session} starGateEnabled={site?.skill_book_star_gate_enabled===true}>
      {children}
    </GitHubSocialProvider>
    </GameConsoleProvider>
    </MemberReportingProvider>
  )
}

// The headless console logs each navigation. Only its stable leave guard belongs in Workspace.
const MemoWorkspace = React.memo(Workspace)

export function MemberWorkspace(props: Omit<React.ComponentProps<typeof Workspace>, 'canEndConsoleSession'>){
  const {canEndSession} = useGameConsole()
  return <AuthorClaimProvider client={client}><DevelopmentAccessProvider client={client} session={props.session}>
    <MemoWorkspace {...props} canEndConsoleSession={canEndSession}/>
    <AdminReportsEntry client={client}/>
  </DevelopmentAccessProvider></AuthorClaimProvider>
}

type HelperReceiver = (action: GuideHelperAction | null) => void

// Each accepted route owns its ref, so a late teardown can only clear the old guide.
function createGuideReceiver() {
  const ref = React.createRef<HelperReceiver>()
  const publish: HelperReceiver = action => ref.current?.(action)
  return {ref, publish}
}

const WorkspaceGuide = React.memo(function WorkspaceGuide({receiver, ...props}: React.ComponentProps<typeof GuideHost> & {
  receiver: React.Ref<HelperReceiver>
}) {
  const [action, setAction] = useState<GuideHelperAction | null>(null)
  React.useImperativeHandle(receiver, () => setAction, [])
  return <GuideHost {...props} helperAction={action ?? undefined}/>
})

function Workspace({
  canEndConsoleSession,
  site,
  session,
  onLoggedOut,
  onSessionExpired,
}: {
  site: SiteConfig | null
  session: SessionPayload
  canEndConsoleSession: () => boolean
  onLoggedOut: () => void
  onSessionExpired: () => void
}) {
  const seasonal=useSeasonalTheme();
  const {t}=useLanguage()
  const [headerMember,setHeaderMember]=useState<MemberCardData|null>(null)
  const [canManageGuild,setCanManageGuild]=useState(false)
  const [adminEntrySession,setAdminEntrySession]=useState<SessionPayload|null>(null)
  const canManagePlatform=adminEntrySession?.user.user_id===session.user.user_id&&adminEntrySession.csrf_token===session.csrf_token&&adminEntrySession.admin_entry_visible===true
  useEffect(()=>{
    let active=true,generation=0,lastRefresh=-Infinity;
    const refresh=(force=false)=>{
      if(!force&&document.visibilityState!=='visible')return;
      const now=Date.now();
      if(!force&&now-lastRefresh<10_000)return;
      lastRefresh=now;
      const current=++generation;
      void client.get<{managed_guilds:unknown[];managed_books:unknown[];can_discuss:boolean;skill_editor_access?:{requires_development_guild:boolean}}>('/guild-workspace')
        .then(value=>{if(active&&current===generation)setCanManageGuild(Boolean(value.can_discuss||value.managed_guilds.length||value.managed_books.length||value.skill_editor_access?.requires_development_guild))})
        .catch(()=>{if(active&&current===generation)setCanManageGuild(false)});
    };
    const onFocus=()=>refresh();
    const onProfileUpdated=()=>refresh(true);
    refresh(true);window.addEventListener('focus',onFocus);window.addEventListener('freedom-profile-updated',onProfileUpdated);
    return()=>{active=false;generation++;window.removeEventListener('focus',onFocus);window.removeEventListener('freedom-profile-updated',onProfileUpdated)};
  },[session.user.user_id])
  useEffect(()=>{
    const generation=client.sessionGeneration;
    let sequence=0;
    const load=(refresh=false)=>{
      const current=++sequence;
      void loadOwnCard(client,session.user.user_id,refresh).then(value=>{
        if(current===sequence&&generation===client.sessionGeneration)setHeaderMember(value);
      }).catch(()=>{});
    };
    const refresh=()=>load(true);
    load();
    window.addEventListener('freedom-profile-updated',refresh);
    return()=>{sequence++;window.removeEventListener('freedom-profile-updated',refresh);};
  },[session.user.user_id])
  // Admin navigation follows only this workspace's latest confirmed member session.
  useEffect(()=>{
    let active=true,sequence=0,lastVisibleAt=-Infinity,lastFocusAt=-Infinity,sawHidden=false;
    const generation=client.sessionGeneration;
    const runHeartbeat=()=>{
      if(document.visibilityState!=='visible'){sequence++;return;}
      const ticket=++sequence;
      setAdminEntrySession(null);
      void client.get<SessionPayload>('/session',{background:true}).then(next=>{
        if(!active||ticket!==sequence||generation!==client.sessionGeneration||document.visibilityState!=='visible')return;
        // Other tabs share the cookie, not this workspace's identity or CSRF.
        if(next.user.user_id!==session.user.user_id||next.csrf_token!==session.csrf_token){onSessionExpired();return;}
        if(next.admin_entry_visible===true)setAdminEntrySession(next);
      }).catch(()=>{});
    };
    const onVisibility=()=>{
      if(document.visibilityState!=='visible'){sawHidden=true;sequence++;return;}
      const now=Date.now();
      if(now-lastVisibleAt<10_000||(!sawHidden&&now-lastFocusAt<10_000))return;
      sawHidden=false;lastVisibleAt=now;
      runHeartbeat();
    };
    const onFocus=()=>{
      if(document.visibilityState!=='visible')return;
      const now=Date.now();
      if(now-lastVisibleAt<10_000)return;
      lastFocusAt=now;
      runHeartbeat();
    };
    runHeartbeat();
    const timer=window.setInterval(runHeartbeat,60_000);
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('focus',onFocus);
    window.addEventListener('freedom-profile-updated',runHeartbeat);
    return()=>{active=false;sequence++;window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('focus',onFocus);window.removeEventListener('freedom-profile-updated',runHeartbeat)};
  },[session.user.user_id,session.csrf_token]);
  const [tab, setTab] = useState<TabId>(() => tabFromHash(site?.guild_launchpad_enabled === true))
  const [{locationHash, selection, guide}, setLocation] = useState(() => ({
    locationHash: window.location.hash, selection: 0, guide: createGuideReceiver(),
  }))
  const setLocationHash = useCallback((locationHash: string, selected = false) => {
    // The hashchange following a selection must not reveal the same editor twice.
    setLocation(current => !selected && current.locationHash === locationHash
      ? current : {
        locationHash, selection: current.selection + 1,
        guide: current.locationHash === locationHash ? current.guide : createGuideReceiver(),
      })
  }, [])
  const helperScope=JSON.stringify([client.sessionGeneration,locationHash]);
  const consoleRoute = tab === 'stores' && site?.supplier_console_enabled === true ? parseSupplierConsoleRoute(legacyHash(locationHash)) : null
  const sellerRoute = tab === 'stores' && site?.commerce_console_enabled === true ? parseSellerConsoleRoute(legacyHash(locationHash)) : null;
  const pageLeaveGuard = useRef<((nextHash: string | null) => boolean) | null>(null)
  const acceptedHash = useRef(window.location.hash)
  // Workspace is keyed by member and session generation. Retain only directory metadata.
  const [registeredTools, setRegisteredTools] = useState<FinderTool[]>([])
  const onTools = useCallback((guild: string, tools: FinderTool[]) => {
    setRegisteredTools(current => [...current.filter(t => t.guild_key !== guild), ...tools])
  }, [])
  const registerPageLeave = useCallback((guard: ((nextHash: string | null) => boolean) | null) => { pageLeaveGuard.current = guard ? next => guard(next === null ? null : legacyHash(next)) : null }, [])
  const replaceBuyerLocation = useCallback((hash: string) => {
    if (!buyerRoute(legacyHash(hash))) return
    hash=canonicalHash(hash)
    // Only the buyer page uses this after holding/confirming its exact attempt.
    acceptedHash.current = hash
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
    setLocationHash(hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }, [])
  const [mobileOpen, setMobileOpen] = useState(false)
  const [notificationTarget,setNotificationTarget]=useState<(BellAction&{sequence:number})|null>(null)
  const notificationSequence=useRef(0)
  const [friendScope,setFriendScope]=useState<'accepted'|'incoming'>('accepted')
  const [chatEntry,setChatEntry]=useState<ChatEntry|null>(null)
  const chatEntrySequence=useRef(0)
  const [messagesOpen,setMessagesOpen]=useState(()=>isMessagesHash(window.location.hash)||isMessagesHistoryEntry(window.history.state))
  const [messagesMounted,setMessagesMounted]=useState(()=>isMessagesHash(window.location.hash)||isMessagesHistoryEntry(window.history.state))
  const messageLocation=useRef({href:window.location.href,state:window.history.state})
  const messageHistoryTransition=useRef<{after:(()=>void)|null}|null>(null)
  const messageLeaveGuard=useRef<(()=>boolean)|null>(null)
  const registerMessageLeave=useCallback((guard:(()=>boolean)|null)=>{messageLeaveGuard.current=guard},[])
  const openMessages=useCallback(function open(){
    // A close traverses history asynchronously. Queue a rapid reopen after it,
    // rather than pushing onto the entry that is about to disappear.
    if(messageHistoryTransition.current){messageHistoryTransition.current.after=open;return}
    if(!isMessagesHistoryEntry(window.history.state))window.history.pushState(messagesHistoryState(true),'')
    messageLocation.current={href:window.location.href,state:window.history.state}
    setMessagesMounted(true);setMessagesOpen(true);setMobileOpen(false)
  },[])
  const closeMessagesThen=useCallback((after:(()=>void)|null=null)=>{
    setMessagesOpen(false)
    if(messageHistoryTransition.current){if(after)messageHistoryTransition.current.after=after;return}
    if(isMessagesHistoryEntry(window.history.state)){
      messageHistoryTransition.current={after}
      window.history.back()
    }else after?.()
  },[])
  const closeMessages=useCallback(()=>closeMessagesThen(),[closeMessagesThen])
  useEffect(()=>{
    if(!isMessagesHash(window.location.hash)&&!isMessagesHistoryEntry(window.history.state))return
    if(!isMessagesHistoryEntry(window.history.state)){
      // A cold legacy link has no in-app return point. Seed home underneath the
      // overlay once; reloads retain the marker and do not grow the history.
      const destination=window.location.href
      window.history.replaceState(messagesHistoryState(false),'',`${window.location.pathname}${window.location.search}#home`)
      window.history.pushState(messagesHistoryState(true),'',destination)
    }
    openMessages()
  },[openMessages])
  const menuToggle = useRef<HTMLButtonElement>(null)
  const mainContent = useRef<HTMLElement>(null)
  const workspaceTopbar = useRef<HTMLElement>(null)
  const helperFocusPending = useRef<string | null>(null)
  const previousTab = useRef(tab)
  useEffect(() => {
    // Write state only when it changes: React may render Workspace once to discard a no-op write.
    if (mobileOpen) setMobileOpen(false)
    if (previousTab.current === tab) {
      // Accepted same-page history changes must not leave focus in hidden navigation.
      if (document.activeElement?.closest('#workspace-navigation')) mainContent.current?.focus({ preventScroll: true })
      return
    }
    previousTab.current = tab
    if (notificationTarget?.tab === 'social' && tab !== 'social' && tab !== 'home') {
      setNotificationTarget(current => current?.tab === 'social' ? null : current)
    }
    logConsoleEvent({channel:consoleChannel('guide_navigation'),kind:'guide',source:'導覽',message:`已進入「${tabTitle(tab)}」。${TAB_GUIDANCE[tab]}`})
    mainContent.current?.focus({ preventScroll: true })
    workspaceTopbar.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [tab, locationHash])
  useEffect(() => {
    const expectedHash = helperFocusPending.current
    helperFocusPending.current = null
    // A same-tab helper route has committed and its keyed native dialog is gone.
    // A newer modal owns focus; never take it back from that surface.
    if (expectedHash === locationHash && !document.querySelector('dialog[open],[aria-modal="true"]')) mainContent.current?.focus({preventScroll:true})
  }, [locationHash])
  const selectTab = useCallback((next: TabId, destinationHash?: string) => {
    if(next==='messages'){openMessages();return}
    const nextHash = canonicalHash(destinationHash ?? `#${next}`)
    next = resolvePortalRoute(nextHash).tab
    if (nextHash !== acceptedHash.current && pageLeaveGuard.current && !pageLeaveGuard.current(nextHash)) return
    acceptedHash.current = nextHash
    if(next==='friends')setFriendScope('accepted')
    // Navigation intents (for example the share launcher) observe the new page
    // immediately, even while the overlay's history traversal is finishing.
    setTab(next);setLocationHash(nextHash, true)
    const navigate=()=>{
      acceptedHash.current = nextHash
      setMobileOpen(false)
      mainContent.current?.focus({ preventScroll: true })
      setTab(next);setLocationHash(nextHash)
      if(/^\/events\/[0-9a-f-]{36}\/?$/.test(window.location.pathname)){
        window.history.replaceState(messagesHistoryState(false),'',`/${nextHash}`)
        window.dispatchEvent(new HashChangeEvent('hashchange'))
      }
      else window.location.hash = nextHash
    }
    // Leave the overlay's history entry before pushing a destination, so Back
    // returns to the actual page and cannot reopen an abandoned full-screen chat.
    closeMessagesThen(navigate)
  }, [openMessages,closeMessagesThen])
  const navigateFromHelper = useCallback((next: TabId) => {
    const previousHash = acceptedHash.current
    selectTab(next)
    // The guard's accepted hash, not the void callback, proves a route change.
    // Focus only after the keyed helper dialog has been removed from the DOM.
    if (next === tab && acceptedHash.current !== previousHash && acceptedHash.current === canonicalHash(`#${next}`)) helperFocusPending.current = acceptedHash.current
  }, [selectTab, tab])
  function navigateNotification(action:BellAction){
    const destination=orderNotificationDestination(action)
    if(destination?.tab==='stores'){selectTab('stores',destination.hash);return}
    if(destination?.tab==='reservations'){
      if(pageLeaveGuard.current&&!pageLeaveGuard.current(null))return
      if(!canEndConsoleSession()||messageLeaveGuard.current&&!messageLeaveGuard.current())return
      window.location.assign(destination.path);return
    }
    if(action.tab==='stores'||action.tab==='reservations')return
    if(action.tab==='shares'){
      if(action.resource_id)selectTab('community-search',`#shares/${action.resource_id}`)
      return
    }
    selectTab(action.tab,action.tab==='events'&&action.resource_id?`#events/${action.resource_id}`:undefined)
    setNotificationTarget({...action,sequence:++notificationSequence.current})
  }
  const {chooseShare, shareStatus} = useShareNavigation(mainContent, acceptedHash, locationHash, selectTab)
  useEffect(()=>{
    const open=(event:Event)=>{const value=(event as CustomEvent).detail;if(!isChatEntry(value))return;selectTab('messages');setChatEntry({...value,request:++chatEntrySequence.current})}
    window.addEventListener(CHAT_ENTRY_EVENT,open);return()=>window.removeEventListener(CHAT_ENTRY_EVENT,open)
  },[selectTab])
  useEffect(()=>{
    if(!isMessagesHash(locationHash))return
    const entry={kind:'guild',key:new URLSearchParams(locationHash.split('?')[1]??'').get('guild')}
    if(isChatEntry(entry))setChatEntry({...entry,request:++chatEntrySequence.current})
  },[locationHash])
  const launchpadEnabled = site?.guild_launchpad_enabled === true
  useEffect(() => {
    setLocationHash(replaceLegacyAddress())
    setTab(tabFromHash(launchpadEnabled))
  }, [launchpadEnabled])
  useEffect(() => {
    const changed = (event:Event) => {
      const nextHash = replaceLegacyAddress()
      const current={href:window.location.href,state:window.history.state}
      const previous=messageLocation.current
      const transition=messageHistoryTransition.current
      // A fragment traversal emits both popstate and hashchange. Only consume
      // the traversal once, before running a queued reopen or page navigation.
      if(transition){
        if(event.type!=='popstate')return
        messageHistoryTransition.current=null
        messageLocation.current=current
        acceptedHash.current=nextHash
        setLocationHash(nextHash);setTab(tabFromHash(launchpadEnabled));setMessagesOpen(false)
        transition.after?.()
        return
      }
      if(current.href===previous.href&&isMessagesHistoryEntry(current.state)===isMessagesHistoryEntry(previous.state)){
        // Modules may update navigation-only metadata without changing the URL.
        // Keep the accepted entry current without routing or bypassing a guard.
        messageLocation.current=current
        return
      }
      if (nextHash !== acceptedHash.current && pageLeaveGuard.current && !pageLeaveGuard.current(nextHash)) {
        window.history.replaceState(previous.state, '', `${window.location.pathname}${window.location.search}${acceptedHash.current}`)
        messageLocation.current={href:window.location.href,state:window.history.state}
        return
      }
      if(isMessagesHash(nextHash)&&!isMessagesHistoryEntry(current.state)){
        if(isMessagesHistoryEntry(previous.state)){
          // A second legacy hash while open should replace the current chat
          // entry, not create another Back step for the same overlay.
          messageHistoryTransition.current={after:()=>{
            window.history.pushState(messagesHistoryState(true),'',current.href)
            acceptedHash.current=nextHash;setLocationHash(nextHash);setTab('home');openMessages()
          }}
          // Return beneath both chat entries, then push once to discard the
          // duplicate forward branch as well as the extra Back step.
          window.history.go(-2)
          return
        }
        // Hash navigation already created an entry; adopt it without pushing.
        window.history.replaceState(messagesHistoryState(true),'')
      }
      acceptedHash.current = nextHash
      setLocationHash(nextHash); setTab(tabFromHash(launchpadEnabled))
      messageLocation.current={href:window.location.href,state:window.history.state}
      if(isMessagesHistoryEntry(window.history.state))openMessages()
      else setMessagesOpen(false)
    }
    window.addEventListener('hashchange', changed)
    window.addEventListener('popstate', changed)
    return () => { window.removeEventListener('hashchange', changed); window.removeEventListener('popstate', changed) }
  }, [launchpadEnabled,openMessages])
  const launchpadOpen = site?.guild_launchpad_enabled === true && tab === 'guilds' && guildKeyFromHash(locationHash) !== null && guildActionFromHash(locationHash)!=='tools'
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<ActionError | null>(null)
  const keysRef = useRef(new Map<string, string>())
  const lockRef = useRef(false)

  const mutate = useCallback(
    async (actionId: string, fn: (key: string) => Promise<void>) => {
      if (lockRef.current) return false
      lockRef.current = true
      setPending(actionId)
      setError(null)
      const key = keysRef.current.get(actionId) ?? crypto.randomUUID()
      keysRef.current.set(actionId, key)
      try {
        await fn(key)
        keysRef.current.delete(actionId)
        return true
      } catch (err) {
        const described = describeError(err)
        if (err instanceof ApiError && err.accessExpired) {
          setError(described)
          return false
        }
        if (err instanceof ApiError && err.unauthorized) {
          onSessionExpired()
          return false
        }
        if (!described.network) {
          keysRef.current.delete(actionId)
        } else {
          described.retry = () => {
            void mutate(actionId, fn).then(ok => { if (ok) window.location.reload() })
          }
        }
        setError(described)
        return false
      } finally {
        lockRef.current = false
        setPending(null)
      }
    },
    [onSessionExpired],
  )

  const value = useMemo<PortalContextValue>(
    () => ({
      session,
      pending,
      error,
      mutate,
      clearError: () => setError(null),
      isMe: (ref) => isOwnRef(session.user, ref),
    }),
    [error, mutate, pending, session],
  )

  async function logout() {
    if (pageLeaveGuard.current && !pageLeaveGuard.current(null)) return
    if (!canEndConsoleSession() || messageLeaveGuard.current&&!messageLeaveGuard.current()) return
    const ok = await mutate('logout', async (key) => {
      await client.logout(key)
    })
    if (ok) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      onLoggedOut()
    }
  }

  function workspaceTitle() {
    if (isShareRoute(locationHash)) return '分享'
    if (consoleRoute) return t(consoleRoute.titleKey)
    if (sellerRoute) return t(sellerRoute.titleKey)
    const route = resolvePortalRoute(locationHash || '#' + tab)
    if (route.guildKey && route.toolId) return guildTool(route.guildKey, route.toolId)?.title ?? '工具'
    return PORTAL_PLACES.find(place => place.id === route.place)?.title ?? t(`nav.${tab}`)
  }

  return (
    <PortalContext.Provider value={value}>
      <div className="app-frame social-layout seasonal-surface" data-season={seasonal.season??undefined} data-seasonal-home={tab==='home'&&!consoleRoute&&!sellerRoute}>
        {site?.demo_accounts_enabled && <DemoBanner />}
        <a className="skip" href="#main-content" onClick={event => { event.preventDefault(); mainContent.current?.focus(); }}>
          跳到主要內容
        </a>
        <div className="shell">
          <header className="community-header">
          <aside className="sidebar" onKeyDown={event => { if (event.key === 'Escape' && mobileOpen && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { setMobileOpen(false); menuToggle.current?.focus(); } }}>
            <div className="sidebar-heading"><a className="brand brand-home" href="/#home" aria-label={`自由工坊 · ${t('nav.home')}`} onClick={event => activateHomeLink(event, () => {
              selectTab('home');
              // The existing leave guard must accept before changing the canonical URL or scroll.
              if (acceptedHash.current !== '#home') return;
              if (window.location.pathname !== '/' || window.location.search) {
                window.history.replaceState(window.history.state, '', '/#home');
                window.dispatchEvent(new HashChangeEvent('hashchange'));
              }
              workspaceTopbar.current?.scrollIntoView({block: 'start', behavior: 'instant'});
            })}><img className="brand-home-logo" src="/brand/freedom-workshop-compact-transparent.webp" alt="自由工坊" width="396" height="132"/></a>
            <button ref={menuToggle} type="button" className="btn btn-ghost mobile-menu-toggle" aria-label={t(mobileOpen?'nav.closeMenu':'nav.openMenu')} aria-expanded={mobileOpen} aria-controls="workspace-navigation" onClick={() => setMobileOpen(value => !value)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true" focusable="false"><path d={mobileOpen?'M6 6L18 18M18 6L6 18':'M4 6H20M4 12H20M4 18H20'}/></svg>
            </button></div>
            <Navigation current={tab} currentHash={locationHash} onSelect={selectTab} mobileOpen={mobileOpen} onCloseMobile={returnFocus => { setMobileOpen(false); if (returnFocus) menuToggle.current?.focus(); }}/>
          </aside>
          <div className="topbar-actions community-account-tools">
            <FeatureFinder key={session.user.user_id + ':' + client.sessionGeneration + ':' + locationHash}
              site={site} canManageGuild={canManageGuild} registeredTools={registeredTools} chooseShare={chooseShare}
              disabled={Boolean(pending || error?.accessExpired || messagesOpen)}
              selectTab={(id, hash) => {
                selectTab(id, hash)
                if (id !== 'messages' && acceptedHash.current === hash) {
                  workspaceTopbar.current?.scrollIntoView({block: 'start', behavior: 'instant'})
                }
              }}/>
            <NotificationBell key={session.user.user_id+':'+session.csrf_token} client={client} preferencesEnabled={site?site.notification_preferences_enabled===true:null} onNavigate={navigateNotification}/><SettingsMenu seasonalPreference={seasonal.preference} onSeasonalPreference={seasonal.selectPreference} current={tab} onSelect={selectTab} name={headerMember?.nickname??session.user.display_name} avatar={<MemberAvatar nickname={headerMember?.nickname??session.user.display_name} avatarUrl={headerMember?.avatar_url} className="topbar-avatar"/>} onLogout={() => void logout()} logoutDisabled={Boolean(pending)}/></div>
          </header>
          <section className="main workspace-main" data-page={tab}>
            <header ref={workspaceTopbar} className="topbar workspace-topbar">
              <div>
                {launchpadOpen ? null : <h1 id="workspace-page-title">{workspaceTitle()}</h1>}
              </div>
              <PageTools pageId={consoleRoute ? 'supplier-console' : tab} client={client} compact/>
              <div className="topbar-actions"><PlatformHelperHost pageId={consoleRoute ? 'supplier-console' : tab} routeIdentity={locationHash}
                sessionGeneration={client.sessionGeneration} availablePageIds={Object.keys(TAB_TITLES)} guildLaunchpadEnabled={site?.guild_launchpad_enabled}
                mobileOpen={mobileOpen} messagesOpen={messagesOpen} pending={Boolean(pending)} accessExpired={Boolean(error?.accessExpired)} onNavigate={navigateFromHelper} onHelperReady={guide.publish}/><ShareLauncher listingEnabled={site?.community_discovery_enabled===true} key={session.user.user_id+client.sessionGeneration} client={client} userId={session.user.user_id} onChoose={chooseShare} primary={tab==='home'&&!consoleRoute&&!sellerRoute&&!isShareRoute(locationHash)} disabled={Boolean(pending)} storesEnabled={site?.guild_launchpad_enabled===true}/></div>
            </header>
            <div className="workspace-content"><ToolShareResume/>{site?.line_enabled===true&&locationHash==='#home?line-share=1'&&<LineShareEntry/>}
              <WorkspaceGuide key={helperScope} receiver={guide.ref} pageId={consoleRoute ? 'supplier-console' : tab} scopeKey={session.user.user_id}
                memberAccess={!error?.accessExpired && !mobileOpen && !pending && (tab !== 'guild-workspace' || canManageGuild) && (tab !== 'stores' || site?.guild_launchpad_enabled === true)}/>
              <main ref={mainContent} className="workspace-page" id="main-content" tabIndex={-1} aria-labelledby="workspace-page-title">
            {shareStatus && <p className="share-entry-status" role="status">{shareStatus}</p>}
            {error && (
              <ErrorPanel
                error={error}
                onReload={() => window.location.reload()}
              />
            )}
            {tab==='home'&&!consoleRoute&&!sellerRoute&&seasonal.season&&<SeasonalWelcome season={seasonal.season} onShare={()=>chooseShare('post')} disabled={Boolean(pending)||Boolean(error?.accessExpired)}/>}
            <PageLoadBoundary label={t(`nav.${tab}`)} resetKey={tab}>
            {isShareRoute(locationHash)?<ShareRoute userId={session.user.user_id} listingEnabled={site?.community_discovery_enabled===true} key={session.user.user_id+client.sessionGeneration} client={client} hash={locationHash}/>:renderPortalFeature(tab, {
              client, session, site, locationHash, selection, onTools, selectTab, friendScope, notificationTarget, headerMember, canManageGuild, canManagePlatform,
              registerPageLeave, replaceBuyerLocation, onSessionExpired,
              openHomeJournal: () => requestHomeJournalOpen(() => {
                if (pageLeaveGuard.current && !pageLeaveGuard.current(null)) return false;
                return canEndConsoleSession() && (!messageLeaveGuard.current || messageLeaveGuard.current());
              }),
              openMemberMessage: id => { selectTab('messages'); setNotificationTarget({tab:'messages', resource_id:id, sequence:++notificationSequence.current}); },
              showIncomingFriends: () => { selectTab('friends'); setFriendScope('incoming'); },
            })}
            </PageLoadBoundary>
              </main>
            </div>
          </section>
        </div>
        {!error?.accessExpired&&<FloatingMessages client={client} preferencesEnabled={site?site.notification_preferences_enabled===true:null} open={messagesOpen} onToggle={()=>messagesOpen?closeMessages():openMessages()} onClose={closeMessages}>
          {messagesMounted&&<PageLoadBoundary label={t('nav.messages')} resetKey={session.user.user_id} onHome={closeMessages}>
            <MemberMessages registerLeave={registerMessageLeave} active={messagesOpen} messageImagesEnabled={site?.message_images_enabled===true} client={client} session={session} memberBlockingEnabled={site?.member_blocking_enabled===true} onNavigate={selectTab} chatEntry={chatEntry} onNotificationPeer={notificationTarget?.tab==='messages'&&notificationTarget.resource_id?{id:notificationTarget.resource_id,sequence:notificationTarget.sequence}:undefined}/>
          </PageLoadBoundary>}
        </FloatingMessages>}
      </div>
    </PortalContext.Provider>
  )
}

function tabTitle(tab: TabId): string {
  return TAB_TITLES[tab]
}

function tabFromHash(_launchpadEnabled: boolean): TabId {
 if(!window.location.hash && window.location.pathname==='/device')return 'private-ai';
 if(!window.location.hash && eventIdFromLocation())return 'events';
 const route=resolvePortalRoute(window.location.hash);
 return route.tab==='messages'?'home':route.tab;
}

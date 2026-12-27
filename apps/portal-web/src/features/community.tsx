import React, { lazy } from 'react';
import type { PortalFeatureEntries } from './types';
const CommunityPanel = lazy(() => import('../modules/Community').then(m => ({default: m.CommunityPanel})));
const CommunitySearch = lazy(() => import('../modules/CommunitySearch').then(m => ({default: m.CommunitySearch})));
const MyContent = lazy(() => import('../modules/MyContent').then(m => ({default: m.MyContent})));

const CommunityArPanel=lazy(()=>import('../modules/community-ar/Panel').then(m=>({default:m.CommunityArPanel})))
const EventsPanel = lazy(() => import('../modules/EventsPanel').then(m => ({default: m.EventsPanel})))
const EventMissions = lazy(() => import('../modules/EventMissions').then(m => ({default: m.EventMissions})))
const EventMemberCards = lazy(() => import('../modules/EventMemberCards').then(m => ({default: m.EventMemberCards})))
const SocialZone = lazy(() => import('../modules/SocialZone').then(m => ({default: m.SocialZone})))
const MemberServices = lazy(() => import('../modules/MemberServices').then(m => ({default: m.MemberServices})))
const MyCredit = lazy(() => import('../share/MyCredit').then(m => ({default: m.MyCredit})))
const PromotionBoards = lazy(() => import('../modules/PromotionBoards').then(m => ({default: m.PromotionBoards})))
const EventHighlights = lazy(() => import('../modules/EventHighlights').then(m => ({default: m.EventHighlights})))
const TesterMap = lazy(() => import('../modules/TesterMap').then(m => ({default: m.TesterMap})))
const NewbieVillage = lazy(() => import('../modules/NewbieVillage').then(m => ({default: m.NewbieVillage})))
const TaskBoardPanel = lazy(() => import('../modules/TaskBoardPanel').then(m => ({default: m.TaskBoardPanel})))

const CommunityHub = lazy(() => import('../modules/CommunityHub').then(m=>({default:m.CommunityHub})));

// Page entries only compose existing features. Session, navigation and leave guards stay in the shell.
export const communityFeatures = {
  "community-hub": {moduleId:"community-hub",placement:"page",render:()=> <CommunityHub/>},
  "newbie-village": {moduleId:"newbie-village",placement:"page",render:({registerPageLeave})=> <NewbieVillage registerLeave={registerPageLeave}/>},
  "community": {
    moduleId: "community", placement: 'page',
    render: ({client, selectTab}) => <CommunityPanel client={client} onNavigate={selectTab} />,
  },
  "community-search": {
    moduleId: "community-search", placement: 'page',
    render: ({client, session, site}) => (site?.community_search_enabled === true ? <CommunitySearch key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} authKey={`${session.user.user_id}:${client.sessionGeneration}`} relationsEnabled={site.community_relations_enabled === true} guildSearchEnabled={site.guild_launchpad_enabled === true}/> : <p>社群內容搜尋尚未開放。</p>),
  },
  "my-content": {
    moduleId: "personal-content", placement: 'page',
    render: ({client, session, site}) => (site?.personal_content_enabled === true ? <MyContent key={`${session.user.user_id}:${client.sessionGeneration}`}/> : <p>我的內容尚未開放。</p>),
  },
  "ar": {
    moduleId: "community-ar", placement: 'page',
    render: ({client, session, site, registerPageLeave}) => <CommunityArPanel key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} enabled={site?.ar_enabled===true} userId={session.user.user_id} registerLeave={registerPageLeave}/>,
  },
  "events": {
    moduleId: "community", placement: 'page',
    render: ({client, session, site, locationHash, selectTab, registerPageLeave}) => <EventsPanel key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} session={session} locationHash={locationHash} registerLeave={registerPageLeave} onList={()=>selectTab('events')} renderMissions={(eventId,onBlockedChange)=><React.Suspense fallback={<p role="status">正在準備小任務…</p>}><EventMissions client={client} eventId={eventId} userId={session.user.user_id} onBlockedChange={onBlockedChange}/></React.Suspense>} renderMemberCards={eventId=><React.Suspense fallback={<p role="status">正在準備名片…</p>}><EventMemberCards client={client} eventId={eventId} userId={session.user.user_id}/></React.Suspense>} participationEnabled={site?.event_participation_enabled===true}/>,
  },
  "highlights": {
    moduleId: "community", placement: 'page',
    render: ({client, session, site}) => <EventHighlights key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} outcomesEnabled={site?.event_outcomes_enabled===true}/>,
  },
  "tasks": {
    moduleId: "work", placement: 'page',
    render: ({client, selectTab}) => <TaskBoardPanel client={client} onNavigate={selectTab} />,
  },
  "social": {
    moduleId: "social-feed", placement: 'page',
    render: ({client, session, site, notificationTarget, headerMember}) => <SocialZone bookmarksEnabled={site?.community_search_enabled===true && site.community_relations_enabled===true} client={client} shortVideos={site?.short_videos_enabled===true} viewer={{name: headerMember?.nickname??session.user.display_name, avatarUrl: headerMember?.avatar_url}} focusPost={notificationTarget?.tab==='social'&&notificationTarget.resource_id?{id:notificationTarget.resource_id,sequence:notificationTarget.sequence}:undefined}/>,
  },
  "services": {
    moduleId: "community", placement: 'page',
    render: ({client}) => <MemberServices client={client} />,
  },
  "promotion": {
    moduleId: "community", placement: 'page',
    render: ({client, locationHash, selection = 0}) => {
      const rankings = new URLSearchParams(locationHash.split('?')[1]).get('view') === 'rankings';
      return <><MyCredit client={client}/>
        <details className="legacy-promotion" open={rankings}>
          <summary>舊的推廣紀錄</summary>
          <PromotionBoards client={client} boardsOnly rankingsSelection={rankings ? selection : undefined}/>
        </details></>;
    },
  },
  "tester-map": {
    moduleId: "tester-map", placement: 'page',
    render: ({client, session}) => <TesterMap key={`${session.user.user_id}:${client.sessionGeneration}`} client={client} />,
  },
  messages: {
    moduleId: 'member-communications', placement: 'overlay',
    // FloatingMessages owns its retained mount, visibility and message-leave lifecycle.
    render: () => null,
  },
} satisfies PortalFeatureEntries;

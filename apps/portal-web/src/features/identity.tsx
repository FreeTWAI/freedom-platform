import React, { lazy } from 'react';
import {legacyHash} from '../portal-route';
import {parseProfileRoute,visitorProfileHash} from '../modules/profile-publication-route';
import type { PortalFeatureEntries } from './types';

const VisitorProfile = lazy(() => import('../modules/VisitorProfile').then(m => ({default:m.VisitorProfile})));
const ProfilePublicationSettings = lazy(() => import('../modules/ProfilePublicationSettings').then(m => ({default:m.ProfilePublicationSettings})));
const SocialAchievements = lazy(() => import('../modules/SocialAchievements').then(m => ({default:m.SocialAchievements})));
const NotificationPreferencesPanel = lazy(() => import('../modules/NotificationPreferences').then(m => ({default: m.NotificationPreferencesPanel})))
const FriendsPanel = lazy(() => import('../modules/FriendsPanel').then(m => ({default: m.FriendsPanel})))
const PersonalSpace = lazy(() => import('../modules/PersonalSpace').then(m => ({default: m.PersonalSpace})))
const CommunityCertificationPanel = lazy(() => import('../modules/CommunityCertification').then(m => ({default: m.CommunityCertificationPanel})))
const AccountPanel = lazy(() => import('../modules/AccountSettingsPanel').then(m => ({default: m.AccountPanel})))
const MembersPanel = lazy(() => import('../modules/Membership').then(m => ({default: m.MembersPanel})))
const MemberTasks = lazy(() => import('../modules/MemberTasks').then(m => ({default: m.MemberTasks})))

// Page entries only compose existing features. Session, navigation and leave guards stay in the shell.
const accountView = (hash: string) => new URLSearchParams(legacyHash(hash).split('?')[1] ?? '').get('view');
export const identityFeatures = {
  profile: {moduleId: "personal-content", placement: 'page', render: ({client,session,site,locationHash,selectTab,registerPageLeave,openMemberMessage}) => {
    const route=parseProfileRoute(legacyHash(locationHash));
    if(route?.kind==='invalid')return <p role="alert">個人頁連結不正確。</p>;
    if(route?.kind==='visitor')return <VisitorProfile client={client} session={session} id={route.id} registerLeave={registerPageLeave} onMessage={openMemberMessage} onEdit={()=>selectTab('account','#me/settings?view=page')}/>;
    return <PersonalSpace key={session.user.user_id+':'+client.sessionGeneration} client={client} session={session} contentEnabled={site?.personal_content_enabled===true}/>;
  }},
  "account": {
    moduleId: "member-card", placement: 'page',
    render: ({client, session, site, selectTab, registerPageLeave,locationHash}) => <AccountPanel client={client} session={session} lineEnabled={site?.line_enabled===true} onNavigate={selectTab} registerLeave={registerPageLeave} publicPage={register=><ProfilePublicationSettings client={client} session={session} registerLeave={register} embedded onView={()=>selectTab('profile',visitorProfileHash(session.user.user_id))}/>} focusPublicPage={accountView(locationHash)==='page'} focusConnections={/(?:^|[?&])view=connections(?:&|$)/.test(locationHash.split('?')[1]??'')} focusProfileExtras={/(?:^|[?&])view=recognition(?:&|$)/.test(locationHash.split('?')[1]??'')} profileExtras={site?.community_certification_enabled===true||site?.social_achievements_enabled===true?registerLeave=><>
      {site?.community_certification_enabled===true&&<CommunityCertificationPanel key={session.user.user_id+':'+client.sessionGeneration} client={client} registerLeave={registerLeave}/>}
      {site?.social_achievements_enabled===true&&<SocialAchievements key={session.user.user_id+':'+client.sessionGeneration} client={client} registerLeave={registerLeave}/>}
    </>:undefined}>
      {site?.notification_preferences_enabled===true&&<details className="account-settings-more"><summary>通知設定</summary><NotificationPreferencesPanel key={session.user.user_id+':'+client.sessionGeneration} client={client} followingEnabled={site.community_relations_enabled===true}/></details>}
    </AccountPanel>,
  },
  "todos": {
    moduleId: "work", placement: 'page',
    render: ({client, selectTab}) => <MemberTasks client={client} onNavigate={selectTab} />,
  },
  "friends": {
    moduleId: "friends-directory", placement: 'page',
    render: ({client, session, site, selectTab, friendScope, openMemberMessage, registerPageLeave}) => <FriendsPanel client={client} session={session} initialScope={friendScope} memberBlockingEnabled={site?.member_blocking_enabled===true} onNavigate={selectTab} onMessage={openMemberMessage} registerLeave={registerPageLeave} />,
  },
  "members": {
    moduleId: "friends-directory", placement: 'page',
    render: ({client, session, site, notificationTarget, openMemberMessage, showIncomingFriends, registerPageLeave}) => <MembersPanel key={`${session.user.user_id}:${client.sessionGeneration}`} registerPendingLeave={registerPageLeave} client={client} session={session} memberBlockingEnabled={site?.member_blocking_enabled===true} onIncomingFriends={showIncomingFriends} onMessage={openMemberMessage} focusRequest={notificationTarget?.tab==='members'&&notificationTarget.resource_id?{id:notificationTarget.resource_id,sequence:notificationTarget.sequence}:undefined} />,
  },
} satisfies PortalFeatureEntries;

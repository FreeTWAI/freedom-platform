import {useRef} from 'react';
import type {PortalClient} from '../api';
import type {SessionPayload} from '../types';
import {useLanguage} from '../language';
import {ShareRoute} from '../share/ShareRoute';
import {EventsPanel} from './EventsPanel';
import {BrandPoster} from './CommunityBrand';

type Props={
  client:PortalClient;session:SessionPayload;hash:string;eventId:string|null;participationEnabled:boolean;
  onChooseGuild:()=>void;onLogout:()=>void;
};
export function DeferredParticipation({client,session,hash,eventId,participationEnabled,onChooseGuild,onLogout}:Props){
  const {t}=useLanguage();
  const leave=useRef<(()=>boolean)|null>(null);
  return <main className="welcome-preview stack">
    <div className="welcome-preview-top">
      <BrandPoster compact/>
      <button className="btn btn-secondary btn-small" onClick={onLogout}>{t('auth.signOut')}</button>
    </div>
    <div className="banner banner-info actions">
      <span role="status">{t('auth.guildLater')}</span>
      <button className="btn btn-secondary btn-small" onClick={()=>{if(!leave.current||leave.current())onChooseGuild();}}>{t('auth.chooseGuild')}</button>
    </div>
    {eventId?<EventsPanel deferred client={client} session={session} locationHash={'#events/'+eventId}
      registerLeave={guard=>{leave.current=guard;}} onList={onChooseGuild} participationEnabled={participationEnabled}/>
      :<ShareRoute deferred client={client} hash={hash}/>}
  </main>;
}

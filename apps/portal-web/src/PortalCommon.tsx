// Route checks and the demo banner shared by both sides of sign-in.
import {currentLegacyHash} from './portal-route';
import {readEventParticipationToken} from './modules/event-participation-token'
import {useLanguage} from './language'

export const isShareRoute = (hash: string) => /^#shares\/[0-9a-f-]{36}(?:\?|$)/.test(hash)
export const eventIdFromLocation=()=>{
  const inHash=/^#events\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\?.*)?$/.exec(currentLegacyHash())?.[1];
  if(inHash)return inHash;
  if(window.location.hash&&!readEventParticipationToken())return null;
  return /^\/events\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/.exec(window.location.pathname)?.[1]??null;
}

export function DemoBanner() {
  const {t}=useLanguage()
  return (
    <div className="demo-banner" role="status">
      {t('auth.demoBanner')}
    </div>
  )
}

// Overlap one optional session read with startup and warm only the member code.
import {client} from './portal-session'
import type {SessionPayload} from './types'
import {readSeasonalPreference,resolveSeasonalTheme,seasonalHeroSrc} from './seasonal/preferences'

export const memberEntry=()=>import('./App')

const readSession=()=>client.get<SessionPayload|null>('/session/optional',{skipAuthHandler:true})
let firstRead:ReturnType<typeof readSession>|undefined

// Only a confirmed home visit needs the art. Fetch alongside the workspace chunk.
function preloadHomeArt(){
  if (location.hash && location.hash.split('?')[0] !== '#home') return
  const season = resolveSeasonalTheme(readSeasonalPreference(), new Date())
  if (!season) return
  const link = document.createElement('link')
  link.rel = 'preload'
  link.as = 'image'
  link.fetchPriority = 'high'
  link.href = seasonalHeroSrc(season)
  document.head.append(link)
}

export function beginPortalSession(){
  firstRead=readSession()
  void firstRead.then(session=>{
    if (!session) return
    const workspace = memberEntry()
    preloadHomeArt()
    return workspace
  }).catch(()=>{ /* Handled on consumption. */ })
}

export function takePortalSession(){
  const read=firstRead
  firstRead=undefined
  return read ?? readSession()
}

// Overlap one optional session read with startup and warm only the member code.
import {client} from './portal-session'
import type {SessionPayload} from './types'

export const memberEntry=()=>import('./App')

const readSession=()=>client.get<SessionPayload|null>('/session/optional',{skipAuthHandler:true})
let firstRead:ReturnType<typeof readSession>|undefined

export function beginPortalSession(){
  firstRead=readSession()
  void firstRead.then(session=>session && memberEntry()).catch(()=>{ /* Handled on consumption. */ })
}

export function takePortalSession(){
  const read=firstRead
  firstRead=undefined
  return read ?? readSession()
}

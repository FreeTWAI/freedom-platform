import './zod-csp'
import React from 'react'
import {prepareDailyStyles} from './games/daily-styles'
import {beginPortalSession} from './member-entry'
import './styles.css'
import './rpg-theme.css'
import './LayoutDesign.css'
import '../../../modules/portal-shell/commerce-navigation.css'
import './GameConsole.css'
import './light-theme.css'
import './versefolk-theme.css'
import './module-light-theme.css'
import './GameConsoleThemes.css'
import './CalmExperience.css'

import {initializeExperienceProfile} from './experience-profiles'
import './dragon-theme.css'
import './WorkspaceCompanionLayout.css'

initializeExperienceProfile()

// A cross-origin, sandboxed fixed-URL document keeps account and share URLs out of analytics.
if (location.hostname === 'freetwai.com' && location.pathname === '/') {
  const frame = document.createElement('iframe')
  frame.src = 'https://aisns.evitina.tw/analytics-freetwai.html'
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.hidden = true
  document.body.appendChild(frame)
}

const root = document.getElementById('root')
if (!root) {
  throw new Error('找不到根節點')
}

// Keep a single recovery path even when the renderer itself cannot load.
function showStartupFailure(){
  root!.innerHTML='<main class="card stack" role="alert"><h1>頁面暫時無法開啟</h1><p>請重新載入，或回自由工坊。</p><button class="btn btn-primary">重新載入</button><a href="/">回自由工坊</a></main>'
  root!.querySelector('button')!.onclick=()=>location.reload()
}
const arcade=location.pathname==='/play'||location.pathname==='/play/'
const status=document.createElement('main')
status.className='card'
status.setAttribute('role','status')
status.textContent=`正在開啟${arcade?'遊樂場':'自由工坊'}…`
root.replaceChildren(status)
if(location.pathname==='/')beginPortalSession()

// Resolve the entry before rendering it. An initial Suspense reveal depends on
// a timer even after its import resolves, and froze clock-controlled journeys.
async function portal(){
  const [{preparePortal}]=await Promise.all([
    import('./Portal'),
    import('./language').then(({prepareInterfaceLanguage})=>prepareInterfaceLanguage()),
  ])
  return preparePortal()
}

async function play(){
  const registry=await fetch('/api/v1/public/guilds/guild_games/tools',{credentials:'omit'})
    .then(r=>r.ok?r.json():{items:[]}).catch(()=>({items:[]}))
  if(registry.items.some((tool:{tool_id:string})=>tool.tool_id==='arcade')){
    history.replaceState(null,'',location.pathname+location.search+'#guilds/guild_games/tools/arcade')
    return portal()
  }
  const entry=import('./games/AbsurdDaily')
  if(['photo','stamp','cash'].includes(new URLSearchParams(location.search).get('game')??''))void prepareDailyStyles()
  const {AbsurdDaily}=await entry
  return <AbsurdDaily/>
}

void Promise.all([import('react-dom/client'),arcade?play():portal()]).then(([{createRoot},content])=>{
  createRoot(root,{onUncaughtError:showStartupFailure}).render(<React.StrictMode>{content}</React.StrictMode>)
}).catch(showStartupFailure)

import {GuildToolDirectory} from '../guild-tools/GuildToolDirectory';
import {guildTool} from '../guild-tools/catalog';
import {TOOL_ONLY_GUILDS,guildKeyFromHash,guildActionFromHash} from '../modules/guild-launchpad-route';
import {lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {ExploreFeatureSearchContext} from '../modules/explore-feature-search';
import {useLanguage} from '../language';
import {matchExploreFeatures, placeViews} from './destinations';
import type {ReactNode} from 'react';
import type {PortalFeatureContext} from './types';
import {PORTAL_PLACES, resolvePortalRoute, type PortalRoute} from '../portal-route';
import type {TabId} from '../types';
const ObjectList=lazy(()=>import('../share/ObjectList'));
const AgentTokens=lazy(()=>import('../modules/AgentTokens').then(m=>({default:m.AgentTokens})));
const Arcade=lazy(()=>import('../games/AbsurdDaily').then(m=>({default:m.AbsurdDaily})));
const ClientConnections=lazy(()=>import('../modules/ClientConnections').then(m=>({default:m.ClientConnections})));
const CommunitySaved=lazy(()=>import('./CommunitySaved').then(m=>({default:m.CommunitySaved})));
const DeviceConnections=lazy(()=>import('../modules/DeviceConnections').then(m=>({default:m.DeviceConnections})));
const ModelSettings=lazy(()=>import('../modules/ModelSettings').then(m=>({default:m.ModelSettings})));
const RegisteredTools=lazy(()=>import('../frame-tools/RegisteredTools').then(m=>({default:m.RegisteredTools})));

type Props = {
  context: PortalFeatureContext;
  defaultTab: TabId;
  render: (tab: TabId, context: PortalFeatureContext) => ReactNode;
};

function pageContent({context, render}: Props, route: PortalRoute, tab: TabId) {
  const path = route.hash.split('?')[0];
  const {client, site, session} = context;
  if (route.place === 'automation') {
    if (path === '#automation/connections') return <ClientConnections client={client}/>;
    if (path === '#automation/agent' || !site?.private_ai_enabled) return <AgentTokens client={client}/>;
    if (path === '#automation/devices') return <DeviceConnections client={client}/>;
    if (path === '#automation/models') return <ModelSettings client={client}/>;
  }
  if (path === '#me/saved') {
    if (!site?.community_relations_enabled) return <section className="card stack">
      <h2>書籤與追蹤</h2><p className="field-hint">這個社群尚未開放書籤與追蹤。</p>
    </section>;
    const authKey = `${session.user.user_id}:${client.sessionGeneration}`;
    return <CommunitySaved key={authKey} client={client} authKey={authKey}/>;
  }
  return render(tab === 'messages' ? 'home' : tab, {
    ...context, locationHash: context.locationHash ? route.legacyHash : '',
  });
}

function guildToolsOpen(key: string, hash: string) {
  const action = guildActionFromHash(hash);
  return action === 'tools' || ((!action || action === 'start') && TOOL_ONLY_GUILDS.some(value => value === key));
}

type PlaceProps = {context: PortalFeatureContext; route: PortalRoute};
function GuildToolView({context, route, guildKey, children}: PlaceProps & {guildKey: string; children: ReactNode}) {
  const tool = route.toolId ? guildTool(guildKey, route.toolId) : undefined;
  const {selectTab, client, session, site} = context;
  return <Suspense fallback={<p role="status">載入工具…</p>}>
    <RegisteredTools onTools={context.onTools} guildKey={guildKey} toolId={route.toolId} client={client} memberKey={session.user.user_id}
      tool={tool} site={site} onNavigate={hash => selectTab('guilds', hash)}>
      {!tool && <p role="status">找不到這個工具。</p>}
      {tool?.tool_id === 'arcade' && <Arcade/>}
      {tool?.tool_id === 'work' && route.tab === 'tasks' &&
        <label className="field">工作檢視
          <select aria-label="工作檢視" value="discovery"
            onChange={event => selectTab(event.target.value === 'discovery' ? 'tasks' : 'workbench')}>
            <option value="execution">我的工作</option>
            <option value="discovery">探索任務</option>
          </select>
        </label>}
      {tool && tool.tool_id !== 'arcade' && children}
    </RegisteredTools>
  </Suspense>;
}

function GuildDirectory({selectTab, canManageGuild}: PortalFeatureContext) {
  return <>
    <button type="button" className="btn btn-secondary btn-small" onClick={() => selectTab('community')}>社群</button>
    {canManageGuild && <button type="button" className="btn btn-secondary btn-small"
      onClick={() => selectTab('guild-workspace')}>公會管理</button>}
    <GuildToolDirectory onOpen={hash => selectTab('guilds', hash)}/>
  </>;
}

function ViewPicker({route, views, selectTab}: {
  route: PortalRoute; views: ReturnType<typeof placeViews>; selectTab: PortalFeatureContext['selectTab'];
}) {
  const {choices, selected} = views;
  if (!selected) return null;
  const title = PORTAL_PLACES.find(place => place.id === route.place)?.title;
  return <label className="field place-view-picker">檢視
    <select aria-label={`${title}檢視`} value={selected.hash} onChange={event => {
      const choice = choices.find(c => c.hash === event.target.value);
      if (choice) selectTab(choice.tab, choice.hash);
    }}>
      {choices.map(c => <option value={c.hash} key={c.hash}>{c.title}</option>)}
    </select>
  </label>;
}

function Explore({context, children}: {context: PortalFeatureContext; children: ReactNode}) {
  const {t} = useLanguage();
  const search = useCallback((query: string) => matchExploreFeatures(query, context, t), [context,t]);
  const shares = useRef<HTMLElement>(null);
  // Home links straight to the shared objects (#explore?view=shares) instead of the top of Explore.
  const sharesView = new URLSearchParams(context.locationHash.split('?')[1]).get('view') === 'shares';
  useEffect(() => { if (sharesView) shares.current?.scrollIntoView({block: 'start'}); }, [sharesView]);
  return <>
    {context.site?.community_search_enabled
      ? <ExploreFeatureSearchContext.Provider value={search}>{children}</ExploreFeatureSearchContext.Provider>
      : <><PlaceFeatureSearch context={context}/>{children}</>}
    <section ref={shares} className="card stack" aria-label="大家的分享">
      <h2>大家的分享</h2>
      <Suspense fallback={<p role="status">正在載入分享…</p>}>
        <ObjectList client={context.client} filters/>
      </Suspense>
    </section>
  </>;
}

export function PlaceView(props: Props) {
  const {context, defaultTab} = props;
  const route = resolvePortalRoute(context.locationHash || '#' + defaultTab);
  const views = placeViews(route, context);
  const content = pageContent(props, route, views.tab);
  const key = guildKeyFromHash(route.hash);
  if (key && guildToolsOpen(key, route.hash)) {
    return <GuildToolView context={context} route={route} guildKey={key}>{content}</GuildToolView>;
  }
  return <>
    {route.place === 'guilds' && !key && route.tab === 'guilds' && <GuildDirectory {...context}/>}
    {route.place === 'me' && context.canManagePlatform &&
      <a className="btn btn-secondary btn-small" href="/admin">管理</a>}
    <ViewPicker route={route} views={views} selectTab={context.selectTab}/>
    {route.hash.split('?')[0] === '#explore' ? <Explore context={context}>{content}</Explore> : content}
  </>;
}

/** Feature lookup lives inside Explore when community search is disabled, alongside the unified search otherwise. */
function PlaceFeatureSearch({context}:{context:PortalFeatureContext}) {
 const {t}=useLanguage(),[query,setQuery]=useState(''),[open,setOpen]=useState(false);
 const root=useRef<HTMLDetailsElement>(null),trigger=useRef<HTMLElement>(null),input=useRef<HTMLInputElement>(null);
 const normalized=query.trim().toLocaleLowerCase();
 useEffect(()=>{if(open)input.current?.focus();else setQuery('');},[open]);
 useEffect(()=>{setOpen(false);},[context.locationHash]);
 useEffect(()=>{const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[]);
 const allMatches=matchExploreFeatures(query,context,t);
 return <details ref={root} className="card place-feature-search" open={open} onKeyDown={event=>{
  if(event.key!=='Escape'||!open)return;event.stopPropagation();
  if(event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;
  event.preventDefault();if(query)setQuery('');else{setOpen(false);trigger.current?.focus();}
 }}>
  <summary ref={trigger} aria-expanded={open} onClick={event=>{event.preventDefault();setOpen(value=>!value);}}>{t('nav.search')}</summary>
  <div className="stack place-feature-search-content">
   <label className="field"><span>{t('nav.search')}</span><input ref={input} type="search" autoComplete="off" maxLength={80} value={query} onChange={event=>setQuery(event.target.value)} placeholder={t('nav.example')}/></label>
   <p className="field-hint" role="status" aria-atomic="true">{normalized&&!allMatches.length?<>{t('nav.results')} · 0. {t('nav.searchHint')}</>:''}</p>
   {normalized&&<div className="actions" role="region" aria-label={t('nav.results')}>{allMatches.map(match=><button className="btn btn-secondary btn-small" key={match.id} type="button" onClick={()=>{setOpen(false);setQuery('');match.select();}}>{match.label}</button>)}</div>}
  </div>
 </details>;
}

import {matchesSkillBookUse,skillBookUses} from '../../../../modules/community/discovery-portal/skill-book-uses';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PortalClient } from '../api';
import type { TabId } from '../types';
import { SkillBookCard, bookCardFields, type CardSource, type IntroBook } from './SkillBookIntro';
import { distinctOriginalRepoCount } from './SkillBookCover';
import {SkillDiscoveryFilters,type SkillDiscoveryView} from './SkillDiscovery';
import {useSkillDiscovery,type SkillDiscoveryBook} from './skill-discovery-client';
import {useLanguage} from '../language';
import { BrandPoster, CommunityLinks } from './CommunityBrand';

export type SiteConfig = { agent_object_community_enabled?: boolean; line_enabled?:boolean; private_ai_enabled?: boolean; community_certification_enabled?:boolean;social_achievements_enabled?:boolean; commerce_drop_ship_enabled?:boolean; commerce_self_ship_enabled?:boolean;commerce_checkout_enabled?: boolean; ar_enabled?:boolean; short_videos_enabled?:boolean; registration_enabled: boolean; email_code_login_enabled?:boolean; password_recovery_enabled?: boolean; demo_accounts_enabled: boolean; public_mode: boolean; guild_launchpad_enabled?: boolean; supplier_console_enabled?: boolean; commerce_console_enabled?: boolean; distribution_photos_enabled?: boolean; supply_offer_photos_enabled?: boolean; store_appearance_enabled?: boolean; store_policies_enabled?: boolean; store_gallery_enabled?: boolean; store_variants_enabled?: boolean; store_categories_enabled?: boolean; supply_material_media_enabled?: boolean; supply_material_uploads_enabled?: boolean; hosted_store_photos_enabled?:boolean; hosted_store_photo_uploads_enabled?:boolean; community_discovery_enabled?: boolean; message_images_enabled?:boolean; member_blocking_enabled: boolean; member_reporting_enabled?: boolean; community_search_enabled?: boolean; community_relations_enabled?: boolean; personal_content_enabled?: boolean; notification_preferences_enabled?: boolean; first_participation_enabled?: boolean; squad_outcomes_enabled?: boolean; event_outcomes_enabled?: boolean; event_participation_enabled?: boolean; skill_book_star_gate_enabled?: boolean };

export type BookCard = Omit<IntroBook, 'guide' | 'original_cache' | 'source'> & { id: string; fork_url: string | null; license_status: string };
export type CatalogBook = BookCard & { source?: CardSource };
type CommunityCatalog = { metrics: { label: string; value: number; as_of: string; note: string }[]; skill_books: BookCard[]; project_links?: { title: string; url: string; description: string }[] };

type CommunityOverview = Pick<CommunityCatalog, 'metrics' | 'project_links'>;

// Both shelves and the overview share public reads. A failure must remain retryable.
const catalogs = new WeakMap<PortalClient, Promise<CommunityCatalog>>();
const overviews = new WeakMap<PortalClient, Promise<CommunityOverview>>();
function startCatalogRead<T>(client: PortalClient, reads: WeakMap<PortalClient, Promise<T>>, path: string) {
  const request = client.get<T>(path);
  reads.set(client, request);
  request.catch(() => reads.delete(client));
  return request;
}

export function loadCommunityCatalog(client: PortalClient) {
  return catalogs.get(client) ?? startCatalogRead(client, catalogs, '/community/cards');
}

function loadCommunityOverview(client: PortalClient) {
  // A previously opened shelf also includes the overview fields.
  return overviews.get(client) ?? catalogs.get(client)
    ?? startCatalogRead(client, overviews, '/community?projection=overview');
}

// A retry updates both shelves without reloading cards, submissions or member grants.
function sourceStore(client: PortalClient) {
  const listeners = new Set<() => void>();
  let snapshot: Map<string, CardSource> | 'failed' | undefined;
  let pending: Promise<void> | undefined;
  function publish(next: typeof snapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }
  function load() {
    if (snapshot instanceof Map || pending) return;
    publish(undefined);
    pending = client.get<{sources: CardSource[]}>('/community/book-sources')
      .then(({sources}) => publish(new Map(sources.map(source => [source.book_id, source]))))
      .catch(() => publish('failed'))
      .finally(() => { pending = undefined; });
  }
  return {
    load, getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
const sourceStores = new WeakMap<PortalClient, ReturnType<typeof sourceStore>>();

export function useShelfBooks(client: PortalClient, reload: number) {
  const [cards, setCards] = useState<BookCard[] | null>(null);
  const [error, setError] = useState(false);
  const generation = client.sessionGeneration;
  let store = sourceStores.get(client);
  if (!store) {
    store = sourceStore(client);
    sourceStores.set(client, store);
  }
  const sources = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    let active = true;
    setError(false);
    void loadCommunityCatalog(client).then(data => {
      if (active && client.sessionGeneration === generation) setCards(data.skill_books);
    }).catch(() => {
      if (active && client.sessionGeneration === generation) setError(true);
    });
    store.load();
    return () => { active = false; };
  }, [client, generation, reload, store]);
  const books = useMemo(() => cards && sources instanceof Map
    ? cards.map(book => ({...book, source: sources.get(book.id)})) : cards, [cards, sources]);
  const sourceRetry = cards && sources === 'failed' && <p className="field-hint" role="alert">
    原作資料暫時無法載入。<button type="button" className="btn btn-ghost btn-small" onClick={store.load}>重讀原作資料</button>
  </p>;
  return {books, error, sourceRetry};
}

export function matchesBookSearch(term: string, book: IntroBook) {
  const card = bookCardFields(book);
  return matchesSkillSearch(term, [book.title, book.description, card?.author_name, book.upstream_url, ...Object.values(card?.beginner ?? {})]);
}

/** A guild designates the book (statically or by an approved binding), or the member already holds it. The rest are 社群技能書. */
export function isGuildBook(book: CatalogBook, discovery: SkillDiscoveryBook | undefined, unlocked: readonly string[] = []) {
  return Boolean(book.official_guild_keys?.length || discovery?.official_guild_keys.length) || unlocked.includes(book.id);
}
/** Case-insensitive match over the text a reader sees on a skill book. */
export function matchesSkillSearch(term: string, values: (string | null | undefined)[]) {
  const needle = term.trim().toLocaleLowerCase();
  return !needle || values.join(' ').toLocaleLowerCase().includes(needle);
}

/** The same independent business and content-use controls serve both shelves. */
export function SkillBookPurposeFilters({category,onCategory,use,onUse,categories}:{category:string;onCategory:(value:string)=>void;use:string;onUse:(value:string)=>void;categories:readonly string[]}) {
  return <><label className="field">依工坊用途篩選<select value={category} onChange={event=>onCategory(event.target.value)}><option value="">全部用途</option>{categories.map(value=><option key={value} value={value}>{value}</option>)}</select></label><label className="field">依內容與技術用途篩選<select value={use} onChange={event=>onUse(event.target.value)}><option value="">全部（含未分類）</option>{skillBookUses.map(value=><option key={value} value={value}>{value}</option>)}</select></label></>;
}

export function RepositoryLibrary({ client, ids, excludeIds, access, title = '社群技能書', compact = false, shelf, headingLevel, eventLinksEnabled }: { client: PortalClient; ids?: string[]; excludeIds?:string[]; access?:'unlocked'|'locked'; title?: string; compact?: boolean; shelf?: 'guild'; headingLevel?: 2|3|4; eventLinksEnabled?:boolean }) {
  const searchInput=useRef<HTMLInputElement>(null);
  const [search,setSearch]=useState(''),[category,setCategory]=useState(''),[use,setUse]=useState(''),[reload,setReload]=useState(0),[view,setView]=useState<SkillDiscoveryView>('all'),[limit,setLimit]=useState(20);
  const scopeKey=`${access??''}:${(ids??[]).join(',')}:${(excludeIds??[]).join(',')}`;
  useEffect(()=>{setLimit(20);},[search,category,use,view,scopeKey]);
  const discovery=useSkillDiscovery();
  const {books:catalog,error,sourceRetry}=useShelfBooks(client,reload);
  const bookMeta=new Map(discovery.data?.books.map(book=>[book.book_id,book]));
  // The guild shelf holds only guild-designated books; 社群技能書 have their own shelf.
  const available=(catalog??[]).filter(book=>(!ids||ids.includes(book.id))&&(!excludeIds||!excludeIds.includes(book.id))&&(shelf!=='guild'||ids!==undefined||isGuildBook(book,bookMeta.get(book.id))));
  const categories=[...new Set(available.map(book=>bookCardFields(book)?.beginner?.category).filter((value):value is NonNullable<typeof value>=>!!value))];
  const discovered=available.filter(book=>{
    if(view==='all')return true;
    if(discovery.error)return false;
    const meta=bookMeta.get(book.id);
    if(!meta)return false;
    return view==='official'?meta.official_guild_keys.length>0:view==='today'?meta.is_new_today:view==='week'?meta.week_rank!==null:meta.month_rank!==null;
  });
  if(view==='week'||view==='month')discovered.sort((a,b)=>(view==='week'?bookMeta.get(a.id)!.week_rank!:bookMeta.get(a.id)!.month_rank!)-(view==='week'?bookMeta.get(b.id)!.week_rank!:bookMeta.get(b.id)!.month_rank!));
  const books=discovered.filter(book=>matchesSkillBookUse(book.id,use)&&(!category||bookCardFields(book)?.beginner?.category===category)&&matchesBookSearch(search,book));
  return <section className="stack community-library" aria-label={title}>
    {!compact && <header className="community-library-heading">
      <div><p className="home-eyebrow">共享資源庫</p><h3>{title}</h3></div>
      <img src="/art/rpg/skill-codex.webp" alt="" width="360" height="240" loading="lazy"/>
    </header>}
    {error && <div role="alert"><p>社群技能書暫時無法載入。</p><button type="button" className="btn btn-ghost" onClick={()=>setReload(value=>value+1)}>重新載入技能書</button></div>}
    {sourceRetry}
    {!catalog && !error && <p role="status">正在載入技能書…</p>}
    {catalog&&available.length===0&&<p className="muted">目前沒有可顯示的技能書。</p>}
    {catalog&&available.length>0&&<><div className="skill-library-filters"><label className="field">搜尋技能書<input ref={searchInput} type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="例如：貼文、商店、剪輯、找方向…"/></label><details className="skill-library-filter-drawer"><summary>篩選</summary><div className="stack skill-library-filter-body"><SkillDiscoveryFilters value={view} onChange={setView} official={shelf!=='guild'}/><SkillBookPurposeFilters category={category} onCategory={setCategory} use={use} onUse={setUse} categories={categories}/>{(search||category||use||view!=='all')&&<button type="button" className="btn btn-ghost" onClick={()=>{setSearch('');setCategory('');setUse('');setView('all');searchInput.current?.focus();}}>清除篩選</button>}</div></details></div><p className="skill-library-count" role="status">顯示 {distinctOriginalRepoCount(books)} / {distinctOriginalRepoCount(available)} 個原作資源</p></>}
    <div className="card-grid community-book-grid">{books.slice(0,limit).map(book=><SkillBookCard key={book.id} book={book} className="community-book" access={access} headingLevel={headingLevel} eventLinksEnabled={eventLinksEnabled}/>)}</div>
    {books.length>limit&&<div className="actions"><button type="button" className="btn btn-secondary" onClick={()=>setLimit(count=>count+20)}>更多</button></div>}
    {catalog&&available.length>0&&!books.length&&<p className="muted">{view!=='all'&&discovery.error?'請重讀徽章與榜單，或先查看全部技能。':view!=='all'&&discovery.loading&&!discovery.data?'正在載入技能書…':(view==='week'||view==='month')&&!discovered.length?'目前還沒有上榜的技能書。連結 GitHub，為喜歡的技能加星。':view==='today'&&!discovered.length?'今天尚未收錄新技能。':view==='official'&&!discovered.length?'目前尚未指定官方公會技能。':'沒有符合的技能書。試試另一個關鍵字或用途。'}</p>}
  </section>;
}

function CommunityTestWeek({ onOpen }: { onOpen: () => void }) {
  const {t}=useLanguage();
  return <section className="card stack community-test-week" aria-labelledby="community-test-week-title">
    <h3 id="community-test-week-title">{t('community.testWeek')}</h3>
    <p>{t('community.testWeekBody')}</p>
    <div className="actions"><button type="button" className="btn btn-ghost btn-small" onClick={onOpen}>{t('community.testerMap')}</button></div>
  </section>;
}
export function CommunityPanel({ client, onNavigate }: { client: PortalClient; onNavigate: (id: TabId) => void }) {
  const {t}=useLanguage();
  const [data, setData] = useState<CommunityOverview | null>(null), [error, setError] = useState(''), [reload, setReload] = useState(0), [projectLimit, setProjectLimit] = useState(20);
  useEffect(() => {
    let active = true;
    setError('');
    void loadCommunityOverview(client).then(value => { if (active) setData(value); }).catch(() => { if (active) setError('社群資料暫時無法載入。'); });
    return () => { active = false; };
  }, [client, reload]);
  const visibleProjects = (data?.project_links ?? []).filter(project => { try { return new URL(project.url).protocol === 'https:'; } catch { return false; } });
  return <section className="module-panel freedom-community">
    <header className="community-entry-hero">
      <div className="community-entry-copy"><h2>加入社群</h2><p>Discord 與 LINE 找夥伴。</p></div>
      <BrandPoster compact/>
    </header>
    <CommunityLinks/>
    <section className="card stack" aria-labelledby="community-hub-card-title">
      <h3 id="community-hub-card-title">{t('nav.community-hub')}</h3>
      <div className="actions"><button type="button" className="btn btn-secondary btn-small" onClick={()=>onNavigate('community-hub')}>{t('communityHub.open')}</button></div>
    </section>
    <section className="community-footprint" aria-labelledby="community-footprint-title">
      <header><p className="home-eyebrow">工作坊足跡</p><h3 id="community-footprint-title" data-guide-anchor="community:footprint">社群足跡</h3></header>
      {error && <div role="alert" className="banner banner-error"><p>{error}</p><button type="button" className="btn btn-ghost" onClick={() => setReload(value => value + 1)}>重新載入社群足跡</button></div>}
      {!data && !error && <p role="status">正在載入社群足跡…</p>}
      <div className="community-metrics">{data?.metrics.map(metric => <div className="community-metric" key={metric.label}>
        <p>{metric.label}</p><strong><span>約</span> {metric.value.toLocaleString('zh-TW')}</strong><p>{metric.note} · {metric.as_of}</p>
      </div>)}</div>
      <div className="community-metric-source"><a href="https://github.com/Hao0321/freeworkshop-open-data" target="_blank" rel="noopener noreferrer">查看社群開放資料 ↗</a></div>
    </section>
    <button className="btn btn-ghost" onClick={() => onNavigate('skills')}>前往技能書架</button>
    <details className="community-more"><summary>更多</summary><div className="stack community-more-body">
      <p className="muted">{t('communityHub.intro')}</p>
      <CommunityTestWeek onOpen={() => onNavigate('tester-map')}/>
      <section className="card stack community-project" aria-labelledby="community-erp-demo-title">
        <h3 id="community-erp-demo-title">ERP／CRM 產業範本試用</h3>
        <p>mars-tw 的 MIT 個人開源專案，提供零售、批發、服務、餐飲、製造、電商、專案及一般企業八種範本。每位訪客建立自己的模擬工作區，只使用測試幣與虛構商品。</p>
        <div className="actions"><a className="btn btn-ghost" href="https://freedom-erp-crm-demo.digimkt.workers.dev/" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">建立我的模擬測試系統 ↗</a><a className="btn btn-ghost" href="https://github.com/mars-tw/freedom-erp-crm" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">查看開源程式與一指令建立 ↗</a></div>
        <p className="hint">開啟獨立站點，不轉送工坊會員資料。公開測試資料閒置 72 小時後清除；沒有接入真實財務。</p>
      </section>
      {Boolean(visibleProjects.length) && <section className="stack community-projects" aria-labelledby="community-project-links">
        <header className="home-section-heading"><div><p className="home-eyebrow">工坊實作成果</p><h3 id="community-project-links">更多工坊作品</h3></div></header>
        <div className="card-grid">{visibleProjects.slice(0, projectLimit).map(project => <article className="card stack community-project" key={project.url}>
          <span className="community-project-orbit" aria-hidden="true">↗</span><h4>{project.title}</h4><p className="muted">{project.description}</p><a className="btn btn-ghost" href={project.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">查看專案網站 ↗</a>
        </article>)}</div>
        {visibleProjects.length > projectLimit && <div className="actions"><button type="button" className="btn btn-secondary" onClick={() => setProjectLimit(count => count + 20)}>更多</button></div>}
      </section>}
    </div></details>
  </section>;
}

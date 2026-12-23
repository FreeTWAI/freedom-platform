import {useCallback, useEffect, useRef, useState} from 'react';
import {ApplicationPageSchema, ApplicationReleaseViewSchema, type ApplicationView} from '../../../../contracts/guild-launchpad/v1/module-registry';
import type {z} from 'zod';
import type {WorkspaceView} from '../../../../contracts/guild-launchpad/v1/tenant';
import {ApiError, type PortalClient} from '../api';
import {recommendedApplications, type ApplicationRef} from '../../../../contracts/guild-launchpad/v1/config';
import {moduleWord} from './module-words';
import {ApplicationSkillSources, CommerceReadingReferences, PortableBusinessStatus} from './SkillBookUsage';
import {REASONS, applicationStatus, applicationKey, startable, savedLaunches, storeLaunch, launchable, tenantList, workspaceList, terminal, problemText, type SavedLaunch, type LaunchRequest} from './application-launch-shared';
import {LazyLaunchFlow} from './LazyGuildApplicationLaunch';
import './GuildLaunchpadApplications.css';
import './SkillBookIntro.css';

// Keep the existing reading-shell import contract while command consumers use the shared helpers directly.
export {startable, applicationStatus, type LaunchRequest} from './application-launch-shared';

const LICENSE = {reviewed: '已審查', unresolved: '待審查', blocked: '授權受阻'};
type Release = z.infer<typeof ApplicationReleaseViewSchema>;

export function GuildLaunchpadApplications({client, guildKey, publicMode, visitor, userId, onLogin, onWork, onStore, canLeave, registerPendingLeave, recommendedRefs = [], launchRequest, onLaunchStateChange}: {
  client: PortalClient; guildKey: string; publicMode: boolean; visitor?: boolean; userId?: string; onLogin?: () => void; canLeave: () => boolean; onWork?: (tenantId: string, workspaceId: string) => boolean; onStore?: (tenantId: string, instanceId: string) => boolean;
  recommendedRefs?: readonly ApplicationRef[]; launchRequest?: LaunchRequest;
  onLaunchStateChange?: (active: boolean, returnFocus?: HTMLButtonElement | null) => void;
  registerPendingLeave: (guard: (() => boolean) | null) => void;
}) {
  const [items, setItems] = useState<ApplicationView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [failedAction, setFailedAction] = useState<{kind: 'catalog'; cursor?: string} | {kind: 'release'; app: ApplicationView} | {kind: 'restore'} | null>(null);
  const [unavailable, setUnavailable] = useState<SavedLaunch[]>([]);
  const [restoredRow, setRestoredRow] = useState<SavedLaunch | undefined>();
  const [details, setDetails] = useState<Record<string, Release>>({});
  const [openDetail, setOpenDetail] = useState<string | null>(null);
  const [launch, setLaunch] = useState<ApplicationView | null>(null);
  const launchStateChange = useRef(onLaunchStateChange);
  launchStateChange.current = onLaunchStateChange;
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (launchStateChange.current) launchStateChange.current(Boolean(launch), launch ? undefined : opener.current);
    else if (!launch) opener.current?.focus();
  }, [launch]);
  const restored = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const extraPages = useRef(0);
  const handledLaunch = useRef<LaunchRequest | undefined>(undefined);
  const container = useRef<HTMLDivElement>(null);
  const flowLeaveGuard = useRef<(() => boolean) | null>(null);
  const registerFlowLeave = useCallback((guard: (() => boolean) | null) => {
    flowLeaveGuard.current = guard; registerPendingLeave(guard);
  }, [registerPendingLeave]);
  useEffect(() => {
    controller.current = new AbortController(); generation.current++;
    extraPages.current = 0; handledLaunch.current = undefined;
    setLaunch(null); setRestoredRow(undefined); setUnavailable([]); setCatalogLoaded(false); setFailedAction(null); restored.current = false; setItems([]); setCursor(null); setDetails({}); setOpenDetail(null); setProblem('');
    void load();
    return () => { controller.current?.abort(); generation.current++; };
  }, [client, guildKey, publicMode, userId]);
  useEffect(() => {
    if (!catalogLoaded || loading || problem || !cursor || extraPages.current >= 10) return;
    if (!recommendedRefs.some(ref => !items.some(app => app.application_key === ref.application_key && app.release_ref === ref.release_ref))) return;
    extraPages.current++;
    void load(cursor);
  }, [catalogLoaded, loading, problem, cursor, items, recommendedRefs]);
  useEffect(() => {
    if (!launchRequest || launchRequest === handledLaunch.current || publicMode || !userId) return;
    const app = items.find(item => item.application_key === launchRequest.application_key && item.release_ref === launchRequest.release_ref);
    if (!app) return;
    if (flowLeaveGuard.current && !flowLeaveGuard.current()) return;
    handledLaunch.current = launchRequest;
    if (!startable(app)) return;
    opener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setRestoredRow(undefined); setLaunch(app);
    if (launch && applicationKey(launch) === applicationKey(app)) {
      launchStateChange.current?.(true);
    }
  }, [launchRequest, items, publicMode, userId]);
  useEffect(() => {
    if (restored.current || publicMode || !userId || !catalogLoaded) return;
    restored.current = true;
    void restore();
  }, [catalogLoaded, publicMode, userId, guildKey, client]);
  async function restore() {
    if (!userId) return;
    const rows = savedLaunches(userId, guildKey);
    if (!rows.length) return;
    const ticket = generation.current; const signal = controller.current?.signal;
    try {
      const tenants = await tenantList(client, signal);
      const workspaces = new Map<string, WorkspaceView[]>();
      const hidden: SavedLaunch[] = []; let newest: {row: SavedLaunch; app: ApplicationView} | undefined;
      for (const row of rows) {
        const tenant = tenants.find(item => item.tenant_id === row.tenant_id && launchable(item));
        const app = row.application ?? items.find(item => item.application_key === row.application_key && item.release_ref === row.release_ref);
        if (tenant && !workspaces.has(tenant.tenant_id)) {
          try { workspaces.set(tenant.tenant_id, await workspaceList(client, tenant.tenant_id, signal)); }
          catch (error) {
            if (!(error instanceof ApiError) || error.network || ![403, 404].includes(error.status)) throw error;
            workspaces.set(tenant.tenant_id, []);
          }
        }
        if (ticket !== generation.current || signal?.aborted) return;
        if (tenant && app && workspaces.get(tenant.tenant_id)?.some(item => item.workspace_id === row.workspace_id)) newest = {row, app};
        else if (terminal(row.operation)) storeLaunch(userId, guildKey, row, true);
        else hidden.push(row);
      }
      setUnavailable(hidden);
      if (newest) { setRestoredRow(newest.row); setLaunch(newest.app); }
    } catch (error) {
      if (ticket === generation.current && !signal?.aborted) { setProblem(problemText(error)); setFailedAction({kind: 'restore'}); }
    }
  }
  function closeLaunch() { setLaunch(null); setRestoredRow(undefined); }
  async function load(next?: string) {
    const ticket = generation.current;
    setLoading(true); setProblem(''); setFailedAction(null);
    try {
      const page = ApplicationPageSchema.parse(await client.get(`/applications?guild_key=${encodeURIComponent(guildKey)}${next ? `&cursor=${encodeURIComponent(next)}` : ''}`, {signal: controller.current?.signal, skipAuthHandler: publicMode}));
      if (ticket !== generation.current) return;
      setItems(old => {
        const merged = next ? [...old] : [];
        const seen = new Set(merged.map(applicationKey));
        for (const app of page.items) {
          const key = applicationKey(app);
          if (seen.has(key)) continue;
          seen.add(key); merged.push(app);
        }
        return merged;
      }); setCursor(page.next_cursor); setCatalogLoaded(true);
    } catch (error) {
      if (ticket === generation.current && !(error instanceof ApiError && error.code === 'aborted')) { setProblem(problemText(error)); setFailedAction({kind: 'catalog', cursor: next}); }
    } finally { if (ticket === generation.current) setLoading(false); }
  }
  async function release(app: ApplicationView) {
    const key = applicationKey(app);
    if (openDetail === key) { setOpenDetail(null); return; }
    const ticket = generation.current; setProblem(''); setFailedAction(null);
    try {
      const detail = details[key] ?? ApplicationReleaseViewSchema.parse(await client.get(`/applications/${encodeURIComponent(app.application_key)}/releases/${encodeURIComponent(app.release_ref)}`, {signal: controller.current?.signal, skipAuthHandler: publicMode}));
      if (ticket !== generation.current) return;
      if (detail.application_key !== app.application_key || detail.release_ref !== app.release_ref) {
        throw new ApiError({message: '版本資料與所選應用不一致，請重新讀取。', code: 'application_release_mismatch'});
      }
      setDetails(old => ({...old, [key]: detail})); setOpenDetail(key);
    } catch (error) {
      if (ticket === generation.current && !(error instanceof ApiError && error.code === 'aborted')) { setProblem(problemText(error)); setFailedAction({kind: 'release', app}); }
    }
  }
  function retryCatalog() {
    if (failedAction?.kind === 'release') void release(failedAction.app);
    else if (failedAction?.kind === 'restore') { setProblem(''); setFailedAction(null); void restore(); }
    else void load(failedAction?.cursor);
  }
  const recommended = recommendedApplications(recommendedRefs, items);
  const recommendedKeys = new Set(recommended.map(applicationKey));
  const remaining = items.filter(app => !recommendedKeys.has(applicationKey(app)));
  const CardHeading = recommended.length ? 'h4' : 'h3';
  const card = (app: ApplicationView, isRecommended = false) => {
      const supply = guildKey === 'guild_product_quality_supply' && app.application_key === 'hosted-store';
      const displayName = supply ? '商品與供貨' : app.display_name;
      const key = applicationKey(app);
      const detail = details[key];
      return <article key={key} className="application-card stack">
        <div className="application-heading"><CardHeading>{displayName}</CardHeading>{isRecommended && <span className="pill">公會推薦</span>}<span className="pill">{applicationStatus(app)}</span></div>
        {app.module_requirements.length > 0 && <div className="application-capabilities" aria-label="工具使用的模組"><span>會使用</span><ul>{app.module_requirements.map(requirement => <li key={requirement.requirement_key}>{supply && requirement.module_key === 'storefront' ? '供貨商品庫' : moduleWord(requirement.module_key)}{!requirement.required && '（選用）'}</li>)}</ul></div>}
        <div className="application-actions"><button type="button" className="btn btn-ghost btn-small" aria-expanded={openDetail === key} onClick={() => void release(app)}>版本資料</button>
          {!publicMode && <button type="button" className="btn btn-secondary btn-small" disabled={!startable(app)} onClick={event => { if (flowLeaveGuard.current && !flowLeaveGuard.current()) return; opener.current = event.currentTarget; setLaunch(app); }}>啟動應用</button>}
        </div>
        {!publicMode && app.eligibility?.reason_codes.map(code => <p key={code} className="field-hint">{visitor && ((code === 'commerce_guild_member_required' && guildKey === 'guild_commerce_sales')
            || (code === 'guild_member_required' && guildKey === 'guild_product_quality_supply'))
            ? '先加入這個公會，實習成員也可以開始設定。'
            : visitor && code === 'guild_full_member_required' ? '先加入這個公會，才能啟動應用。' : REASONS[code]}</p>)}
        {!publicMode && app.eligibility?.reason_codes.includes('tenant_manage_required') && <div className="application-actions"><a className="btn btn-ghost" href="#business" onClick={event => { if (!canLeave()) event.preventDefault(); }}>建立或選擇業務空間</a></div>}
        {openDetail === key && detail && <section className="stack" aria-label={`${displayName}版本資料`}>
          <p>{detail.runtime_profiles.includes('hosted-reviewed') ? '站內應用版本' : '應用版本'}：{detail.release_ref} · 授權：{LICENSE[detail.license_state]}</p>
          {detail.runtime_profiles.includes('hosted-reviewed') && <p className="field-hint">此版本使用本站會員、業務空間與資料；原作的功能或安裝說明不直接代表本站功能。啟動仍依目前資格辦理。</p>}
          <p className="field-hint">來源以固定提交與成品摘要核對。</p>
          <p>來源提交：<code>{detail.source_commit.slice(0, 12)}</code></p>
          <p>成品摘要：<code>{detail.artifact_digest.value.slice(0, 12)}</code></p>
          <p>授權審查：{LICENSE[detail.license_state]} · {detail.license_review_ref ?? '尚無審查參照'}</p>
          <ApplicationSkillSources refs={detail.skill_book_refs}/>
          {detail.application_key === 'hosted-store' && <><PortableBusinessStatus/><CommerceReadingReferences/></>}
          <ul>{detail.module_requirements.map(requirement => <li key={requirement.requirement_key}>{supply && requirement.module_key === 'storefront' ? '供貨商品庫' : moduleWord(requirement.module_key)}：{requirement.required ? '必要' : '選用'}，{requirement.allow_reuse ? '允許共用既有實例' : '須建立獨立空白實例'}</li>)}</ul>
        </section>}
      </article>;
  };
  return <div className="launchpad-applications stack" ref={container}>
    {problem && <p role="alert" className="banner banner-error">{problem}<button type="button" className="btn btn-ghost" onClick={retryCatalog}>重試</button></p>}
    {loading && <p role="status" aria-live="polite">正在載入應用…</p>}
    {!loading && !problem && items.length === 0 && <p>此公會目前沒有已核准的應用</p>}
    <p className="field-hint application-catalog-intro">先看工具會使用哪些模組，再選擇啟動。能否啟動依你的會員資格與業務空間權限判定。</p>
    <details open={!launch} className="stack application-catalog"><summary hidden={!launch}>選擇其他工具</summary>
    {recommended.length ? <>
      <section className="guild-launchpad-recommendations application-catalog-grid" aria-label="公會推薦"><h3>公會推薦</h3>{recommended.map(app => card(app, true))}</section>
      {remaining.length > 0 && <section className="application-catalog-grid" aria-label="其他應用"><h3>其他應用</h3>{remaining.map(app => card(app))}</section>}
    </> : <div className="application-catalog-grid">{items.map(app => card(app))}</div>}
    </details>
    {unavailable.map(row => <div role="status" key={row.key}>
      <p>
      {row.application?.display_name ?? items.find(item => item.application_key === row.application_key && item.release_ref === row.release_ref)?.display_name ?? row.application_key}：上次的啟動結果目前無法在這裡查看（{row.operation ? `操作識別碼 ${row.operation.operation_id}` : '尚未取得操作識別碼'}）。你可能已不是該業務空間的擁有者或管理員，或業務空間、工作區已無法使用；操作本身不會因此停止。</p>
      <div className="application-actions"><button type="button" className="btn btn-ghost" onClick={() => { storeLaunch(userId!, guildKey, row, true); setUnavailable(old => old.filter(item => item.key !== row.key)); }}>不再追蹤</button></div>
    </div>)}
    {launch && userId && <LazyLaunchFlow key={applicationKey(launch)} client={client} guildKey={guildKey} userId={userId} app={launch} onClose={closeLaunch} onWork={onWork} onStore={onStore} canLeave={canLeave} registerPendingLeave={registerFlowLeave} restoredRow={restoredRow}/>}
    {cursor && <div className="application-actions"><button type="button" className="btn btn-ghost" disabled={loading} onClick={() => void load(cursor)}>載入更多</button></div>}
    {publicMode && items.length > 0 && <div>登入後可確認啟動資格。{onLogin && <div className="application-actions"><button type="button" className="btn btn-ghost" onClick={onLogin}>登入查看資格</button></div>}</div>}
  </div>;
}

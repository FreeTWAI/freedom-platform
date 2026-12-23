import {z} from 'zod';
import {OpaqueId} from '../../../../contracts/common/v1/identity';
import {TenantPageSchema, WorkspacePageSchema, type TenantView, type WorkspaceView} from '../../../../contracts/guild-launchpad/v1/tenant';
import {ApplicationViewSchema, LaunchInputSchema, RegistryOperationSchema, type ApplicationView, type RegistryOperation} from '../../../../contracts/guild-launchpad/v1/module-registry';
import {ApiError, type PortalClient} from '../api';

// Shared eligibility, receipt storage and authorized reads, without importing either UI.
export const REASONS: Record<string, string> = {
  guild_member_required: '需要商品品質與供應公會的有效成員身分，實習成員也可開始供貨。',
  commerce_guild_member_required: '建立零售商店需要電商公會的有效成員身分，實習成員也可以開始。',
  guild_full_member_required: '需要這個公會的正式會員身分，請在聊天室聯絡會長。',
  tenant_manage_required: '你目前沒有可管理的業務空間，請前往業務空間建立或接受邀請。',
  policy_unconfigured: '業務空間尚未設定容量政策，請聯絡擁有者。',
  application_not_available: '這個應用版本目前無法啟動，可以先閱讀版本資料。',
};
export function applicationStatus(app: ApplicationView): string {
  if (app.release_status === 'retired' || app.license_state === 'blocked') return '停用／版本需更新';
  if (app.release_status !== 'available' || app.license_state !== 'reviewed') return '審核中';
  if (!app.runtime_profiles.includes('hosted-reviewed')) return '外部／試用';
  return '可用';
}
export function applicationKey(app: ApplicationView) { return `${app.application_key}:${app.release_ref}`; }
export const startable = (app: Pick<ApplicationView, 'eligibility'>) => app.eligibility?.can_launch === true
  || (app.eligibility?.tenant_action === 'create' && app.eligibility.reason_codes.length > 0
    && app.eligibility.reason_codes.every(code => code === 'tenant_manage_required'));
export type LaunchRequest = {application_key: string; release_ref: string; nonce: number};

const SavedLaunchSchema = z.object({
  tenant_id: OpaqueId, workspace_id: OpaqueId, application_key: ApplicationViewSchema.shape.application_key,
  release_ref: ApplicationViewSchema.shape.release_ref, key: z.string().uuid(), input: LaunchInputSchema,
  operation: RegistryOperationSchema.nullable(), application: ApplicationViewSchema.optional(),
}).strict();
export type SavedLaunch = z.infer<typeof SavedLaunchSchema>;
function launchKey(userId: string, guildKey: string) { return `freedom-application-launch:${userId}:${guildKey}`; }
export function savedLaunches(userId: string, guildKey: string): SavedLaunch[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(launchKey(userId, guildKey)) ?? '[]');
    return Array.isArray(value) ? value.flatMap(row => { const parsed = SavedLaunchSchema.safeParse(row); return parsed.success ? [parsed.data] : []; }) : [];
  }
  catch { return []; }
}
export function savedStoreLaunch(userId: string, guildKey: string) {
  return savedLaunches(userId, guildKey).filter(row => row.application_key === 'hosted-store').at(-1);
}
export function storeLaunch(userId: string, guildKey: string, item: SavedLaunch, remove = false) {
  const old = savedLaunches(userId, guildKey).filter(row => row.key !== item.key);
  sessionStorage.setItem(launchKey(userId, guildKey), JSON.stringify(remove ? old : [...old, item]));
}
export function launchable(tenant: TenantView) { return tenant.status === 'active' && ['owner', 'admin'].includes(tenant.my_membership.role); }
export async function tenantList(client: PortalClient, signal?: AbortSignal) {
  const rows: TenantView[] = []; let cursor: string | null = null;
  do {
    const page = TenantPageSchema.parse(await client.get(`/tenants?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, {signal}));
    rows.push(...page.items); cursor = page.next_cursor;
  } while (cursor);
  return rows;
}
export async function workspaceList(client: PortalClient, tenantId: string, signal?: AbortSignal) {
  const rows: WorkspaceView[] = []; let cursor: string | null = null;
  do {
    const page = WorkspacePageSchema.parse(await client.get(`/tenants/${tenantId}/workspaces?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, {signal}));
    rows.push(...page.items.filter(item => item.status === 'active')); cursor = page.next_cursor;
  } while (cursor);
  return rows;
}
export const DIMENSION: Record<string, string> = {
  module_instances: '模組實例數', 'module_instances.work': '人工工作實例數', 'module_instances.storefront': '商店實例數', concurrent_provisions: '同時配置數',
  retained_bytes: '保存位元組', work_items: '工作數',
};
// Keep domain codes explicit; the original server detail is shown before this next step.
export const NEXT: Record<string, string> = {
  plan_stale: '方案已過期，請重新產生。選擇已保留，請核對最新候選與版本。',
  version_conflict: '版本已改變。選擇已保留，請核對最新候選與版本。',
  instance_changed: '實例已改變，請核對最新候選與版本。',
  instance_unavailable: '請選擇另一個可用實例，或建立獨立空白實例。',
  storefront_exists: '這個業務空間已經有商店，請沿用它。',
  installation_selection_required: '請沿用這個工作區的現有安裝，或選擇另一個工作區。',
  dependency_selection_required: '請明確選擇每個模組實例，再產生方案。',
  instance_selection_required: '請選擇要共用的實例，再產生方案。',
  workspace_binding_conflict: '這個工作區已綁定其他實例，請選擇另一個工作區。',
  workspace_unavailable: '請選擇另一個可用工作區。',
  quota_exceeded: '既有工作仍可使用，請聯絡業務空間擁有者調整容量。',
  policy_unconfigured: '請聯絡業務空間擁有者設定容量政策。',
  guild_full_member_required: REASONS.guild_full_member_required,
  guild_member_required: REASONS.guild_member_required,
  commerce_guild_member_required: REASONS.commerce_guild_member_required,
  capability_denied: '請切換到你擁有或管理的業務空間，或聯絡其擁有者。',
  tenant_not_found: '請切換業務空間，並確認目前成員資格。',
  not_found: '請重新載入目前業務空間，確認目標仍可讀取。',
  guild_not_found: '請返回公會列表，選擇可讀取的公會。',
  application_not_available: REASONS.application_not_available,
  license_unresolved: '授權尚未核准，請先閱讀版本資料。',
  idempotency_conflict: '原操作識別碼與內容不一致，已記錄問題。請保留原操作並聯絡支援。',
  operation_not_cancellable: '操作已結束，請查看目前進度。',
  authority_changed: '授權版本已改變，請核對原操作或聯絡支援。',
  dependency_in_use: '依賴仍在使用，請聯絡業務空間擁有者。',
  contract_incompatible: '版本不相容，請選擇其他實例或聯絡支援。',
  dependency_cycle: '依賴形成循環，請聯絡支援核對這個應用版本。',
  configuration_invalid: '此版本無法接受空白設定，請聯絡支援核對版本。',
  invalid_cursor: '分頁已無法讀取，請重新載入清單。',
  invalid_input: '請檢查選擇後再送出。', validation_failed: '請檢查選擇後再送出。', invalid_json: '請重新載入頁面後再送出。',
  idempotency_required: '操作識別碼無效，請聯絡支援。', invalid_version: '版本格式無效，請重新載入原操作。',
  version_required: '缺少版本，請重新載入原操作。',
  login_required: '請重新登入後查看原操作。', session_expired: '請重新登入後查看原操作。',
  dependency_unavailable: '依賴暫時無法回應，請核對原操作。',
  tenant_context_unavailable: '業務空間暫時無法讀取，請稍後查看原操作。',
  failed_known: '請保留操作識別碼並聯絡業務空間擁有者。',
  effect_identity_conflict: '原效果需要支援人員核對，請保留操作識別碼。',
  attempt_limit: '已達核對次數上限，請聯絡支援。', member_cancelled: '已停止後續步驟，既有資料會保留。',
  provider_missing: '提供者暫時無法使用，請核對原操作或聯絡支援。',
  effect_unknown: '原效果尚未確認，請核對原操作；既有資料會保留。',
  foundation_mapping_unavailable: '資源範圍暫時無法讀取，請稍後查看原操作。',
  principal_disabled: '請聯絡支援確認你的身分狀態。', scope_disabled: '請切換業務空間或聯絡其擁有者。',
  tenant_suspended: '請聯絡業務空間擁有者恢復使用。', tenant_recovery_required: '請聯絡業務空間擁有者完成復原。',
  tenant_capability_denied: '請切換到可用的業務空間。',
  invalid_expected_version: '版本格式無效，請重新載入原操作。', invalid_command_json: '請重新載入頁面並核對操作內容。',
  invalid_scoped_command: '請保留操作識別碼並聯絡支援。', invalid_operation: '請保留操作識別碼並聯絡支援。',
  invalid_target: '請重新載入業務空間並核對目標。', scoped_context_required: '請聯絡支援核對操作範圍。',
  scoped_context_active: '請保留操作識別碼並聯絡支援。', internal_error: '請保留原操作並稍後查看進度。',
  host_rejected: '請從目前工作台重新載入頁面。', origin_rejected: '請從目前工作台重新載入頁面。',
  csrf_rejected: '請重新載入頁面後查看原操作。', json_required: '請重新載入頁面後再送出。',
  body_too_large: '內容過長，請重新核對選擇。',
  onboarding_required: '請先選擇主要公會，再返回查看原操作。',
};
export function joinWords(left: string, right: string) { return left ? `${left}${/[。！？；）」]$/.test(left) ? '' : ' '}${right}` : right; }
export function problemText(error: unknown, actionHeld = false, nextSteps = NEXT) {
  if (!(error instanceof ApiError)) return '回應未能確認，請查看原操作。';
  if (error.network) return actionHeld ? joinWords(error.message, '原操作識別碼已保留。') : error.message;
  let detail = error.detail ?? error.message;
  const dimension = error.code === 'quota_exceeded' ? Object.keys(DIMENSION).find(key => detail.includes(`（${key}）`) || detail.includes(`(${key})`)) : undefined;
  if (dimension) detail = joinWords(detail.replace(`（${dimension}）`, '').replace(`(${dimension})`, '').trimEnd(), `容量維度：${DIMENSION[dimension]}。`);
  return joinWords(detail, nextSteps[error.code ?? ''] ?? '請保留操作識別碼並聯絡支援。');
}
export function terminal(operation: RegistryOperation | null) { return operation && ['succeeded', 'failed', 'cancelled'].includes(operation.state); }

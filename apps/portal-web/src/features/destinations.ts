import {settingsHash, type SettingsView} from '../modules/account-settings-view';
import type {InterfaceMessage} from '../interface-messages';
import type {useLanguage} from '../language';
import {portalHash, type PortalPlace, type PortalRoute} from '../portal-route';
import type {ShareTarget} from '../share/share-targets';
import type {TabId} from '../types';
import {TAB_TITLES} from './metadata';
import {guildTool, toolHash} from '../guild-tools/catalog';
import type {FinderTool, PortalFeatureContext} from './types';

export type Access = Pick<PortalFeatureContext, 'site' | 'canManageGuild'> & {registeredTools?: FinderTool[]};
export type Translate = ReturnType<typeof useLanguage>['t'];
type Page = {tab: TabId; hash: string};
const page = (tab: TabId, hash = portalHash(tab)): Page => ({tab, hash});

// Keep deep links next to their parent tab. The shell owns navigation and all leave guards.
const settings = (view: SettingsView) => page('account', settingsHash(view));
const views = {
  credit: page('promotion'),
  saved: page('profile', '#me/saved'),
  publicPage: settings('page'),
  linkAccounts: settings('connections'),
  recognition: settings('recognition'),
  avatar: settings('avatar'),
  socialLinks: settings('socialLinks'),
  privacy: settings('privacy'),
  cardSharing: settings('cardSharing'),
  security: settings('security'),
  loginEmail: settings('loginEmail'),
  twoFactor: settings('twoFactor'),
  notifications: settings('notifications'),
  agent: page('private-ai', '#automation/agent'),
  devices: page('private-ai', '#automation/devices'),
  models: page('private-ai', '#automation/models'),
  connections: page('private-ai', '#automation/connections'),
  commerceSupply: page('stores', portalHash('stores', '/supply')),
  arcade: page('guilds', '#guilds/guild_games/tools/arcade'),
};
type ViewId = TabId | keyof typeof views;
type Action = Exclude<ShareTarget, 'resource'>;
type Id = ViewId | Action;
const groups = {
  quick: ['tasks','post','messages','skills'],
  projects: ['workbench','guilds','squads','cocreation','engagement','positioning','newbie-village','tester-map','guild-workspace'],
  create: ['work','opensource','collaborate','cocreate'],
  connect: ['home','credit','friends','members','community-search','showcase','events','highlights','services','community','community-hub'],
  personal: ['profile','saved','account','publicPage','avatar','socialLinks','cardSharing','recognition','todos','business','promotion'],
  accountTools: ['privacy','security','loginEmail','twoFactor','linkAccounts','notifications'],
  businessTools: ['reservations','stores','commerceSupply','supplier','retail','marketing','virtual-commerce','product-start','product','product-store','product-supply'],
  automationTools: ['agent','private-ai','devices','models','connections','ar','arcade'],
} as const satisfies Record<string, readonly Id[]>;
export type Group = keyof typeof groups;
export type Destination = {id: Id | `tool:${string}`; label: string; terms: string; group: Group} & (Page | {share: ShareTarget});

const pickerViews: Partial<Record<PortalPlace, ReadonlyArray<[ViewId, string]>>> = {
  explore: [['community-search','搜尋'], ['members','夥伴'], ['skills','資源'], ['showcase','作品'], ['events','活動'], ['highlights','成果'], ['services','服務']],
  me: [['profile','個人頁'], ['promotion','我的貢獻'], ['saved','書籤與追蹤'], ['account','設定'], ['todos','入門'], ['messages','訊息'], ['friends','聯絡人'], ['squads','小隊'], ['business','工作區'], ['reservations','訂單']],
  automation: [['agent','我的 Agent'], ['private-ai','私人工作'], ['devices','裝置連線'], ['models','模型設定'], ['connections','工具連線']],
};

function available(id: Id, {site, canManageGuild}: Access): boolean {
  switch (id) {
    case 'guild-workspace': return !!canManageGuild;
    case 'my-content': return !!site?.personal_content_enabled;
    case 'saved': return !!site?.community_relations_enabled;
    case 'notifications': return !!site?.notification_preferences_enabled;
    case 'recognition': return !!(site?.community_certification_enabled || site?.social_achievements_enabled);
    case 'community-search': return !!site?.community_search_enabled;
    case 'private-ai': case 'models': case 'devices': return !!site?.private_ai_enabled;
    case 'commerceSupply': case 'product-supply': case 'product-store': case 'stores': return !!site?.guild_launchpad_enabled;
    default: return true;
  }
}

function view(id: ViewId): Page {
  return id in views ? views[id as keyof typeof views] : page(id as TabId);
}

export function placeViews(route: PortalRoute, access: Access) {
  const choices = (pickerViews[route.place] ?? [])
    .filter(([id]) => available(id, access))
    .map(([id, title]) => ({...view(id), title}));
  // An unavailable Explore search falls back to resources, even on the bare place URL.
  const tab = route.tab === 'community-search' && !available(route.tab, access) ? 'skills' : route.tab;
  const path = route.hash.split('?')[0];
  const selected = route.place === 'explore' ? choices.find(c => c.tab === tab) :
    choices.filter(c => path === c.hash || path.startsWith(c.hash + '/'))
      .sort((a,b) => b.hash.length - a.hash.length)[0];
  return {choices, selected: selected ?? choices[0], tab};
}

const keywords: Partial<Record<Id, string>> = {
  'community-hub':'社群 入口 LINE Discord Claude Codex Grok', ar:'相機 圖案 掃描 衣服 海報 名片',
  messages:'聊天室 對話 私訊', members:'人才 找夥伴 媒合', skills:'學習 資源 免費 領取技能書',
  tasks:'任務 貢獻 參與 探索任務', 'private-ai':'私人工作與 AI 私人 AI 工作室 草稿 模型 執行',
  workbench:'我的工作 任務協作 認領任務 提交成果', showcase:'作品與需求 作品與合作 分享 展示 需求 找人',
  opensource:'投稿 提交 上傳 GitHub 開源 工具 技能', supplier:'商品 商店 供應商', retail:'電商 販售 商店',
  account:'個人資料 設定 暱稱', security:'密碼 修改密碼 登入裝置 停用帳號', privacy:'隱私 聯絡方式',
  avatar:'照片 大頭貼', twoFactor:'雙因素 2FA TOTP', loginEmail:'email 郵件', notifications:'提醒 訂閱', friends:'朋友 好友 私訊', business:'業務 工作區 邀請',
  reservations:'預留 訂單 查詢 取消', stores:'商店 開店 店鋪 商品 上架 發布',
  'tester-map':'測試 測試週 回報 問題 社群測試', commerceSupply:'供應商 供貨 商品庫',
  post:'貼文 寫動態 分享近況', home:'動態', arcade:'小遊戲', positioning:'測驗',
  linkAccounts:'連結帳號 綁定', saved:'收藏', promotion:'推廣排行榜', todos:'新手',
};
const labels: Partial<Record<Id, InterfaceMessage>> = {
  reservations:'nav.commerceOrders', supplier:'nav.commerceSupplier', retail:'nav.commerceRetail',
};
const purposes: Partial<Record<Id, InterfaceMessage>> = {
  stores:'nav.commerceStorePurpose', reservations:'nav.commerceOrdersPurpose', marketing:'nav.commerceMarketingPurpose',
  supplier:'nav.commerceSupplierPurpose', retail:'nav.commerceRetailPurpose', commerceSupply:'nav.commerceSupplyPurpose',
};

const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();

function describe(id: Id, t: Translate) {
  const name = t(`nav.${id}`);
  const label = labels[id] ? t(labels[id]) : name;
  const title = id in TAB_TITLES ? TAB_TITLES[id as TabId] : '';
  const terms = normalize([label, name, title, keywords[id]].join(' '));
  return {id, label, terms};
}

function target(id: Id): Page | {share: ShareTarget} {
  if (id === 'promotion') return page('promotion', portalHash('promotion', '', 'view=rankings'));
  if (id === 'opensource') return {share: 'resource'};
  if (id in TAB_TITLES || id in views) return view(id as ViewId);
  return {share: id as Action};
}

export function destinations(access: Access, t: Translate): Destination[] {
  const items: Destination[] = (Object.keys(groups) as Group[]).flatMap(group => groups[group]
    .filter(id => available(id, access))
    .map(id => {
      const item = describe(id, t);
      // The original social and content URLs now open Home and the owner's space.
      if (id === 'home') item.terms += ' ' + describe('social', t).terms;
      if (id === 'profile' && available('my-content', access)) item.terms += ' ' + describe('my-content', t).terms;
      return {...item, group, ...target(id)};
    }));
  for (const tool of access.registeredTools ?? []) {
    if (guildTool(tool.guild_key, tool.tool_id)) continue;
    if (tool.tool_id === 'ar' && !access.site?.ar_enabled) continue;
    if (['catalog','store'].includes(tool.tool_id) && !access.site?.guild_launchpad_enabled) continue;
    const hash = toolHash(tool);
    items.push({id:`tool:${hash}`, group:'projects', label:tool.title, terms:normalize(tool.title), ...page('guilds', hash)});
  }
  return items;
}

export function filterDestinations(items: Destination[], raw: string) {
  const query = normalize(raw);
  if (!query) return items;
  const words = query.split(/\s+/);
  const rank = (item: Destination) => normalize(item.label) === query ? 0 : normalize(item.label).includes(query) ? 1 : 2;
  return items.filter(item => words.every(word => item.terms.includes(word))).sort((a,b) => rank(a) - rank(b));
}

// Explore already shows its own views. Keep the historical search labels, order and disabled-page explanations.
export function matchExploreFeatures(raw: string, context: PortalFeatureContext, t: Translate) {
  const query = normalize(raw);
  if (!query) return [];
  const ids: ViewId[] = ['commerceSupply', ...Object.keys(TAB_TITLES) as TabId[]];
  return ids.filter(id => !pickerViews.explore?.some(([key]) => key === id))
    .filter(id => id === 'private-ai' || id === 'stores' || available(id, context))
    .map(id => ({...describe(id,t), ...view(id)}))
    .filter(({terms, id}) => {
      if (terms.includes(query)) return true;
      // Explore includes longer descriptions. The shortcut only indexes names and explicit aliases.
      const purpose = purposes[id];
      if (purpose && normalize(t(purpose)).includes(query)) return true;
      return id === 'commerceSupply' && normalize(t('stores.supplyTitle')).includes(query);
    })
    .map(({id, label, tab, hash}) => ({
      id: id === 'commerceSupply' ? '__supply__' : id, label, select: () => context.selectTab(tab,hash),
    }));
}

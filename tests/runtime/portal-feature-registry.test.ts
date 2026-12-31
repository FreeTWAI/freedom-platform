import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidElement, type ReactElement } from 'react';
import { PortalClient } from '../../apps/portal-web/src/api.js';
import type { PortalFeatureContext, PortalFeatureEntries, PortalFeatureEntry } from '../../apps/portal-web/src/features/types.js';
import { composePortalFeatures } from '../../apps/portal-web/src/features/composition.js';
import { PORTAL_FEATURE_METADATA, TAB_TITLES, TAB_GUIDANCE } from '../../apps/portal-web/src/features/metadata.js';
import { commerceFeatures, HostedOrderPage } from '../../apps/portal-web/src/features/commerce.js';
import { identityFeatures } from '../../apps/portal-web/src/features/identity.js';
import type { TabId, SessionPayload } from '../../apps/portal-web/src/types.js';

function fixture(overrides: Partial<PortalFeatureContext> = {}): PortalFeatureContext {
  return {
    client: new PortalClient(),
    session: { user: { user_id: 'synthetic-member-a', display_name: '測試會員' }, csrf_token: 'synthetic-csrf-a' } as SessionPayload,
    site: null,
    locationHash: '#reservations',
    selectTab: () => {}, openHomeJournal: () => false, friendScope: 'accepted', notificationTarget: null, headerMember: null,
    registerPageLeave: () => {}, replaceBuyerLocation: () => {}, onSessionExpired: () => {},
    openMemberMessage: () => {}, showIncomingFriends: () => {},
    ...overrides,
  };
}

function element(value: unknown): ReactElement<Record<string, any>> {
  assert.ok(isValidElement(value));
  return value as ReactElement<Record<string, any>>;
}

function completeEntries(render: PortalFeatureEntry['render'] = () => null): PortalFeatureEntries {
  return Object.fromEntries(Object.keys(PORTAL_FEATURE_METADATA).map(id => [id, {
    moduleId: 'synthetic-owner', placement: 'page', render,
  }])) as PortalFeatureEntries;
}

test('feature composition rejects duplicate, missing and unknown pages without invoking feature code', () => {
  let renders = 0;
  const complete = completeEntries(() => { renders++; return null; });
  const composed = composePortalFeatures([complete]);
  assert.deepEqual(Object.keys(composed), Object.keys(TAB_TITLES));
  assert.deepEqual(Object.keys(TAB_GUIDANCE), Object.keys(TAB_TITLES));
  assert.equal(renders, 0);
  assert.throws(() => composePortalFeatures([complete, { home: complete.home }]), /duplicate_portal_feature/);
  const missing = { ...complete }; delete missing.home;
  assert.throws(() => composePortalFeatures([missing]), /missing_portal_feature/);
  assert.throws(() => composePortalFeatures([complete, { invented: complete.home } as PortalFeatureEntries]), /unknown_portal_feature/);
  assert.throws(() => composePortalFeatures([{ ...complete, home: undefined }]), /invalid_portal_feature/);
  assert.equal(renders, 0);
});

test('selecting one registered page executes only that page and preserves overlay placement', () => {
  const visited: string[] = [];
  const entries = completeEntries();
  for (const id of Object.keys(entries) as TabId[]) entries[id] = {
    moduleId: 'synthetic-owner', placement: id === 'messages' ? 'overlay' : 'page',
    render: () => { visited.push(id); return null; },
  };
  const composed = composePortalFeatures([entries]);
  composed.skills.render(fixture());
  assert.deepEqual(visited, ['skills']);
  assert.equal(composed.messages.placement, 'overlay');
  assert.equal(Object.isFrozen(composed), true);
});

test('buyer order entry retains the same lazy component, exact callbacks and account-generation key', () => {
  const context = fixture();
  const before = element(commerceFeatures.reservations.render(context));
  assert.equal(before.type, HostedOrderPage);
  assert.equal(before.key, `${context.session.user.user_id}:${context.client.sessionGeneration}`);
  assert.equal(before.props.client, context.client);
  assert.equal(before.props.registerLeave, context.registerPageLeave);
  assert.equal(before.props.replaceLocation, context.replaceBuyerLocation);
  assert.equal(before.props.checkoutOrders, undefined);
  const enabled = fixture({ site: { registration_enabled: true, demo_accounts_enabled: false, public_mode: false, member_blocking_enabled: false, commerce_checkout_enabled: true } });
  const order = element(commerceFeatures.reservations.render(enabled));
  assert.deepEqual(order.props.checkoutOrders, {
    userId: enabled.session.user.user_id, csrfToken: enabled.session.csrf_token,
    onSessionExpired: enabled.onSessionExpired,
  });
  const next = element(commerceFeatures.reservations.render({ ...enabled, session: { ...enabled.session, user: { ...enabled.session.user, user_id: 'synthetic-member-b' } } }));
  assert.notEqual(next.key, order.key);
});

test('store entry does not turn missing capability data into enabled features', () => {
  const context = fixture();
  const store = element(commerceFeatures.stores.render(context));
  for (const prop of ['categoriesEnabled','variantsEnabled','galleryEnabled','policiesEnabled','appearanceEnabled',
    'supplyOfferPhotosEnabled','distributionPhotosEnabled','materialMediaEnabled','materialUploadsEnabled',
    'checkoutEnabled','commerceConsoleEnabled','consoleEnabled','photosEnabled','photoUploadsEnabled','enabled']) {
    assert.equal(store.props[prop], false, prop);
  }
  assert.equal(store.props.providerEnvironment, 'sandbox');
  assert.equal(store.props.registerLeave, context.registerPageLeave);
  assert.equal(element(commerceFeatures.business.render(context)).props.enabled, true);
  assert.equal(element(commerceFeatures.business.render(fixture({site: {guild_launchpad_enabled: false} as any}))).props.enabled, true);
});

test('store entry forwards independent flags and the existing production environment distinction', () => {
  const context = fixture({ site: {
    registration_enabled: true, demo_accounts_enabled: false, public_mode: true, member_blocking_enabled: false,
    guild_launchpad_enabled: true, commerce_console_enabled: true, supplier_console_enabled: false,
    store_categories_enabled: true, store_variants_enabled: false, commerce_checkout_enabled: false,
  } });
  const store = element(commerceFeatures.stores.render(context));
  assert.equal(store.props.enabled, true);
  assert.equal(store.props.commerceConsoleEnabled, true);
  assert.equal(store.props.consoleEnabled, false);
  assert.equal(store.props.categoriesEnabled, true);
  assert.equal(store.props.variantsEnabled, false);
  assert.equal(store.props.checkoutEnabled, false);
  assert.equal(store.props.providerEnvironment, 'live');
});

test('friend/member entries forward shell actions without making a notification from another page a member focus', () => {
  const ids: string[] = []; let incoming = 0;
  const context = fixture({ friendScope: 'incoming', openMemberMessage: id => ids.push(id),
    showIncomingFriends: () => { incoming++; }, notificationTarget: { tab: 'social', resource_id: 'synthetic-post', sequence: 7 } });
  const friends = element(identityFeatures.friends.render(context));
  assert.equal(friends.props.initialScope, 'incoming');
  friends.props.onMessage('synthetic-peer');
  const members = element(identityFeatures.members.render(context));
  assert.equal(members.props.focusRequest, undefined);
  members.props.onIncomingFriends();
  members.props.onMessage('synthetic-peer-2');
  assert.deepEqual(ids, ['synthetic-peer', 'synthetic-peer-2']);
  assert.equal(incoming, 1);
  const focused = element(identityFeatures.members.render({ ...context, notificationTarget: { tab: 'members', resource_id: 'synthetic-peer', sequence: 8 } }));
  assert.deepEqual(focused.props.focusRequest, { id: 'synthetic-peer', sequence: 8 });
});

test('virtual commerce rehearsal has an independent renderer and account-generation key without commerce credentials', () => {
  const context = fixture();
  const first = element(commerceFeatures['virtual-commerce'].render(context));
  assert.equal(commerceFeatures['virtual-commerce'].moduleId, 'virtual-commerce');
  assert.equal(first.key, `${context.session.user.user_id}:${context.client.sessionGeneration}`);
  assert.deepEqual(first.props, {});
  const other = element(commerceFeatures['virtual-commerce'].render({...context, session:{...context.session,user:{...context.session.user,user_id:'synthetic-member-b'}}}));
  assert.notEqual(other.key,first.key);
});

import {readFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildSync} from 'esbuild';

function staticModuleInputs(relative:string,append='') {
  const entry=fileURLToPath(new URL(`../../apps/portal-web/src/${relative}`,import.meta.url));
  const {inputs}=buildSync({
    stdin:{contents:readFileSync(entry,'utf8')+append,loader:'tsx',sourcefile:entry,resolveDir:dirname(entry)},
    bundle:true,write:false,metafile:true,packages:'external',platform:'browser',
    format:'esm',loader:{'.css':'empty'},logLevel:'silent',
  }).metafile!;
  const visited=new Set<string>();
  const visit=(path:string)=>{
    if(visited.has(path))return;
    visited.add(path);
    for(const dependency of inputs[path]?.imports??[])if(!dependency.external&&dependency.kind!=='dynamic-import')visit(dependency.path);
  };
  const root=Object.keys(inputs).find(path=>path.endsWith('/'+relative))??'<stdin>';
  visit(root);
  assert.ok(visited.size>1,`the actual ${relative} graph must be traversed`);
  return [...visited];
}
const accountOnlyModules=['AccountSettingsPanel','AccountDeactivation','AccountSecurity','AvatarEditor','ClientConnections','MemberShare','TotpSettings'];
const hasModule=(paths:string[],name:string)=>paths.some(path=>path.endsWith(`/modules/${name}.tsx`));

test('only the open-source panel imports the submission form with its first render',()=>{
  assert.equal(hasModule(staticModuleInputs('modules/MarketingPanel.tsx'),'SkillSubmission'),false,'Marketing eagerly imports SkillSubmission');
  assert.equal(hasModule(staticModuleInputs('modules/OpenSourcePanels.tsx'),'SkillSubmission'),true,'Open Source must load the form without a second import');
});

test('home and member-card consumers do not statically download account editors',()=>{
  for(const entry of ['App.tsx','modules/MemberHome.tsx','modules/Membership.tsx','modules/PublicMemberPage.tsx','modules/GuildMembers.tsx']){
    const paths=staticModuleInputs(entry);
    for(const name of accountOnlyModules)assert.equal(hasModule(paths,name),false,`${entry} eagerly includes ${name}`);
    if(entry==='modules/MemberHome.tsx')assert.equal(hasModule(paths,'MemberCardDownload'),false,'home does not need the public-card download feature');
  }
});

test('home summary does not statically include the member directory or the recommendation editor',()=>{
  const paths=staticModuleInputs('modules/MemberHome.tsx');
  for(const name of ['Membership','MemberRecommendations'])assert.equal(hasModule(paths,name),false,`home eagerly includes ${name}`);
  const negative=staticModuleInputs('modules/MemberHome.tsx',"\nimport './MemberRecommendations';");
  for(const name of ['Membership','MemberRecommendations'])assert.equal(hasModule(negative,name),true,`negative control must detect ${name}`);
});

test('account editors retain their lazy boundary and tool connections move to lazy automation',()=>{
  const identity=readFileSync(new URL('../../apps/portal-web/src/features/identity.tsx',import.meta.url),'utf8');
  assert.match(identity,/const AccountPanel = lazy\(\(\) => import\('\.\.\/modules\/AccountSettingsPanel'\)\.then\(m => \(\{default: m\.AccountPanel\}\)\)\)/);
  const account=staticModuleInputs('modules/AccountSettingsPanel.tsx');
  // The entry itself is <stdin>; its actual subcomponent graph remains complete.
  for(const name of accountOnlyModules.filter(name=>name!=='AccountSettingsPanel'&&name!=='ClientConnections'))assert.equal(hasModule(account,name),true,name);
  assert.equal(hasModule(account,'ClientConnections'),false);
  assert.match(readFileSync(new URL('../../apps/portal-web/src/features/PlaceView.tsx',import.meta.url),'utf8'),/ClientConnections=lazy/);
  const eager=staticModuleInputs('modules/MemberHome.tsx',"\nimport './AccountSettingsPanel';");
  for(const name of accountOnlyModules.filter(name=>name!=='ClientConnections'))assert.equal(hasModule(eager,name),true,`negative control must detect ${name}`);
});

test('account composition preserves the state owner, leave guard and explicit query flags',()=>{
  const context=fixture({locationHash:'#account?view=connections'});
  const first=element(identityFeatures.account.render(context));
  assert.equal(first.props.client,context.client);
  assert.equal(first.props.session,context.session);
  assert.equal(first.props.registerLeave,context.registerPageLeave);
  assert.equal(first.props.onNavigate,context.selectTab);
  assert.equal(first.props.requestedView,'connections');
  const second=element(identityFeatures.account.render({...context,locationHash:'#account?view=recognition'}));
  assert.equal(second.type,first.type,'query changes retain the same lazy component identity');
  assert.equal(second.props.requestedView,'recognition');
  for(const hash of ['#me/settings?view=page','#me?view=settings','#account?view=page','#me/settings?view=page&from=share']){
    const pageView=element(identityFeatures.account.render({...context,locationHash:hash}));
    assert.equal(pageView.props.requestedView,'page',hash);
  }
  assert.equal(element(identityFeatures.account.render({...context,locationHash:'#me/settings'})).props.requestedView,null);
  const visited:string[]=[];
  const visitor=element(identityFeatures.profile.render({...context,locationHash:'#me?member=30000000-0000-4000-8000-000000000001',selectTab:(tab,hash)=>visited.push(`${tab}:${hash??''}`)}));
  assert.equal(visitor.props.id,'30000000-0000-4000-8000-000000000001');
  visitor.props.onEdit();
  assert.deepEqual(visited,['account:#me/settings?view=page']);
});

import {destinations, filterDestinations, placeViews, type Translate} from '../../apps/portal-web/src/features/destinations.js';
import {canonicalHash, portalHash, resolvePortalRoute} from '../../apps/portal-web/src/portal-route.js';
import {SHARE_TARGETS} from '../../apps/portal-web/src/share/share-targets.js';
import {interfaceMessages} from '../../apps/portal-web/src/interface-messages.js';
import {GUILD_TOOLS, toolHash} from '../../apps/portal-web/src/guild-tools/catalog.js';

const fullAccess = fixture({
  canManageGuild:true,
  site: {
    community_search_enabled:true, community_relations_enabled:true, personal_content_enabled:true,
    community_certification_enabled:true, private_ai_enabled:true, guild_launchpad_enabled:true,
    notification_preferences_enabled:true,
  } as PortalFeatureContext['site'],
});

for (const [index, language] of ['zh-Hant','en','ja','ko','es'].entries()) {
  test(`${language} shortcuts cover every member page, tool, picker and creation target`, () => {
    const translate: Translate = key => interfaceMessages[key][index];
    const items = destinations(fullAccess, translate);
    assert.deepEqual(items.filter(item=>item.group==='connect').slice(0,3).map(item=>item.id),['home','credit','friends']);
    assert.deepEqual(placeViews(resolvePortalRoute('#me'),fullAccess).choices.slice(0,2).map(item=>item.title),['個人頁','我的貢獻']);
    assert.equal(filterDestinations(items,'推廣排行榜')[0]?.id,'promotion');
    assert.equal(translate('nav.credit'),['我的貢獻','My contributions','自分の貢献','내 기여','Mis contribuciones'][index]);
    assert.equal(new Set(items.map(item => item.id)).size,items.length);
    assert.equal(new Set(items.map(item => item.label)).size,items.length);
    const routes = new Set(items.map(item => {
      assert.equal(filterDestinations(items, item.label)[0]?.id, item.id, item.label);
      if ('share' in item) {
        const target = SHARE_TARGETS[item.share];
        const hash = target.hash ? canonicalHash(target.hash) : portalHash(target.tab);
        if (item.share === 'product-supply') assert.equal(hash, '#guilds/guild_product_quality_supply/tools/catalog');
        if (item.share === 'product-store') assert.equal(hash, '#guilds/guild_commerce_sales/tools/store');
        return hash;
      }
      assert.equal(resolvePortalRoute(item.hash).hash,item.hash);
      return item.hash;
    }));
    for (const tab of Object.keys(TAB_TITLES) as TabId[]) {
      assert.ok(routes.has(portalHash(tab)),tab);
      assert.ok(filterDestinations(items,translate(`nav.${tab}`)).length,tab);
    }
    for (const tool of GUILD_TOOLS) assert.ok(routes.has(toolHash(tool)), tool.tool_id);
    for (const hash of ['#me','#automation','#explore']) {
      for (const choice of placeViews(resolvePortalRoute(hash),fullAccess).choices) assert.ok(routes.has(choice.hash),choice.title);
    }
    for (const target in SHARE_TARGETS) assert.ok(items.some(item => 'share' in item && item.share === target),target);
  });
}

test('member shortcuts use current capabilities, normalize full-width input and rank exact names first', () => {
  const t: Translate = key => interfaceMessages[key][0];
  const limited = destinations(fixture(),t);
  for (const id of ['guild-workspace','recognition','notifications','saved','private-ai','devices','models','community-search','commerceSupply','stores','product-store','product-supply']) {
    assert.ok(!limited.some(item => item.id === id), id);
  }
  assert.deepEqual(filterDestinations(limited,'我的內容'),[]);
  assert.equal(filterDestinations(limited,'ＧｉｔＨｕｂ  連結')[0]?.id,'linkAccounts');
  assert.equal(filterDestinations(limited,'社群任務')[0]?.id,'tasks');
  assert.deepEqual(filterDestinations(limited,'任務').map(item => item.id),['tasks','workbench','newbie-village']);
  assert.equal(filterDestinations(destinations(fullAccess,t),'我的內容')[0]?.id,'profile');
});

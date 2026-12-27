// Characterization pin for the public HTTP surface of the Node host. tests/fixtures/api-route-table.txt lists
// every route and middleware mount as "<gate> <METHOD> <path>": gate "default" is mounted with every feature
// flag off, gate "flag" only when its flag is on. A refactor must not drop, rename or re-gate a line. A change
// that adds a route adds its line: the failure message shows the exact difference.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { createApp } from '../../apps/platform-api/src/app.js';

type Options = NonNullable<Parameters<typeof createApp>[3]>;
const FLAGS = [
  'agentObjectCommunityEnabled', 'arEnabled', 'commerceDropShipEnabled', 'commerceOrderNotificationsEnabled', 'commerceSelfShipEnabled',
  'communityCertificationEnabled', 'communityDiscoveryEnabled', 'communityRelationsEnabled', 'communitySearchEnabled',
  'distributionPhotosEnabled', 'emailCodeLoginEnabled', 'eventOutcomesEnabled', 'eventParticipationEnabled', 'firstParticipationEnabled',
  'guildLaunchpadEnabled', 'hostedReservationsEnabled', 'lineEnabled', 'memberBlockingEnabled', 'memberReportingEnabled',
  'notificationPreferencesEnabled', 'participationMetricsEnabled', 'personalContentEnabled', 'shortVideosEnabled',
  'skillBookStarGateEnabled', 'socialAchievementsEnabled', 'squadOutcomesEnabled', 'storeAppearanceEnabled',
  'storeCategoriesEnabled', 'storeGalleryEnabled', 'storePhotoUploadsEnabled', 'storePoliciesEnabled',
  'storeVariantsEnabled', 'supplierConsoleEnabled', 'supplyMaterialUploadsEnabled', 'supplyOfferPhotosEnabled',
] as const satisfies readonly (keyof Options)[];
const everyFlag: Options = {
  emailCodeSender:async()=>{},totpEncryptionKey:Buffer.alloc(32).toString('base64'),
  line:{channelId:'route-table-channel',liffId:'route-table-liff',channelSecret:'route-table-secret'},
  ...Object.fromEntries(FLAGS.map(flag => [flag, true])),
  commerceSettings: { checkoutEnabled: true, quarantine: false, providerProfiles: [] },
};

const pinned = readFileSync(new URL('../fixtures/api-route-table.txt', import.meta.url), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#'));
const pinnedRoutes = (gates: string[]) => pinned.filter(line => gates.includes(line.slice(0, line.indexOf(' '))))
  .map(line => line.slice(line.indexOf(' ') + 1));

// Mounting must not touch the database; each app gets its own pool object because some policies are kept per pool.
function mounted(options: Options) {
  const refuse = async () => { throw new Error('Building the route table must not reach the database'); };
  const app = createApp({ query: refuse, connect: refuse } as unknown as Pool, 'http://127.0.0.1:4310', 'local', options);
  return [...new Set(app.routes.map(route => `${route.method} ${route.path}`))].sort();
}

test('the pin covers every boolean feature flag the Node host accepts', () => {
  const source = readFileSync(new URL('../../apps/platform-api/src/app.ts', import.meta.url), 'utf8');
  const accepted = [...new Set([...source.matchAll(/([A-Za-z]+Enabled)\?:boolean/g)].map(match => match[1]))].sort();
  assert.deepEqual(accepted, [...FLAGS]);
});

test('with every feature flag off the host mounts exactly the default routes', () => {
  assert.deepEqual(mounted({}), pinnedRoutes(['default']));
});

test('with every feature flag on the host mounts exactly the default and flag-gated routes', () => {
  assert.deepEqual(mounted(everyFlag), pinnedRoutes(['default', 'flag']));
});

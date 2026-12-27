import {CommerceCredentialKeyring} from '../../../modules/agent-commerce/payments/credentials.js';
import {readNodeCommerceSettings,readCommerceOrderNotificationsEnabled,readCommerceSelfShipEnabled,readCommerceDropShipEnabled} from '../../../modules/agent-commerce/operations/runtime-settings.js';
import {runAfterResponseWork} from '../../../modules/agent-commerce/operations/due-work.js';
import { createLocalGuideCatalog } from '../../../packages/public-guide-assets/node.js';
import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createPool } from '../../../packages/db/index.js';
import { nodeRuntime } from './app.js';
import { createPlatformApp } from './platform-app.js';
import { localMail, reportEffectiveFeatures } from './local-services.js';
import { assertOriginAllowed, resolveFreedomEnv } from './env.js';
import { assertPublicDatabase } from './readiness.js';
import { serveBuildAssets } from './static-assets-node.js';
import { createShutdown } from './shutdown.js';

const freedomEnv = resolveFreedomEnv();
const mail = await localMail(freedomEnv, process.env.FREEDOM_LOCAL_MAIL_DIR);
if (process.env.NODE_ENV === 'production' && freedomEnv !== 'public') {
  throw new Error('Production NODE_ENV requires explicit FREEDOM_ENV=public.');
}
const port = Number(process.env.PORT ?? 4310);
const origin = process.env.APP_ORIGIN ?? `http://127.0.0.1:${port}`;
assertOriginAllowed(freedomEnv, origin);

if(process.env.FREEDOM_FIRST_PARTICIPATION_ENABLED!==undefined&&!['true','false'].includes(process.env.FREEDOM_FIRST_PARTICIPATION_ENABLED))throw new Error('invalid_first_participation_flag');
if(process.env.FREEDOM_FIRST_PARTICIPATION_ENABLED==='true'&&process.env.FREEDOM_PERSONAL_CONTENT_ENABLED!=='true')throw new Error('first_participation_requires_personal_content');
if(process.env.FREEDOM_COMMUNITY_CERTIFICATION_ENABLED!==undefined&&!['true','false'].includes(process.env.FREEDOM_COMMUNITY_CERTIFICATION_ENABLED))throw new Error('invalid_community_certification_flag');
if(process.env.FREEDOM_PARTICIPATION_METRICS_ENABLED!==undefined&&!['true','false'].includes(process.env.FREEDOM_PARTICIPATION_METRICS_ENABLED))throw new Error('invalid_participation_metrics_flag');
if(process.env.FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED!==undefined&&!['true','false'].includes(process.env.FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED))throw new Error('invalid_agent_object_community_flag');
const commerceSettings=readNodeCommerceSettings(process.env);
const commerceOrderNotificationsEnabled=readCommerceOrderNotificationsEnabled(process.env);
const commerceCredentialKeyring=CommerceCredentialKeyring.parse(process.env.COMMERCE_CREDENTIAL_KEYS);
const pool = createPool();
const shutdown = createShutdown({ endPool: () => pool.end(), exit: code => process.exit(code) });
await pool.query('SELECT 1');
if(freedomEnv==='public')await assertPublicDatabase(pool,{registrationCommunityId:process.env.FREEDOM_REGISTRATION_COMMUNITY_ID,databaseName:process.env.FREEDOM_DATABASE_NAME});
if(process.env.FREEDOM_GUIDE_FIXTURE_ENABLED!==undefined&&!['true','false'].includes(process.env.FREEDOM_GUIDE_FIXTURE_ENABLED))throw new Error('invalid_guide_fixture_flag');
if(process.env.FREEDOM_GUIDE_FIXTURE_ENABLED==='true'&&freedomEnv!=='local')throw new Error('guide_fixture_requires_local');
const publicGuideAssets=process.env.FREEDOM_GUIDE_FIXTURE_ENABLED==='true'?await createLocalGuideCatalog(freedomEnv):undefined;
// Work a response leaves running is tracked, so a stop waits for it before the pool ends.
const afterResponse = (work: () => Promise<void>) => { void runAfterResponseWork(() => shutdown.track(work())).catch(() => console.error('commerce_after_response_failed')); };
const runtime = nodeRuntime(freedomEnv, origin,{...mail,agentObjectCommunityEnabled:process.env.FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED==='true',lineEnabled:process.env.FREEDOM_LINE_ENABLED==='true',afterResponse,commerceSelfShipEnabled:readCommerceSelfShipEnabled(process.env),commerceDropShipEnabled:readCommerceDropShipEnabled(process.env),commerceOrderNotificationsEnabled,commerceSettings,commerceCredentialKeyring,publicGuideAssets,guildLaunchpadEnabled:process.env.FREEDOM_GUILD_LAUNCHPAD_ENABLED==='true',hostedReservationsEnabled:process.env.FREEDOM_HOSTED_RESERVATIONS_ENABLED==='true',supplierConsoleEnabled:process.env.FREEDOM_SUPPLIER_CONSOLE_ENABLED==='true',distributionPhotosEnabled:process.env.FREEDOM_DISTRIBUTION_PHOTOS_ENABLED==='true',supplyOfferPhotosEnabled:process.env.FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED==='true',storeAppearanceEnabled:process.env.FREEDOM_STORE_APPEARANCE_ENABLED==='true',storePoliciesEnabled:process.env.FREEDOM_STORE_POLICIES_ENABLED==='true',storeVariantsEnabled:process.env.FREEDOM_STORE_VARIANTS_ENABLED==='true',storeCategoriesEnabled:process.env.FREEDOM_STORE_CATEGORIES_ENABLED==='true',storeGalleryEnabled:process.env.FREEDOM_STORE_GALLERY_ENABLED==='true',communityDiscoveryEnabled:process.env.FREEDOM_COMMUNITY_DISCOVERY_ENABLED==='true',memberBlockingEnabled:process.env.FREEDOM_MEMBER_BLOCKING_ENABLED==='true',memberReportingEnabled:process.env.FREEDOM_MEMBER_REPORTING_ENABLED==='true',shortVideosEnabled:process.env.FREEDOM_SHORT_VIDEOS_ENABLED==='true',communitySearchEnabled:process.env.FREEDOM_COMMUNITY_SEARCH_ENABLED==='true',communityRelationsEnabled:process.env.FREEDOM_COMMUNITY_RELATIONS_ENABLED==='true',personalContentEnabled:process.env.FREEDOM_PERSONAL_CONTENT_ENABLED==='true',eventParticipationEnabled:process.env.FREEDOM_EVENT_PARTICIPATION_ENABLED==='true',notificationPreferencesEnabled:process.env.FREEDOM_NOTIFICATION_PREFERENCES_ENABLED==='true',squadOutcomesEnabled:process.env.FREEDOM_SQUAD_OUTCOMES_ENABLED==='true',eventOutcomesEnabled:process.env.FREEDOM_EVENT_OUTCOMES_ENABLED==='true',emailCodeLoginEnabled:process.env.FREEDOM_EMAIL_CODE_LOGIN_ENABLED==='true',firstParticipationEnabled:process.env.FREEDOM_FIRST_PARTICIPATION_ENABLED==='true',participationMetricsEnabled:process.env.FREEDOM_PARTICIPATION_METRICS_ENABLED==='true',communityCertificationEnabled:process.env.FREEDOM_COMMUNITY_CERTIFICATION_ENABLED==='true',socialAchievementsEnabled:process.env.FREEDOM_SOCIAL_ACHIEVEMENTS_ENABLED==='true',skillBookStarGateEnabled:process.env.FREEDOM_SKILL_BOOK_STAR_GATE_ENABLED==='true'});
const app = createPlatformApp(pool, origin, freedomEnv, runtime);
reportEffectiveFeatures(runtime, process.env);
app.use('/*', serveBuildAssets('./apps/portal-web/dist'));
app.get('*', serveStatic({ path: './apps/portal-web/dist/index.html' }));

const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port }) as Server;
console.log(`Freedom ${freedomEnv} workspace: ${origin} (no payment execution)`);

process.on('SIGINT', () => void shutdown.stop(server));
process.on('SIGTERM', () => void shutdown.stop(server));

import {getAfterResponseSignal} from '../../../modules/agent-commerce/operations/due-work.js';
import {canSendAfterResponse} from './mail-send-limit.js';
import { createPublicIndexRoutes } from './routes/public-index.js';
import { publicObjectWall } from '../../../modules/shares/public-wall.js';
import {openMemberCardCase,deliverMemberCardCases} from '../../../modules/identity-membership/member-card-cases.js';
import {lineAvailable} from '../../../modules/line-channel/identity.js';
import {LINE_SDK_SCRIPT_ORIGIN,LINE_SDK_CONNECT_ORIGINS,isLineApiPath,isLineWebhookPath} from '../../../modules/line-channel/constants.js';
import {registerLinePublicRoutes,registerLineMemberRoutes} from './routes/line.js';
import {agentMcp,operationEnabled} from './agent-mcp.js';
import {createPolicyPageRoutes} from './routes/policy-pages.js';
import {createEventPageRoutes,eventPageViewer} from './routes/event-pages.js';
import {createGuildToolRoutes,createPublicGuildToolRoutes,isGuildToolStatusPath} from './routes/guild-tools.js';
import {frameOrigins} from '../../../modules/guild-tools/service.js';
import {safeFrameOrigins} from '../../../modules/guild-tools/validation.js';
import {createAgentFeedRoutes} from './routes/agent-feed.js';
import { createAgentTokenRoutes } from './routes/agent-tokens.js';
import { agentBoundary } from './agent-boundary.js';
import {createGameUploadRoutes,isGameSourceUpload,checkGameSourceHeaders} from './routes/game-uploads.js';
import {createTesterMapRoutes,createPublicTesterMapRoutes} from './routes/tester-map.js';
import { performance } from "node:perf_hooks";
import {gamePreviewMiddleware} from '../../portal-web/src/games/preview.js';
import {createEventPrizePhotoRoutes,createPublicEventPrizePhotoRoutes,isEventPrizePhotoUpload,isEventPrizePhotoRemove,checkEventPrizePhotoHeaders} from './routes/event-prize-photos.js';
import {createEventMissionRoutes} from './routes/event-missions.js';
import {createCommunityCertificationRoutes} from './routes/community-certification.js';
import {createSocialAchievementRoutes} from './routes/social-achievements.js';
import {createProfileCoverRoutes,createPublicProfileCoverRoutes,isProfileCoverUpload,checkProfileCoverHeaders} from './routes/profile-covers.js';
import {createJournalAgentRoutes,createJournalMemberRoutes,createJournalPublicRoutes,isAgentJournalPath,isMemberJournalSubmitPath,JOURNAL_MAX_BYTES} from './routes/community-journal.js';
import { storeCategoriesInstalled, storeCategoriesOptions } from './routes/hosted-store-categories.js';
import { commerceOrderNotificationsInstalled } from './routes/hosted-checkout.js';
import { storeVariantsInstalled, storeVariantsOptions, isProductGroupReplace } from './routes/hosted-store-variants.js';
import { storeGalleryInstalled, storeGalleryOptions, isStoreGalleryUpload, createPublicStoreGalleryRoutes } from './routes/hosted-store-gallery.js';
import { storePoliciesInstalled, storePoliciesOptions, isSellerPoliciesSave, createPublicStorePoliciesRoutes } from './routes/hosted-store-policies.js';
import { createPublicStoreAppearanceMediaRoutes, isStoreAppearanceUpload, checkStoreAppearanceHeaders, storeAppearanceInstalled, storeAppearanceOptions } from './routes/hosted-store-appearance.js';
import { supplyOfferPhotosInstalled } from './routes/hosted-supply-offer-photos.js';
import { distributionPhotosInstalled } from './routes/hosted-distribution-photos.js';
import { isSupplyMaterialUpload, checkSupplyMaterialHeaders, supplyMaterialMediaInstalled, supplyMaterialUploadsInstalled } from './routes/hosted-supply-material-media.js';
import { assertQueryTransportInstallation } from '../../../modules/agent-commerce/payments/query-transport.js';
import { isCommerceProviderEntry, isCommerceProviderEntryPath } from '../../../modules/agent-commerce/operations/provider-entry-paths.js';
import { assertPaymentGatewayInstallation } from '../../../modules/agent-commerce/payments/gateway.js';
import { isPaymentHandoffPath } from '../../../modules/agent-commerce/payments/handoff.js';
import { createHostedPaymentRoutes } from './routes/hosted-payments.js';
import { providerEnvironment } from '../../../modules/agent-commerce/operations/admissions.js';
import { createHostedCheckoutRoutes, hostedCheckoutOptions, createMemberCheckoutOrderRoutes } from './routes/hosted-checkout.js';
import { isArUpload, checkArUploadHeaders, createPublicArRoutes, createMemberArRoutes } from './routes/community-ar.js';
import { readWithMemberSession } from '../../../packages/db/member-session.js';
import { createPublicHostedStoreMediaRoutes, isStorePhotoUpload, checkStorePhotoHeaders, storePhotosInstalled, storePhotoUploadsInstalled } from './routes/hosted-store-media.js';
import { createHostedOrderRoutes } from './routes/hosted-orders.js';
import { privateCache as hostedOrderPrivateCache } from './routes/tenant-http.js';
import { createPublicHostedStoreRoutes } from './routes/hosted-store.js';
import { installedPrivateAiResponse } from './private-ai-path.js';
import { shopServiceHost } from '../../../packages/resource-scopes/shop-service.js';
import { guideAssetResponse, isGuideAssetPath, registerGuideReleaseRoute } from './routes/guide-packs.js';
import { createAgentCommerceRoutes, createShopMachineRoutes, createPublicShopRoutes } from './routes/agent-commerce.js';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';
import { z } from 'zod';
import type { Pool } from 'pg';
import { authenticate, type Actor } from '../../../modules/identity-membership/service.js';
import { memberBoundary } from './member-boundary.js';
import { readSessionCookie } from './session-cookie.js';
import { createPrivateWorkRoutes } from './routes/private-work.js';
import { Problem, requireCondition } from '../../../packages/shared/problem.js';
import { AssetStorageError } from '../../../packages/asset-storage/index.js';
import { DependencySelectionRequired, InstanceSelectionRequired, QuotaExceeded } from '../../../modules/module-registry/problems.js';
import { allowedBrowserOrigins, type FreedomEnv } from './env.js';
import { registrationEnabled,type PlatformRuntime } from './runtime.js';
import { configureBookStarGate } from '../../../modules/positioning/onboarding.js';
import { PUBLIC_REVALIDATION_SCRIPT } from '../../../packages/shared/public-revalidation.js';
import { createPositioningRoutes } from './routes/positioning.js';
import { listGuildCategories } from '../../../modules/positioning/guild-categories.js';
import { createCommerceRoutes } from './routes/commerce.js';
import {createMemberProfileRoutes} from './routes/member-profiles.js';
import {registerPublicMemberProfiles} from './features/public-member-profiles.js';
import { createMemberRoutes } from './routes/members.js';
import { createMemberReportingRoutes } from './routes/member-reporting.js';
import { checkAvatarUploadHeaders, createAvatarRoutes, isAvatarUpload } from './routes/avatars.js';
import { authRateLimit } from '../../../modules/identity-membership/members.js';
import { requestEmailVerification } from '../../../modules/identity-membership/email-verification.js';
import { communityCatalog } from '../../../modules/community/catalog.js';
import { publicDiscovery, discoveryReadAllowed } from '../../../modules/community/public-discovery.js';
import { createShareRoutes,createPublicShareRoutes,acceptsHtml,registerShareAttachments } from './routes/shares.js';
import { publicNotFoundHtml } from '../../../modules/shares/public-page.js';
import { readBookOriginalCache, readBookOriginalCaches, summarizeBookOriginalCache } from '../../../modules/shares/repository-cache.js';
import { createOpenSourceRoutes } from './routes/opensource.js';
import { createAdminRoutes } from './routes/admin.js';
import { createCoCreationRoutes } from './routes/co-creation.js';
import { createBenefitRoutes } from './routes/benefits.js';
import { createContributionRoleRoutes } from './routes/contribution-roles.js';
import { createDevelopmentRoutes } from './routes/development.js';
import { createSkillInstallRoutes } from './routes/skill-install.js';
import { createPublicClientConnectionRoutes, createClientConnectionRoutes, createClientApiRoutes } from './routes/client-connections.js';
import protocolMetadata from '../../../contracts/preview/v1/metadata.json' with { type: 'json' };
import packageMetadata from '../../../package.json' with { type: 'json' };
import { createGitHubMetricsRoutes, createGitHubSocialRoutes, socialLoader, type GitHubSocialOptions } from './routes/github-social.js';
import { GitHubSocial } from '../../../modules/github-social/service.js';
import { createDevelopmentAccessRoutes, createDevelopmentAgentRoutes, isAgentDevelopmentPath } from './routes/development-access.js';
import { createSkillDiscoveryRoutes } from './routes/skill-discovery.js';
import { createMemberAuthorClaimRoutes, createPublicAuthorClaimRoutes } from './routes/repo-author-claims.js';
import { publicAuthorClaimForBook } from '../../../modules/community/repo-author-claims.js';
import { skillDiscovery } from '../../../modules/community/discovery.js';
import { readSkillEditorial } from '../../../modules/guild-workspace/service.js';
import { createGuildWorkspaceRoutes } from './routes/guild-workspace.js';
import { createGuildLaunchpadRoutes, createPublicGuildLaunchpadRoutes } from './routes/guild-launchpad.js';
import { createPublicModuleRegistryRoutes } from './routes/module-registry.js';
import { checkTenantResultContentHeaders, isTenantResultContentUpload } from './routes/tenant-work.js';
import { onboardingDiagnostics } from './onboarding-diagnostics.js';
import { AGENT_UPLOAD_MAX_BYTES, createSkillSubmissionRoutes, createAgentSkillSubmissionRoutes, isAgentSkillUploadPath, isMemberSkillUploadPath } from './routes/skill-submissions.js';
import { createMaintainerWebhookRoutes, createRepoMaintainerMemberRoutes, isMaintainerWebhookPath } from './routes/repo-maintainer.js';
import { createPublishedSkillRoutes } from './routes/published-skills.js';
import { createPublicSkillAuthorCardRoutes } from './routes/skill-author-cards.js';
import { checkMessageImageHeaders, createMemberCommunicationRoutes, isMessageImageUpload, messageImagesInstalled } from './routes/member-communications.js';
import { PageGitHubReader, PageGitHubEventReader } from '../../../modules/development/page-github.js';
import { EVENT_DETAILS_REQUEST_BYTES,isEventDetailsWrite,createCommunityEventRoutes, checkEventBannerUploadHeaders, checkEventVideoUploadHeaders, isEventBannerUpload, isEventVideoUpload } from './routes/community-events.js';
import { checkHighlightPhotoUploadHeaders, checkHighlightPosterUploadHeaders, createEventHighlightMemberRoutes, createEventHighlightPublicRoutes, isHighlightPhotoUpload, isHighlightPosterUpload } from './routes/event-highlights.js';
import { createSquadOutcomeRoutes, createPublicSquadOutcomeRoutes } from './routes/squad-outcomes.js';
import { createEventOutcomeRoutes, createPublicEventOutcomeRoutes } from './routes/event-outcomes.js';
import { publicSquadOutcomeHtml } from '../../../modules/identity-membership/squad-outcomes-page.js';
import { eventOutcomeBacklinksHtml } from '../../../modules/community/event-outcomes-page.js';
import { CollaborationGitHub } from '../../../modules/co-creation/github.js';
import { checkSocialThumbnailHeaders, isSocialThumbnailUpload, registerMemberPromotion, registerPublicPromotion } from './routes/promotion.js';
import { registerPublicSocialPosts, registerMemberPublicSocialPosts } from './routes/public-social-posts.js';
import { registerPublicSocialPostPage } from './routes/public-social-post-page.js';
import { registerMemberWorkSharing, registerPublicWorkPage, registerPublicWorks } from './routes/works-public.js';
import { SOCIAL_NOTE_REQUEST_BYTES } from '../../../modules/community/social-posts.js';
import { checkServiceCoverHeaders, isServiceCoverUpload, registerMemberServices, registerPublicMemberServices } from './routes/member-services.js';
import { recordSearchOperation } from '../../../modules/community/participation-metrics.js';
import { searchCommunityContent } from '../../../modules/community/content-search.js';

import { registerMemberSearchRoutes } from './features/community-search.js';
import { registerPersonalContentRoutes } from './features/personal-content.js';
import { registerNotificationPreferenceRoutes } from './features/notification-preferences.js';
import { registerMemberAccountRoutes } from './features/member-account.js';
import { registerWorkListRoutes, registerWorkRoutes } from './features/work.js';
import { registerAuthenticationRoutes } from './features/authentication.js';
import { registerPublicEventParticipationRoutes } from './features/public-events.js';
import { registerPublicMemberCardRoutes } from './features/public-member-cards.js';
import { registerPublicEventMediaRoutes } from './features/public-event-media.js';
import { registerMemberCommerceRoutes } from './features/commerce.js';

const SLOW_REQUEST_THRESHOLD_MS=1000;
const DEFAULT_API_JSON_BYTES=32768;
const JSON_UTF8_DECODER=new TextDecoder('utf-8',{fatal:true});
// Unicode mode treats a valid UTF-16 pair as one code point, outside this range.
const UNPAIRED_JSON_SURROGATE=/[\uD800-\uDFFF]/u;

// Only called after member-cookie authentication and CSRF. Agents have an independent gate.
const objectId='[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const sharePath=`/api/v1/shares/${objectId}`,eventPath=`/api/v1/events/${objectId}`;
const deferredRead=new RegExp(`^(?:${sharePath}(?:/community|/group/members|/forum/topics(?:/${objectId})?)?|${eventPath})$`);
const deferredWrite=new RegExp(`^(?:${sharePath}/(?:group/(?:join|leave)|forum/topics(?:/${objectId}/replies)?|forum/posts/${objectId}/remove)|${eventPath}/rsvp)$`);
const participationRead=new RegExp(`^${eventPath}/(?:participation|calendar)$`);
const participationWrite=new RegExp(`^${eventPath}/waitlist$`);
function deferredAllowed(path:string,method:string,events:boolean) {
  if(method==='GET')return deferredRead.test(path)||events&&participationRead.test(path);
  if(method==='POST')return deferredWrite.test(path)||events&&participationWrite.test(path);
  return false;
}
function onboardingAllowed(path:string,method:string,checkoutEnabled=false) {
  if(['GET','HEAD','POST'].includes(method)&&/^\/api\/v1\/shares\/[0-9a-f-]{36}\/listing$/i.test(path))return true;
  if(checkoutEnabled&&path==='/api/v1/me/orders'&&method==='GET')return true;
  if(path==='/api/v1/me/client-errors'&&method==='POST')return true;
  if(path==='/api/v1/me/totp'||path==='/api/v1/me/totp/enable'||path==='/api/v1/me/totp/disable')return true;
  if(path==='/api/v1/events'&&method==='POST')return true;
  if(method==='POST'&&/^\/api\/v1\/events\/[0-9a-f-]{36}\/banner$/.test(path))return true;
  if(method==='POST'&&/^\/api\/v1\/events\/[0-9a-f-]{36}\/video$/.test(path))return true;
  if(path==='/api/v1/me/notifications'&&method==='GET')return true;
  if(method==='POST'&&/^\/api\/v1\/me\/notifications\/[0-9a-f-]+\/read$/.test(path))return true;
  if(path==='/api/v1/session'||path==='/api/v1/session/optional'||path==='/api/v1/auth/logout'||path==='/api/v1/me/account'||path==='/api/v1/me/account/deactivate')return true;
  if(path==='/api/v1/me/account/email-verification/request'&&method==='POST')return true;
  if(path==='/api/v1/me/github'&&method==='GET')return true;
  if(path==='/api/v1/me/line'&&method==='GET'||['/api/v1/me/line/link','/api/v1/me/line/unlink'].includes(path)&&method==='POST')return true;
  if(method==='POST'&&/^\/api\/v1\/me\/github\/(connect|complete|disconnect)$/.test(path))return true;
  if(['GET','POST'].includes(method)&&/^\/api\/v1\/me\/github\/books\/[a-z0-9-]+\/star$/.test(path))return true;
  if(method==='GET'&&['/api/v1/assessment-definition','/api/v1/career-tracks','/api/v1/guilds','/api/v1/me/skill-books','/api/v1/me/guild-preferences','/api/v1/guilds/directory','/api/v1/events','/api/v1/task-board/preview'].includes(path))return true;
  if(/^\/api\/v1\/me\/onboarding(?:\/(answers|evaluate|complete|quick-start))?$/.test(path))return true;
  return method==='POST'&&/^\/api\/v1\/guilds\/[^/]+\/(join|leave|primary)$/.test(path);
}
// PostgreSQL bigint stays lossless internally; canonical AggregateVersion is a JSON safe integer.
function wireVersion(key:string,value:unknown):unknown {
  if(key==='aggregate_version' && typeof value==='string') {
    const n=Number(value);requireCondition(Number.isSafeInteger(n)&&n>=0,500,'version_overflow','版本超出此 API 可表示範圍。');return n;
  }
  return value;
}
export const wireVersionResponses:MiddlewareHandler=async(c,next)=>{
  const api=c.req.path.startsWith('/api/')||c.req.path.startsWith('/agent-api/')||c.req.path.startsWith('/client-api/')||c.req.path.startsWith('/admin/api/');
  if(!api){await next();return;}
  const json=c.json;
  const serialized=new WeakSet<ReadableStream>();
  // Hono can recreate a Response while merging headers; its body identity survives.
  // Match Hono's c.json header/status handling, but convert bigint strings in its single serialization.
  c.json=((object,arg,headers)=>{
    let body:string|undefined;
    try{body=JSON.stringify(object,wireVersion);}catch(err){
      // Previously overflow was detected after the route response set its headers.
      if(err instanceof Problem&&err.code==='version_overflow')c.res=json(object,arg,headers);
      throw err;
    }
    const response=c.newResponse(body,arg,{'Content-Type':'application/json',...headers});
    if(response.body)serialized.add(response.body);return response;
  }) as typeof c.json;
  await next();
  if(!(c.res.body&&serialized.has(c.res.body))&&c.res.headers.get('Content-Type')?.includes('application/json')){
    const data=await c.res.json();
    c.res=new Response(JSON.stringify(data,wireVersion),{status:c.res.status,headers:c.res.headers});
  }
};
/** Browser page for a share token. The JSON and avatar routes set the same tag themselves. */
export function isMemberCardPage(path:string){return /^\/member-cards\/[A-Za-z0-9_-]{43}\/?$/.test(path);}
/** Shared by the Worker file fast path; route-specific form destinations stay here. */
export function platformContentSecurityPolicy(path:string,brokerFormOrigin?:string,paymentFormOrigin?:string,shortVideosEnabled=false,toolOrigins?:string[],lineEnabled=false){
  const githubSetupForm=path==='/admin'||path==='/admin/github/callback'?' https://github.com/organizations/FreeTWAI/settings/apps/new':'';
  const destinations=isPaymentHandoffPath(path)?(paymentFormOrigin?' '+paymentFormOrigin:''):githubSetupForm+(brokerFormOrigin?' '+brokerFormOrigin:'');
  const frameOrigins=path==='/'||path==='/play'||path==='/play/'?[...(toolOrigins?["'self'"]:[]),'https://aisns.evitina.tw','https://freetwai.github.io',...safeFrameOrigins(toolOrigins??[],'https://freetwai.com')]:[];
  if(shortVideosEnabled&&!isPaymentHandoffPath(path)&&path!=='/admin'&&!path.startsWith('/admin/'))frameOrigins.push('https://www.youtube-nocookie.com');
  const frames=frameOrigins.length?' frame-src '+frameOrigins.join(' ')+';':'';
  const liff=lineEnabled&&(path==='/liff'||path==='/liff/');
  return "default-src 'self'; script-src 'self'"+(liff?' '+LINE_SDK_SCRIPT_ORIGIN:'')+"; style-src 'self'; img-src 'self' blob: data: https:; connect-src 'self'"+(liff?' '+LINE_SDK_CONNECT_ORIGINS.join(' '):'')+"; media-src 'self' blob:;"+frames+" base-uri 'none'; frame-ancestors 'none'; form-action 'self'"+destinations;
}
export function platformResponseHeaders(path:string,brokerFormOrigin?:string,paymentFormOrigin?:string,shortVideosEnabled=false,toolOrigins?:string[],lineEnabled=false){
  return {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':platformContentSecurityPolicy(path,brokerFormOrigin,paymentFormOrigin,shortVideosEnabled,toolOrigins,lineEnabled)};
}
// Materialized once, independent of the request, runtime switches and live repository facts.
const communityCards = {
  metrics: communityCatalog.metrics,
  project_links: communityCatalog.project_links,
  skill_books: communityCatalog.skill_books.map(book => {
    const {id,title,description,repository_url,upstream_url,fork_url,license_status,source_commit,
      introduction_url,cover_url,star_url,official_guild_keys,guide} = book;
    const card = guide && {
      beginner: {
        category:guide.beginner.category, purpose:guide.beginner.purpose, for_whom:guide.beginner.for_whom,
        make:guide.beginner.make, workshop_use:guide.beginner.workshop_use, next_step:guide.beginner.next_step,
      },
      author_name:guide.author_name, credit_role:guide.credit_role, first_result:guide.first_result,
      reviewed_at:guide.reviewed_at, reading_url:guide.reading_url,
    };
    return {id,title,description,repository_url,upstream_url,fork_url,license_status,source_commit,
      introduction_url,cover_url,star_url,official_guild_keys,card};
  }),
};

/** Runtime-neutral platform app. Host adapters: app.ts (Node) and worker.ts (Cloudflare). */
export function createPlatformApp(pool:Pool,origin:string,freedomEnv:FreedomEnv,runtime:PlatformRuntime,options:{githubSocial?:GitHubSocialOptions;coCreationGitHub?:CollaborationGitHub;requestPool?:()=>Pool}={}) {
  assertQueryTransportInstallation(runtime.commerceQueryTransport,freedomEnv);
  assertPaymentGatewayInstallation(runtime.commercePayments?.gateway,freedomEnv,origin);
  if(runtime.eventOutcomesEnabled===true&&runtime.squadOutcomesEnabled!==true)throw new Error('event_outcomes_require_squad_outcomes');
  if(runtime.firstParticipationEnabled===true&&runtime.personalContentEnabled!==true)throw new Error('first_participation_requires_personal_content');
  const allowedOrigins=allowedBrowserOrigins(freedomEnv,origin);
  const shopHost=shopServiceHost(freedomEnv,origin,runtime.shopKeyPolicy);
  const allowedHosts=runtime.allowedHosts,authNetwork=runtime.rateLimitNetwork??runtime.sourceNetwork;
  const brokerFormOrigin=runtime.privateAiProduct?runtime.privateAiSetupOrigin?.():undefined;
  const paymentFormOrigin=runtime.commercePayments?.gateway?new URL(runtime.commercePayments.gateway.checkoutAction).origin:undefined;
  if(brokerFormOrigin!==undefined){
    const setup=new URL(brokerFormOrigin),main=new URL(origin);
    if(setup.protocol!=='https:'||setup.origin!==brokerFormOrigin||setup.username||setup.password
      ||setup.hostname===main.hostname||/[?#%\\\x00-\x20\x7f-\uffff]/.test(brokerFormOrigin))throw new Error('invalid_private_ai_browser_policy');
  }

  // The GitHub provider's concurrency queue is keyed by the actual pool.
  const loadSocial=()=>socialLoader(options.requestPool?.()??pool,origin,options.githubSocial,runtime.githubTokenKey,runtime.githubMetricsToken)();
  configureBookStarGate(pool,runtime.skillBookStarGateEnabled===true?async(actor,books)=>{
    const social=await loadSocial();
    return social.prepareBookStars(actor,books);
  }:undefined);
  const publicSocial=new GitHubSocial(pool,undefined,options.githubSocial?.fetcher??fetch,runtime.githubMetricsToken());
  const pageGitHub=new PageGitHubReader(pool);
  const pageGitHubEvents=new PageGitHubEventReader(pool);
  const agentObjectCommunityEnabled=runtime.agentObjectCommunityEnabled===true;
  const featureContext = {pool, origin, freedomEnv, runtime, authNetwork};
  const app=new Hono<{Variables:{actor:Actor}}>();
  function logRoute(c:Context){
    // Use the responding handler's pattern, not later host asset middleware.
    const pattern=routePath(c);
    return pattern&&pattern!=='*'&&pattern!=='/*'?pattern:'unmatched';
  }
  app.onError((err,c)=>{
    if(err instanceof z.ZodError) return c.json({type:'about:blank',title:'Validation failed',status:422,code:'validation_failed',detail:err.issues.map(i=>{const p=i.path.join('.');return p==='ends_at'?(i.message.startsWith('結束時間')?i.message:/[\u4e00-\u9fff]/.test(i.message)?`結束時間：${i.message}`:'結束時間格式不正確。'):`${p}: ${i.message}`;}).join('; ')},422);
    if(err instanceof InstanceSelectionRequired) return c.json({type:'about:blank',title:err.code,status:err.status,code:err.code,detail:err.message,candidates:err.candidates},409);
    if(err instanceof DependencySelectionRequired) return c.json({type:'about:blank',title:err.code,status:err.status,code:err.code,detail:err.message,candidates:err.candidates},409);
    if(err instanceof QuotaExceeded) return c.json({type:'about:blank',title:err.code,status:err.status,code:err.code,detail:err.message,dimension:err.dimension},429);
    if(err instanceof AssetStorageError && err.code==='object_unavailable') return c.json({type:'about:blank',title:'object_unavailable',status:503,code:'object_unavailable',detail:'內容儲存目前無法使用。'},503);
    if(err instanceof Problem) {
      if(c.req.method==='GET'&&c.req.path==='/api/v1/session/optional'&&err.status===401&&['login_required','session_expired'].includes(err.code)){
        c.header('Cache-Control','private, no-store');c.header('Vary','Cookie');
        return c.body(null,204);
      }
      const retry=err.retryAfterSeconds;
      if(typeof retry==='number'&&Number.isFinite(retry)&&retry>=0&&retry<=86400)c.header('Retry-After',String(Math.ceil(retry)));
      return c.json({type:'about:blank',title:err.code,status:err.status,code:err.code,detail:err.message},err.status as 400);
    }
    if(c.req.raw.signal?.aborted){
      console.info(JSON.stringify({event:'client_disconnected',method:c.req.method,route:logRoute(c)}));
      return new Response(null,{status:499});
    }
    // Never echo SQL, request bodies, credentials, raw errors, or stack traces.
    console.error('request_failed', err instanceof Error ? err.name : 'unknown');
    return c.json({type:'about:blank',title:'Internal error',status:500,code:'internal_error',detail:'操作未完成，請重新整理並查看目前狀態。'},500);
  });
  app.all('/api/v1/mcp',agentMcp(pool,{origin,origins:allowedOrigins,hosts:allowedHosts,runtime,bodyLimit:DEFAULT_API_JSON_BYTES,
    responseHeaders:path=>platformResponseHeaders(path,brokerFormOrigin,paymentFormOrigin,runtime.shortVideosEnabled===true),
    registered:op=>app.routes.some(route=>route.method===op.method&&route.path===op.route),
    dispatch:async request=>app.request(request),
  }));
  app.use('*',agentBoundary(pool,path=>platformResponseHeaders(path,brokerFormOrigin,paymentFormOrigin,runtime.shortVideosEnabled===true),agentObjectCommunityEnabled));
  // Outermost: Hono resolves downstream onError responses before next() returns.
  app.use('*',async(c,next)=>{
    const started=performance.now();
    await next();
    const duration_ms=performance.now()-started,status=c.res.status;
    if(status===499||(duration_ms<SLOW_REQUEST_THRESHOLD_MS&&status<500))return;
    const route=logRoute(c);
    console.warn(JSON.stringify({event:status>=500?'server_error':'slow_request',method:c.req.method,route,status,duration_ms}));
  });
  app.use('/guild-tool/v2/client.js',async(c,next)=>{c.header('Access-Control-Allow-Origin','*');await next();});
  app.use('/agent/sdk/v1/*',async(c,next)=>{c.header('Access-Control-Allow-Origin','*');await next();});
  app.use('/api/v1/me/onboarding/*',onboardingDiagnostics());
  app.use('*',async(c,next)=>{
    const headers=platformResponseHeaders(c.req.path,brokerFormOrigin,paymentFormOrigin,runtime.shortVideosEnabled===true,['/','/play','/play/'].includes(c.req.path)?await frameOrigins(pool,origin):[],lineAvailable(runtime.line));
    for(const [name,value] of Object.entries(headers))if(name!=='Content-Security-Policy')c.header(name,value);
    const host=new URL(c.req.url).hostname;
    requireCondition(allowedHosts.has(host),403,'host_rejected',freedomEnv==='local'?'此版本只提供本機使用。':'請從自由工坊網站操作。');
    if(c.req.path==='/api/v1/public/community-discovery/wall'){
      c.header('Cache-Control','no-store');
      c.header('X-Robots-Tag','noindex,nofollow');
      requireCondition(runtime.communityDiscoveryEnabled===true,404,'not_found','找不到公開內容。');
    }
    if(c.req.path==='/api/v1/me/share-listing'||/^\/api\/v1\/shares\/[^/]+\/listing$/.test(c.req.path)){
      c.header('Cache-Control','private, no-store');
      c.header('Vary','Cookie');
      requireCondition(runtime.communityDiscoveryEnabled===true,404,'not_found','找不到分享。');
      requireCondition(!new URL(c.req.url).search,422,'validation_failed','不接受查詢參數。');
    }
    if(isLineApiPath(c.req.path))requireCondition(lineAvailable(runtime.line)&&(!isLineWebhookPath(c.req.method,c.req.path)||runtime.line.channelSecret),404,'not_found','找不到這個頁面。');
    // PostgreSQL text cannot hold NUL; a decoded %00 in any API path segment or query value would reach SQL as a 500.
    if(c.req.path.startsWith('/api/v1/'))requireCondition(!c.req.url.includes('%00'),422,'validation_failed','請求網址含有不允許的空字元。');
    if(c.req.path==='/api/v1/community-search'||c.req.path.startsWith('/api/v1/community-search/'))c.header('X-Robots-Tag','noindex, nofollow');
    if(c.req.path==='/api/v1/me/reports'||c.req.path.startsWith('/api/v1/me/reports/')||c.req.path==='/api/v1/admin/reports'||c.req.path.startsWith('/api/v1/admin/reports/')){
      requireCondition(runtime.memberReportingEnabled===true,404,'not_found','找不到這個頁面。');
    }
    c.header('Content-Security-Policy',headers['Content-Security-Policy']);
    const commerceProviderEntry=isCommerceProviderEntry(c.req.method,c.req.path);
    if(isCommerceProviderEntryPath(c.req.path)&&!commerceProviderEntry)return c.body(null,404);
    if(!commerceProviderEntry)readSessionCookie(c.req.header('Cookie'),origin);
    if(isMemberCardPage(c.req.path))c.header('X-Robots-Tag','noindex, nofollow');
    // Public guide responses are terminal and own their explicit validated cache policy.
    // Return before generic mutation body parsing; unknown paths never reach the SPA.
    if(isGuideAssetPath(c.req.path)){
      const response=await guideAssetResponse(c.req.raw,runtime.publicGuideAssets);
      c.header('Cache-Control',response.headers.get('Cache-Control')??'no-store');
      return response;
    }
    // These host-installed child transports authorize and bound the ORIGINAL
    // request body. The legacy generic text reader must not consume it first.
    const privateAi=installedPrivateAiResponse(c.req.raw,runtime.privateAiProduct);
    if(privateAi)return privateAi;
    if(!['GET','HEAD','OPTIONS'].includes(c.req.method)) {
      const agentUpload=isAgentJournalPath(c.req.method,c.req.path)||isAgentSkillUploadPath(c.req.method,c.req.path)||isAgentDevelopmentPath(c.req.method,c.req.path);
      // Only the narrow Bearer-authenticated Agent endpoints accept a CLI
      // without Origin. Browser requests keep the normal same-origin checks.
      const shopMachine=c.req.path.startsWith('/shop-api/v1/');
      const signedWebhook=isMaintainerWebhookPath(c.req.method,c.req.path)||isLineWebhookPath(c.req.method,c.req.path);
      // A tool's backend checks a guild tool token server to server. That JSON body carries no session
      // and still goes through the bounded JSON reader below.
      const toolStatus=isGuildToolStatusPath(c.req.method,c.req.path);
      // GitHub and tool backends send no Origin. A browser Origin that is present must still match.
      if(!commerceProviderEntry&&((!c.get('actor')?.agent&&!agentUpload&&!shopMachine&&!signedWebhook&&!toolStatus)||c.req.header('Origin')!==undefined))requireCondition(allowedOrigins.has(c.req.header('Origin')??''),403,'origin_rejected',freedomEnv==='local'?'操作來源不正確，請從本機工作台操作。':'操作來源不正確，請從自由工坊網站操作。');
      if(commerceProviderEntry) {
        // The signed provider route owns form parsing and its bounded byte stream.
      } else if(agentUpload) {
        // The Agent route authenticates and consumes a bounded stream itself.
      } else if(signedWebhook) {
        // The route checks content type, the 2 MiB cap and the signature, then reads the raw body.
      } else if(isArUpload(c.req.method,c.req.path)) {
        requireCondition(runtime.arEnabled===true&&runtime.arAssetStore,404,'not_found','找不到這個頁面。');
        checkArUploadHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isProfileCoverUpload(c.req.method,c.req.path)) {
        checkProfileCoverHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isAvatarUpload(c.req.method,c.req.path)) {
        // Only this route accepts binary input. Its bounded stream reader runs
        // after session, CSRF and completed-member checks, before decoding.
        checkAvatarUploadHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isGameSourceUpload(c.req.method,c.req.path)) {
        checkGameSourceHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isEventPrizePhotoRemove(c.req.method,c.req.path)) {
        requireCondition(c.req.header('Content-Length')===undefined||c.req.header('Content-Length')==='0',422,'invalid_event_prize_photo_remove','移除照片不接受其他欄位。');
      } else if(isEventPrizePhotoUpload(c.req.method,c.req.path)) {
        checkEventPrizePhotoHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isEventBannerUpload(c.req.method,c.req.path)) {
        checkEventBannerUploadHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isEventVideoUpload(c.req.method,c.req.path)) {
        checkEventVideoUploadHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isSocialThumbnailUpload(c.req.method,c.req.path)) {
        checkSocialThumbnailHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isStoreAppearanceUpload(c.req.method,c.req.path)) {
        requireCondition(storeAppearanceInstalled(runtime)&&storePhotosInstalled(runtime),404,'not_found','找不到這個頁面。');
        checkStoreAppearanceHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isStoreGalleryUpload(c.req.method,c.req.path)) {
        requireCondition(storeGalleryInstalled(runtime)&&storePhotosInstalled(runtime),404,'not_found','找不到這個頁面。');
        checkStorePhotoHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isStorePhotoUpload(c.req.method,c.req.path)) {
        requireCondition(runtime.guildLaunchpadEnabled===true&&storePhotosInstalled(runtime),404,'not_found','找不到這個頁面。');
        checkStorePhotoHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isSupplyMaterialUpload(c.req.method,c.req.path)) {
        c.header('Cache-Control','private, no-store');c.header('Vary','Cookie');
        requireCondition(runtime.guildLaunchpadEnabled===true&&runtime.supplierConsoleEnabled===true&&supplyMaterialMediaInstalled(runtime),404,'not_found','找不到這個頁面。');
        checkSupplyMaterialHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isMessageImageUpload(c.req.method,c.req.path)) {
        // Binary body only when the feature is installed; otherwise the route does not exist.
        requireCondition(messageImagesInstalled(runtime),404,'not_found','找不到這個頁面。');
        checkMessageImageHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isServiceCoverUpload(c.req.method,c.req.path)) {
        checkServiceCoverHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isHighlightPhotoUpload(c.req.method,c.req.path)) {
        checkHighlightPhotoUploadHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isHighlightPosterUpload(c.req.method,c.req.path)) {
        checkHighlightPosterUploadHeaders(c.req.header('Content-Type'),c.req.header('Content-Length'));
      } else if(isTenantResultContentUpload(c.req.method,c.req.path)) {
        // The route reads a capped byte stream after the session check. Do not parse JSON.
        checkTenantResultContentHeaders(c.req.header('Content-Length'));
      } else {
        requireCondition(/^application\/json[ \t]*(?:;|$)/i.test(c.req.header('Content-Type')??''),415,'json_required','操作需要 JSON。');
        // Notes may embed an image; preview wraps up to 24,000 UTF-8 bytes
        // in {"content":""}, with at most six JSON escape bytes per input byte.
        const jsonLimit=isEventDetailsWrite(c.req.method,c.req.path)?EVENT_DETAILS_REQUEST_BYTES:
          isMemberSkillUploadPath(c.req.method,c.req.path)?AGENT_UPLOAD_MAX_BYTES:
          isMemberJournalSubmitPath(c.req.method,c.req.path)?JOURNAL_MAX_BYTES:
          c.req.method==='POST'&&c.req.path==='/api/v1/social-posts/notes'?SOCIAL_NOTE_REQUEST_BYTES:
          c.req.method==='POST'&&c.req.path==='/api/v1/commerce/preview'?6*24000+14:
          storePoliciesInstalled(runtime)&&isSellerPoliciesSave(c.req.method,c.req.path)?524288:
          storeVariantsInstalled(runtime)&&isProductGroupReplace(c.req.method,c.req.path)?131072:DEFAULT_API_JSON_BYTES;
        requireCondition(Number(c.req.header('Content-Length')??0)<=jsonLimit,413,'body_too_large','內容過長。');
        if(c.req.raw.body) {
          let size=0;
          const body=c.req.raw.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
            transform(chunk,controller) {
              size+=chunk.byteLength;
              requireCondition(size<=jsonLimit,413,'body_too_large','內容過長。');
              controller.enqueue(chunk);
            },
          }));
          // Hono caches body promises. Preserve the host Request and its cf metadata.
          Object.assign(c.req.bodyCache,{text:new Response(body).arrayBuffer().then(bytes=>{
            try { return JSON_UTF8_DECODER.decode(bytes); }
            catch { throw new Problem(400,'invalid_json','JSON 格式不正確。'); }
          })});
        }
        const raw=await c.req.text();
        let parsed:unknown;
        try { parsed=JSON.parse(raw); } catch { throw new Problem(400,'invalid_json','JSON 格式不正確。'); }
        // JSON permits escaped NUL, but PostgreSQL text/jsonb cannot retain it.
        // Validate decoded values once; bounded JSON can still be deeply nested.
        const pending:unknown[]=[parsed];
        while(pending.length) {
          const value=pending.pop();
          if(typeof value==='string') {
            requireCondition(!value.includes('\0'),422,'validation_failed','JSON 內容含有不允許的空字元。');
            requireCondition(!UNPAIRED_JSON_SURROGATE.test(value),422,'validation_failed','JSON 文字必須使用有效的 Unicode 字元。');
          } else if(value!==null&&typeof value==='object')for(const key of Object.keys(value)) {
            requireCondition(!key.includes('\0'),422,'validation_failed','JSON 欄位含有不允許的空字元。');
            requireCondition(!UNPAIRED_JSON_SURROGATE.test(key),422,'validation_failed','JSON 欄位必須使用有效的 Unicode 字元。');
            pending.push((value as Record<string,unknown>)[key]);
          }
        }
      }
    }
    const htmlEventPageRequest=()=>c.req.method==='GET'&&/^\/events\/[0-9a-f-]{36}\/?$/i.test(c.req.path)&&c.req.query('app')!=='1'&&acceptsHtml(c.req.header('Accept'));
    const eventNotFoundHtmlResponse=()=>{
      const headers:Record<string,string>={'Cache-Control':'private, no-store',Vary:'Cookie'};
      if(brokerFormOrigin)headers['Referrer-Policy']='strict-origin';
      return c.html(publicNotFoundHtml(),404,headers);
    };
    // Discovery limits anonymous reads to public content. On an event page, the ?app=1 entry serves only the app
    // shell, and a signed-in member's page applies that member's own event access in the event page route.
    let memberEventPage:Promise<boolean>|undefined;
    const discoveryAllowed=async()=>await discoveryReadAllowed(pool,c.req.path,runtime.registrationCommunityId())
      ||(/^\/events\/[0-9a-f-]{36}\/?$/i.test(c.req.path)&&(c.req.query('app')==='1'
        ||await (memberEventPage??=eventPageViewer(pool,origin,c.req.header('Cookie')).then(Boolean))));
    if(runtime.communityDiscoveryEnabled===true&&['GET','HEAD'].includes(c.req.method)){
      if(!(await discoveryAllowed())){
        if(htmlEventPageRequest())return eventNotFoundHtmlResponse();
        throw new Problem(404,'not_found','找不到公開內容。');
      }
    }
    // Terminal host transports above retain their own response handling.
    await wireVersionResponses(c,async()=>{
      await next();
      if(runtime.communityDiscoveryEnabled===true&&['GET','HEAD'].includes(c.req.method)){
        if(/^\/(?:services|highlights|api\/v1\/public\/(?:events|event-highlights|member-services))(?:\/|$)/.test(c.req.path))c.header('Cache-Control','no-store');
        if(/^\/events\/[0-9a-f-]{36}\/?$/.test(c.req.path)&&c.req.query('ref'))c.header('X-Robots-Tag','noindex, nofollow');
        if(!(await discoveryAllowed())){
          if(htmlEventPageRequest()){c.res=eventNotFoundHtmlResponse();return;}
          throw new Problem(404,'not_found','找不到公開內容。');
        }
      }
      // A native cross-origin form uses the source document's referrer policy
      // when deriving Origin. Suppressing all referrers makes that Origin null.
      // Only installed HTML documents disclose the origin, never path or query;
      // API replies and hosts without the genuine broker keep no-referrer.
      if(brokerFormOrigin&&['GET','HEAD'].includes(c.req.method)
        &&/^text\/html(?:;|$)/i.test(c.res.headers.get('Content-Type')??''))c.header('Referrer-Policy','strict-origin');
    });
  });
  app.use('*',gamePreviewMiddleware(origin));
  registerGuideReleaseRoute(app,runtime.publicGuideAssets);
  app.route('/admin/api',createAdminRoutes(pool,runtime.adminVerifier,{origin,tokenKey:runtime.githubTokenKey(),fetcher:options.githubSocial?.fetcher,readToken:runtime.githubMetricsToken,guildReviewer:runtime.guildReviewer},runtime.guildLaunchpadEnabled===true,runtime.participationMetricsEnabled===true,providerEnvironment(freedomEnv),runtime.commercePayments?.journal,{checkout:hostedCheckoutOptions(origin,runtime,freedomEnv),environment:providerEnvironment(freedomEnv),releaseSha:runtime.health?.release_sha??null},runtime.communityCertificationEnabled===true));
  const skillEventBacklinks=runtime.eventOutcomesEnabled===true?async(id:string,c:Context)=>{
    let actor:Actor|null=null;
    const session=readSessionCookie(c.req.header('Cookie'),origin);
    if(session){try{actor=await authenticate(pool,session);}catch(error){if(!(error instanceof Problem&&error.status===401&&['login_required','session_expired'].includes(error.code)))throw error;}}
    if(actor?.onboarding_required&&!actor.onboarding_completed_at)actor=null;
    return actor?readWithMemberSession(pool,actor,q=>eventOutcomeBacklinksHtml(q,{kind:'skill_book',id},{communityId:actor!.community_id,userId:actor!.user_id})):eventOutcomeBacklinksHtml(pool,{kind:'skill_book',id},null);
  }:undefined;
  const toCacheInput=(book:typeof communityCatalog.skill_books[number])=>({id:book.id,repository_url:book.repository_url,upstream_url:book.upstream_url,source_commit:book.source_commit??book.guide?.source_commit,reviewed_at:book.guide?.reviewed_at,description:book.description});
  const catalogWithOriginalCache=async(limit?:number)=>{
    const books=typeof limit==='number'?communityCatalog.skill_books.slice(0,limit):communityCatalog.skill_books;
    const caches=await readBookOriginalCaches(pool,books.map(toCacheInput),{includeReadme:false});
    return books.map(book=>{const cache=caches.get(book.id);return cache?{...book,original_cache:summarizeBookOriginalCache(cache)}:book;});
  };
  const communityWithOriginalCache=async()=>({...communityCatalog,skill_books:await catalogWithOriginalCache()});
  app.route('/',createPublicGuildToolRoutes(pool,origin,runtime.guildToolSigner));
  app.route('/',createPublicIndexRoutes(pool,origin,freedomEnv,runtime,authNetwork));
  app.route('/',createPublicShareRoutes(pool,origin,{communityDiscoveryEnabled:runtime.communityDiscoveryEnabled,get publicCommunity(){return runtime.registrationCommunityId();},fetcher:options.githubSocial?.fetcher,previewFetch:runtime.linkPreviewFetch,get token(){return runtime.githubMetricsToken();}},runtime.afterResponse));
  app.route('/',createPublishedSkillRoutes(pool,runtime.publicOrigin,runtime.skillImageAssetStore,runtime.communityDiscoveryEnabled===true,skillEventBacklinks));
  app.route('/',createDevelopmentRoutes(id=>publicSocial.cachedMetrics(id),id=>readSkillEditorial(pool,id),async id=>(await skillDiscovery(pool)).books.find(book=>book.book_id===id),runtime.publicOrigin,id=>publicAuthorClaimForBook(pool,id),runtime.communityDiscoveryEnabled===true,skillEventBacklinks,id=>{const book=communityCatalog.skill_books.find(item=>item.id===id);return book?readBookOriginalCache(pool,toCacheInput(book)):Promise.resolve(undefined);},op=>operationEnabled(op,runtime)));
  app.route('/',createSkillInstallRoutes(options.githubSocial?.fetcher??globalThis.fetch,runtime.githubMetricsToken));
  app.post('/api/v1/public/member-cards/:token/cases',async c=>{
    c.header('Cache-Control','private, no-store');
    const body=await c.req.json();
    const result=await openMemberCardCase(pool,c.req.param('token'),body,Boolean(runtime.eventEmailSender),authNetwork(c));
    if(runtime.eventEmailSender&&runtime.afterResponse){
      const send=runtime.eventEmailSender;
      runtime.afterResponse(async()=>{await deliverMemberCardCases(pool,send,origin,1,getAfterResponseSignal(),canSendAfterResponse);});
    }
    return c.json(result,201);
  });
  app.get('/api/v1/health',c=>c.json({status:'ok',mode:freedomEnv,version:packageMetadata.version,money_movement_enabled:false,official:false,...runtime.health,shop_key_policy:shopHost.policy??'unconfigured',shop_key_issuer_profile:shopHost.policy?'freedom.shop-service-key/v1':null}));
  app.get('/api/v1/protocol',c=>c.json(protocolMetadata));
  const sitePayload = (community?: Awaited<ReturnType<typeof communityWithOriginalCache>>) => ({
    brand: '自由工坊',
    agent_object_community_enabled: agentObjectCommunityEnabled,
    line_enabled: lineAvailable(runtime.line),
    private_ai_enabled: Boolean(runtime.privateAiProduct),
    social_achievements_enabled: runtime.socialAchievementsEnabled===true,
    community_certification_enabled: runtime.communityCertificationEnabled===true,
    commerce_drop_ship_enabled: runtime.commerceDropShipEnabled===true&&runtime.commerceSelfShipEnabled===true&&runtime.supplierConsoleEnabled===true&&runtime.commerceSettings?.consoleEnabled===true&&runtime.guildLaunchpadEnabled===true&&runtime.commerceSettings?.quarantine!==true,
    commerce_self_ship_enabled: runtime.commerceSelfShipEnabled===true&&runtime.commerceSettings?.consoleEnabled===true&&runtime.guildLaunchpadEnabled===true&&runtime.commerceSettings?.quarantine!==true,
    commerce_checkout_enabled: runtime.commerceSettings?.checkoutEnabled===true&&runtime.commerceSettings?.quarantine!==true,
    commerce_console_enabled: runtime.commerceSettings?.consoleEnabled===true&&runtime.guildLaunchpadEnabled===true,
    public_mode: freedomEnv==='public',
    registration_enabled: registrationEnabled(runtime,freedomEnv),
    email_code_login_enabled: Boolean(runtime.emailCodeLogin),
    password_recovery_enabled: Boolean(runtime.passwordEmailSender),
    demo_accounts_enabled: freedomEnv!=='public',
    community,
    guild_launchpad_enabled: runtime.guildLaunchpadEnabled===true,
    community_discovery_enabled: runtime.communityDiscoveryEnabled===true,
    member_blocking_enabled: runtime.memberBlockingEnabled===true,
    member_reporting_enabled: runtime.memberReportingEnabled===true,
    community_search_enabled: runtime.communitySearchEnabled===true,
    community_relations_enabled: runtime.communitySearchEnabled===true&&runtime.communityRelationsEnabled===true,
    personal_content_enabled: runtime.personalContentEnabled===true,
    ar_enabled: runtime.arEnabled===true&&!!runtime.arAssetStore,
    short_videos_enabled: runtime.shortVideosEnabled===true,
    skill_book_star_gate_enabled: runtime.skillBookStarGateEnabled===true,
    message_images_enabled: messageImagesInstalled(runtime),
    event_participation_enabled: runtime.eventParticipationEnabled===true,
    notification_preferences_enabled: runtime.notificationPreferencesEnabled===true,
    first_participation_enabled: runtime.firstParticipationEnabled===true,
    squad_outcomes_enabled: runtime.squadOutcomesEnabled===true,
    event_outcomes_enabled: runtime.eventOutcomesEnabled===true,
    hosted_store_photos_enabled: runtime.guildLaunchpadEnabled===true&&storePhotosInstalled(runtime),
    hosted_store_photo_uploads_enabled: runtime.guildLaunchpadEnabled===true&&storePhotoUploadsInstalled(runtime),
    distribution_photos_enabled: distributionPhotosInstalled(runtime),
    supply_offer_photos_enabled: supplyOfferPhotosInstalled(runtime),
    store_appearance_enabled: storeAppearanceInstalled(runtime),
    store_policies_enabled: storePoliciesInstalled(runtime),
    store_variants_enabled: storeVariantsInstalled(runtime),
    store_categories_enabled: storeCategoriesInstalled(runtime),
    store_gallery_enabled: storeGalleryInstalled(runtime),
    supply_material_media_enabled: runtime.guildLaunchpadEnabled===true&&runtime.supplierConsoleEnabled===true&&supplyMaterialMediaInstalled(runtime),
    supply_material_uploads_enabled: runtime.guildLaunchpadEnabled===true&&runtime.supplierConsoleEnabled===true&&supplyMaterialUploadsInstalled(runtime),
    supplier_console_enabled: runtime.guildLaunchpadEnabled===true&&runtime.supplierConsoleEnabled===true,
  });
  app.get('/api/v1/site',async c=>{
    // Older servers ignore this projection and still return all flags with the catalog.
    const projection = c.req.queries('projection');
    if (projection?.length === 1 && projection[0] === 'flags') return c.json(sitePayload());
    return c.json(sitePayload(await communityWithOriginalCache()));
  });
  app.get('/api/v1/public/community-discovery/wall',async c=>{
    try{await authRateLimit(pool,'public-wall-network',authNetwork(c),300,60);}
    catch(error){
      if(error instanceof Problem && error.status===429)error.retryAfterSeconds=60;
      throw error;
    }
    return c.json(await publicObjectWall(pool,runtime.registrationCommunityId(),origin,new URL(c.req.url).searchParams));
  });
  app.get('/api/v1/public/community-discovery',async c=>{
    requireCondition(runtime.communityDiscoveryEnabled===true,404,'not_found','找不到公開內容。');
    return c.json(await publicDiscovery(pool,runtime.registrationCommunityId()));
  });
  app.get('/public-revalidation.js',c=>{
    c.header('Content-Type','text/javascript; charset=utf-8');
    c.header('Cache-Control','no-store');
    return c.body(PUBLIC_REVALIDATION_SCRIPT);
  });
  if(runtime.guildLaunchpadEnabled===true)app.get('/api/v1/guild-categories',async c=>c.json(await listGuildCategories(pool)));
  const searchEnabled:MiddlewareHandler=async(_c,next)=>{
    requireCondition(runtime.communitySearchEnabled===true,404,'not_found','找不到這個頁面。');
    await next();
  };
  app.use('/api/v1/community-search',searchEnabled);
  app.use('/api/v1/community-search/*',searchEnabled);
  app.use('/api/v1/community-relations/*',async(c,next)=>{
    c.header('Cache-Control','private, no-store');
    c.header('X-Robots-Tag','noindex, nofollow');
    requireCondition(runtime.communitySearchEnabled===true&&runtime.communityRelationsEnabled===true,404,'not_found','找不到這個頁面。');
    await next();
  });
  const personalContentEnabled:MiddlewareHandler=async(c,next)=>{
    c.header('Cache-Control','private, no-store');
    c.header('X-Robots-Tag','noindex, nofollow');
    requireCondition(runtime.personalContentEnabled===true,404,'not_found','找不到這個頁面。');
    await next();
  };
  app.use('/api/v1/me/content',personalContentEnabled);
  app.use('/api/v1/me/showcases',personalContentEnabled);
  app.use('/api/v1/me/showcases/*',async(c,next)=>{
    if(/^\/api\/v1\/me\/showcases\/[^/]+\/sharing$/.test(c.req.path))return next();
    return personalContentEnabled(c,next);
  });
  const squadOutcomesEnabled:MiddlewareHandler=async(c,next)=>{c.header('Cache-Control','no-store');requireCondition(runtime.squadOutcomesEnabled===true,404,'not_found','找不到這個頁面。');await next();};
  for(const path of ['/api/v1/squads/:id/outcomes','/api/v1/squad-outcomes/*','/api/v1/me/squad-outcomes','/api/v1/public/squad-outcomes/*'])app.use(path,squadOutcomesEnabled);
  const eventOutcomesEnabled:MiddlewareHandler=async(c,next)=>{c.header('Cache-Control','no-store');requireCondition(runtime.eventOutcomesEnabled===true,404,'not_found','找不到這個頁面。');await next();};
  for(const path of ['/api/v1/event-highlights/:id/outcomes','/api/v1/event-highlights/:id/outcomes/*','/api/v1/event-highlights/:id/outcome-references','/api/v1/event-outcomes/*','/api/v1/event-outcome-backlinks/*','/api/v1/public/event-highlights/:id/outcomes','/api/v1/public/event-outcomes/*','/api/v1/public/event-outcome-backlinks/*'])app.use(path,eventOutcomesEnabled);
  const firstParticipationEnabled:MiddlewareHandler=async(c,next)=>{
    c.header('Cache-Control','private, no-store');c.header('X-Robots-Tag','noindex, nofollow');
    requireCondition(runtime.firstParticipationEnabled===true,404,'not_found','找不到這個頁面。');await next();
  };
  app.use('/api/v1/me/first-participation',firstParticipationEnabled);
  app.use('/api/v1/first-participation/*',firstParticipationEnabled);
  const notificationPreferencesEnabled:MiddlewareHandler=async(c,next)=>{
    c.header('Cache-Control','private, no-store');
    c.header('X-Robots-Tag','noindex, nofollow');
    requireCondition(runtime.notificationPreferencesEnabled===true,404,'not_found','找不到這個頁面。');
    await next();
  };
  app.use('/api/v1/me/notification-preferences',notificationPreferencesEnabled);
  app.use('/api/v1/me/notification-preferences/*',notificationPreferencesEnabled);
  const eventParticipationEnabled:MiddlewareHandler=async(c,next)=>{
    c.header('Cache-Control','private, no-store');
    c.header('X-Robots-Tag','noindex, nofollow');
    requireCondition(runtime.eventParticipationEnabled===true,404,'not_found','找不到這個頁面。');
    await next();
  };
  app.use('/api/v1/events/:id/participation',eventParticipationEnabled);
  app.use('/api/v1/events/:id/waitlist',eventParticipationEnabled);
  app.use('/api/v1/events/:id/waitlist-policy',eventParticipationEnabled);
  app.use('/api/v1/events/:id/schedule',eventParticipationEnabled);
  app.use('/api/v1/events/:id/calendar',eventParticipationEnabled);
  app.use('/api/v1/events/:id/reminder',eventParticipationEnabled);
  app.use('/api/v1/public/events/:id/participation',eventParticipationEnabled);
  app.use('/api/v1/public/events/:id/participation-request',eventParticipationEnabled);
  app.use('/api/v1/public/events/:id/calendar',eventParticipationEnabled);
  app.use('/api/v1/public/events/:id/reminder',eventParticipationEnabled);
  app.use('/api/v1/community-search/operations/*',async(_c,next)=>{
    requireCondition(runtime.participationMetricsEnabled===true,404,'not_found','找不到這個頁面。');
    await next();
  });
  if(runtime.communitySearchEnabled===true)app.get('/api/v1/community-search',async c=>{
    let actor:Actor|null=null;
    const session=readSessionCookie(c.req.header('Cookie'),origin);
    if(session){
      try { actor=await authenticate(pool,session); }
      catch(error){
        // Invalid, expired or revoked cookies only have anonymous visibility;
        // database failures must remain failures rather than false empty results.
        if(!(error instanceof Problem&&error.status===401&&['login_required','session_expired'].includes(error.code)))throw error;
      }
    }
    if(actor?.onboarding_required&&!actor.onboarding_completed_at)actor=null;
    const page=await searchCommunityContent(pool,actor,c.req.query());
    // Only the result count is kept, never the query, filters or titles.
    const operation_id=runtime.participationMetricsEnabled===true&&actor?await recordSearchOperation(pool,actor,{first_page:!c.req.query('cursor'),result_count:page.items.length}):null;
    return c.json(operation_id?{...page,operation_id}:page);
  });
  app.get('/api/v1/community',async c=>{
    const params = new URL(c.req.url).searchParams;
    if (params.size === 1 && params.get('projection') === 'overview') {
      const {metrics, project_links} = communityCatalog;
      return c.json({metrics, project_links});
    }
    return c.json({...communityCatalog,skill_books:await catalogWithOriginalCache()});
  });
  app.get('/api/v1/community/cards',c=>c.json(communityCards));
  app.get('/api/v1/community/book-sources',async c=>{
    const caches=await readBookOriginalCaches(pool,communityCatalog.skill_books.map(toCacheInput),{includeReadme:false});
    const sources=Array.from(caches,([book_id,cache])=>{
      const {url,full_name,description,original_author,stars,ahead_of_pin,latest_release,social_metrics,stale,fetched_at}=cache;
      return {book_id,url,full_name,description,original_author,stars,ahead_of_pin,
        release_tag:latest_release?.tag_name,social_metrics,stale,fetched_at};
    });
    return c.json({sources});
  });
  // Same public book objects as the catalog; avoid downloading all guides for three entry cards.
  app.get('/api/v1/community/preview',async c=>c.json({skill_books:await catalogWithOriginalCache(3)}));
  if(runtime.arEnabled===true&&runtime.arAssetStore)app.route('/api/v1',createPublicArRoutes(pool,runtime.arAssetStore));
  registerPublicMemberCardRoutes(app, featureContext);
  registerPublicMemberProfiles(app, featureContext);
  app.route('/api/v1',createPublicProfileCoverRoutes(pool,runtime.avatarAssetStore));
  app.route('/api/v1',createPublicEventPrizePhotoRoutes(pool,runtime.eventPrizePhotoAssetStore));
  const policyFeatures={wall:runtime.communityDiscoveryEnabled===true,emailCode:Boolean(runtime.emailCodeLogin),agentForum:agentObjectCommunityEnabled};
  app.route('/',createPolicyPageRoutes(origin,policyFeatures));
  app.route('/',createEventPageRoutes(pool,origin,runtime.eventParticipationEnabled===true,Boolean(runtime.eventEmailSender),runtime.communityDiscoveryEnabled===true));
  registerPublicEventMediaRoutes(app, featureContext);
  registerPublicPromotion(app,pool,runtime,origin);
  registerPublicSocialPosts(app,pool,runtime);
  registerPublicSocialPostPage(app,pool,runtime,freedomEnv==='local'||Boolean(runtime.registrationCommunityId()));
  registerPublicWorks(app,pool,runtime);
  registerPublicWorkPage(app,pool,runtime,origin);
  registerPublicMemberServices(app,pool,runtime);
  app.route('/',createEventHighlightPublicRoutes(pool,runtime.publicOrigin,runtime));
  if(runtime.squadOutcomesEnabled===true)app.route('/api/v1/public',createPublicSquadOutcomeRoutes(pool));
  if(runtime.squadOutcomesEnabled===true)app.get('/squad-outcomes/:id',async c=>{
    c.header('Cache-Control','no-store');
    try{return c.html(await publicSquadOutcomeHtml(pool,z.uuid().parse(c.req.param('id')),runtime.publicOrigin,runtime.eventOutcomesEnabled===true));}
    catch(error){if(error instanceof Problem&&error.status===404)return c.html('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>找不到公開成果｜自由工坊</title></head><body><h1>找不到公開成果</h1><p>這份成果尚未公開、已撤下，或目前不再可閱讀。</p><a href="/">返回自由工坊</a></body></html>',404);throw error;}
  });
  if(runtime.eventOutcomesEnabled===true)app.route('/api/v1/public',createPublicEventOutcomeRoutes(pool));
  registerPublicEventParticipationRoutes(app, featureContext);
  app.get('/api/v1/pages/github-activity',async c=>c.json(await pageGitHub.read(c.req.query('page'),c.req.query('refresh')==='1')));
  app.get('/api/v1/pages/github-events',async c=>c.json(await pageGitHubEvents.read()));
  app.route('/api/v1',createGitHubMetricsRoutes(async()=>publicSocial));
  app.route('/api/v1',createPublicAuthorClaimRoutes(pool));
  app.route('/api/v1',createPublicSkillAuthorCardRoutes(pool));
  app.route('/api/v1',createSkillDiscoveryRoutes(pool));
  app.route('/api/v1',createPublicClientConnectionRoutes(pool,origin,authNetwork));
  app.route('/client-api/v1',createClientApiRoutes(pool));
  app.route('/shop-api/v1',createShopMachineRoutes(pool,shopHost));
  app.route('/',createPublicShopRoutes(pool));
  app.route('/',createJournalPublicRoutes(pool,origin));
  app.route('/agent-api/v1',createJournalAgentRoutes(pool,authNetwork));
  app.route('/agent-api/v1',createAgentSkillSubmissionRoutes(pool,origin,authNetwork,runtime));
  app.route('/development-agent/v1',createDevelopmentAgentRoutes(pool,loadSocial,authNetwork));
  registerAuthenticationRoutes(app, featureContext);
  if(lineAvailable(runtime.line))registerLinePublicRoutes(app,featureContext);
  app.route('/',createMaintainerWebhookRoutes(pool,runtime.maintainerWebhookSecret));
  if(runtime.guildLaunchpadEnabled===true)app.route('/',createPublicGuildLaunchpadRoutes(pool));
  if(runtime.guildLaunchpadEnabled===true){
    app.route('/',createPublicModuleRegistryRoutes(pool,origin));
    app.route('/',createPublicHostedStoreRoutes(pool,runtime.publicOrigin,hostedCheckoutOptions(origin,runtime,freedomEnv),{appearance:storeAppearanceOptions(runtime),policies:storePoliciesOptions(runtime),gallery:storeGalleryOptions(runtime),variants:storeVariantsOptions(runtime),categories:storeCategoriesOptions(runtime)}));
    if(storeGalleryInstalled(runtime)&&storePhotosInstalled(runtime))app.route('/',createPublicStoreGalleryRoutes(pool,runtime));
    if(storeAppearanceInstalled(runtime)&&storePhotosInstalled(runtime))app.route('/',createPublicStoreAppearanceMediaRoutes(pool,runtime));
    if(storePhotosInstalled(runtime))app.route('/',createPublicHostedStoreMediaRoutes(pool,runtime));
    if(storePoliciesInstalled(runtime))app.route('/',createPublicStorePoliciesRoutes(pool,runtime));
  }
  for (const path of ['/api/v1/tenants/:tenant_id/storefronts/:instance_id/supply-catalog-photos', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/supply-catalog/:offer_id/photo/:seq', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/distribution-photos/:product_id/photo/:version', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/distribution-photos', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/distribution-photos/*', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/supply-materials/:material_id/content', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/supply-materials/:material_id/versions/:version_id/content', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/partner-materials/:material_id/versions/:version_id/content', '/api/v1/hosted-stores/*', '/api/v1/me/hosted-orders/*', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/orders', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/orders/*']) app.use(path, async (c, next) => {
    try { await next(); } finally { hostedOrderPrivateCache(c); }
  });
  app.route('/',createHostedCheckoutRoutes(pool,origin,runtime,freedomEnv));
  app.route('/',createHostedPaymentRoutes(pool,runtime,freedomEnv,origin));
  if(runtime.commerceSettings?.checkoutEnabled===true)app.use('/api/v1/me/orders',async(c,next)=>{try{await next();}finally{hostedOrderPrivateCache(c);}});
  app.route('/api/v1',createPublicTesterMapRoutes(pool,origin,runtime.registrationCommunityId));
  app.use('/api/v1/*',memberBoundary(pool,origin,(path,method)=>
    onboardingAllowed(path,method,runtime.commerceSettings?.checkoutEnabled===true)||
    Boolean(runtime.emailCodeLogin)&&deferredAllowed(path,method,runtime.eventParticipationEnabled===true)));
  // EC-SPEC-10 §8.3 covers setup and catalog writes as well as order actions.
  // Keep this at composition: fulfilment must not depend on operations settings,
  // and every storefront route (including future sibling settings) shares it.
  for (const path of ['/api/v1/tenants/:tenant_id/storefronts/:instance_id', '/api/v1/tenants/:tenant_id/storefronts/:instance_id/*']) app.use(path, async (c, next) => {
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) requireCondition(runtime.commerceSettings?.quarantine !== true, 503, 'commerce_quarantined', '商務服務暫時停止寫入。');
      await next();
    } finally { hostedOrderPrivateCache(c); }
  });
  app.post('/api/v1/me/account/email-verification/request',async c=>{
    requireCondition(runtime.eventEmailSender,503,'email_verification_unavailable','驗證信郵件服務尚未設定完成。');
    z.object({}).strict().parse(await c.req.json());
    await authRateLimit(pool,'email-verification-network',authNetwork(c),12,3600);
    await authRateLimit(pool,'email-verification-global','global',500,3600);
    return c.json(await requestEmailVerification(pool,c.get('actor'),origin,runtime.eventEmailSender));
  });
  if(runtime.commerceSettings?.checkoutEnabled===true)app.route('/api/v1',createMemberCheckoutOrderRoutes(pool,origin,runtime.tenantListCursors));
  app.route('/api/v1', createHostedOrderRoutes(pool, { discoveryInstalled: runtime.guildLaunchpadEnabled === true, admissionEnabled: runtime.hostedReservationsEnabled === true, cursors: runtime.tenantListCursors }));
  registerMemberSearchRoutes(app, featureContext);
  registerPersonalContentRoutes(app, featureContext);
  registerMemberWorkSharing(app, pool);
  registerNotificationPreferenceRoutes(app, featureContext);
  registerMemberAccountRoutes(app, featureContext);
  if(lineAvailable(runtime.line))registerLineMemberRoutes(app,featureContext);
  registerWorkListRoutes(app, featureContext);
  app.route('/api/v1',createPrivateWorkRoutes(pool));
  registerWorkRoutes(app, featureContext);
  if(runtime.arEnabled===true&&runtime.arAssetStore)app.route('/api/v1',createMemberArRoutes(pool,runtime.arAssetStore));
  app.route('/api/v1',createMemberRoutes(pool));
  app.route('/api/v1',createMemberProfileRoutes(pool,{communityCertificationEnabled:runtime.communityCertificationEnabled===true,socialAchievementsEnabled:runtime.socialAchievementsEnabled===true}));
  app.route('/api/v1',createProfileCoverRoutes(pool,runtime.avatarAssetStore));
  app.route('/api/v1',createEventPrizePhotoRoutes(pool,runtime.eventPrizePhotoAssetStore));
  app.route('/api/v1',createGameUploadRoutes(pool,runtime.gameSourceAssetStore));
  if(runtime.memberReportingEnabled===true)app.route('/api/v1',createMemberReportingRoutes(pool,runtime.messageImageAssetStore));
  if(runtime.communityCertificationEnabled===true)app.route('/api/v1',createCommunityCertificationRoutes(pool));
  if(runtime.socialAchievementsEnabled===true)app.route('/api/v1',createSocialAchievementRoutes(pool));
  app.route('/api/v1',createMemberCommunicationRoutes(pool,runtime,runtime.memberBlockingEnabled===true,commerceOrderNotificationsInstalled(runtime),runtime.socialAchievementsEnabled===true));
  app.route('/api/v1',createCommunityEventRoutes(pool,runtime.eventEmailSender,origin,runtime));
  app.route('/api/v1',createEventMissionRoutes(pool));
  app.route('/api/v1',createTesterMapRoutes(pool));
  registerMemberPromotion(app,pool,runtime);
  registerMemberPublicSocialPosts(app,pool,runtime);
  registerMemberServices(app,pool,runtime);
  app.route('/api/v1',createEventHighlightMemberRoutes(pool,runtime));
  if(runtime.squadOutcomesEnabled===true)app.route('/api/v1',createSquadOutcomeRoutes(pool));
  if(runtime.eventOutcomesEnabled===true)app.route('/api/v1',createEventOutcomeRoutes(pool));
  app.route('/api/v1',createGitHubSocialRoutes(loadSocial));
  app.route('/api/v1',createMemberAuthorClaimRoutes(pool,options.githubSocial?.fetcher??globalThis.fetch,runtime.githubMetricsToken));
  app.route('/api/v1',createDevelopmentAccessRoutes(pool,loadSocial));
  app.route('/api/v1',createGuildWorkspaceRoutes(pool));
  if(runtime.guildLaunchpadEnabled===true)app.route('/api/v1',createGuildLaunchpadRoutes(pool));
  app.route('/api/v1',createRepoMaintainerMemberRoutes(pool));
  app.route('/api/v1',createAvatarRoutes(pool,runtime.avatarAssetStore));
  app.route('/api/v1',createClientConnectionRoutes(pool));
  app.route('/api/v1',createAgentTokenRoutes(pool,{origin,agentPingFetch:runtime.agentPingFetch,agentPingsDisabled:runtime.agentPingsDisabled===true}));
  app.route('/api/v1',createAgentFeedRoutes(pool));
  app.route('/api/v1',createJournalMemberRoutes(pool));
  registerShareAttachments(app, pool, {fetcher: options.githubSocial?.fetcher, get token(){return runtime.githubMetricsToken();}}, runtime.afterResponse);
  app.route('/api/v1',createSkillSubmissionRoutes(pool,origin,runtime.githubMetricsToken,runtime));
  app.route('/api/v1',createPositioningRoutes(pool,{guildLaunchpadEnabled:runtime.guildLaunchpadEnabled===true,communitySearchEnabled:runtime.communitySearchEnabled===true}));
  app.route('/api/v1',createCommerceRoutes(pool));
  app.route('/api/v1',createAgentCommerceRoutes(pool,origin,shopHost));
  app.route('/api/v1',createGuildToolRoutes(pool,origin,runtime.guildToolFetch,runtime.guildToolSigner));
  app.route('/api/v1',createShareRoutes(pool,{origin,communityDiscoveryEnabled:runtime.communityDiscoveryEnabled,fetcher:options.githubSocial?.fetcher,previewFetch:runtime.linkPreviewFetch,get token(){return runtime.githubMetricsToken();},get publicCommunity(){return runtime.registrationCommunityId();}},loadSocial,runtime.afterResponse));
  app.route('/api/v1', createOpenSourceRoutes(pool,runtime.githubMetricsToken,loadSocial));
  app.route('/api/v1',createCoCreationRoutes(pool,options.coCreationGitHub));
  app.route('/api/v1',createBenefitRoutes(pool));
  app.route('/api/v1',createContributionRoleRoutes(pool));
  registerMemberCommerceRoutes(app, featureContext);
  // Unknown machine paths answer JSON 404 before any host serves the browser shell.
  for(const prefix of ['/api/*','/client-api/*','/agent-api/*','/development-agent/*','/shop-api/*'])app.all(prefix,c=>c.json({type:'about:blank',title:'Not found',status:404,code:'not_found',detail:'此版本尚未提供這個 API。'},404));
  return app;
}

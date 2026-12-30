import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import {keyBytes} from '../../../modules/identity-membership/totp.js';
import {createEmailCodeLogin} from '../../../modules/identity-membership/email-code.js';
import {deliverMemberCardCases} from '../../../modules/identity-membership/member-card-cases.js';
import { installWorkerGuildToolSigner, type GuildToolSigningBindings } from './worker-guild-tool-signer.js';
import { workerGuildToolFetch } from './worker-guild-tool-fetch.js';
import { createAgentPingFetch, sweepAgentPings } from '../../../modules/client-connections/agent-pings.js';
import { withSendLimit } from './mail-send-limit.js';
import { refreshDueRepositories } from '../../../modules/shares/repository-cache.js';
import { sharePageCss } from '../../../modules/shares/public-page.js';
import { highlightsCss } from '../../../modules/community/event-highlights-page.js';
import { collaborationCss, developmentCss, developmentShareJs, skillPageCss } from '../../../modules/development/service.js';
import { githubSocialCss } from './generated/runtime-text.js';
import { PUBLIC_REVALIDATION_SCRIPT } from '../../../packages/shared/public-revalidation.js';
import {runContactRetentionWork} from '../../../modules/agent-commerce/operations/contact-retention.js';
import {createStorefrontGalleryLifecycle} from '../../../modules/assets/storefront-gallery.js';
import {createStorefrontAppearanceLifecycle} from '../../../modules/assets/storefront-appearance.js';
import {createSupplyMaterialLifecycle} from '../../../modules/assets/supply-material.js';
import {runDueCommerceWork,runAfterResponseWork} from '../../../modules/agent-commerce/operations/due-work.js';
import {createOrderNotifications} from '../../../modules/agent-commerce/checkout/order-notifications.js';
import {createEcpayQueryTransport,type PaymentQueryTransport} from '../../../modules/agent-commerce/payments/query-transport.js';
import {applyDeferredPaymentEvents} from '../../../modules/agent-commerce/payments/events.js';
import {flushControlEvents} from '../../../modules/agent-commerce/operations/journal/journal.js';
import {createCheckoutPaymentPorts} from '../../../modules/agent-commerce/payments/attempts.js';
import {createPaymentMethodsPort} from '../../../modules/agent-commerce/payments/offline/methods.js';
import {createR2EffectJournal} from '../../../modules/agent-commerce/operations/journal/r2.js';
import {createEcpayPaymentGateway} from '../../../modules/agent-commerce/payments/gateway.js';
import {CommerceCredentialKeyring} from '../../../modules/agent-commerce/payments/credentials.js';
import {createStoreAdmissionPort,providerEnvironment} from '../../../modules/agent-commerce/operations/admissions.js';
import {createShippingQuotePort} from '../../../modules/agent-commerce/fulfilment/quote/index.js';
import {readCommerceSettings,readCommerceDropShipEnabled,readCommerceOrderNotificationsEnabled,readCommerceSelfShipEnabled,readCommerceContactRetention,type CommerceContactRetention,type CommerceSettings} from '../../../modules/agent-commerce/operations/runtime-settings.js';
import {sweepCommerceOutboundEmails} from '../../../modules/agent-commerce/operations/notifications/delivery.js';
import {createWorkerEmailSender} from '../../../modules/agent-commerce/operations/notifications/email-port.js';
import {commerceEmailOutbox} from '../../../modules/agent-commerce/operations/notifications/outbox.js';
import {sweepDueCheckoutHolds} from '../../../modules/agent-commerce/checkout/settlement.js';
import {createStorefrontProductPhotoLifecycle} from '../../../modules/assets/storefront-product-photo.js';
import { createTenantListCursorCodec } from '../../../packages/shared/tenant-list-cursor.js';
import { installWorkerGuideAssets } from '../../../packages/public-guide-assets/worker.js';
import type { GuideR2Binding } from '../../../packages/public-guide-assets/r2.js';
import {createEventHighlightAssetService,resolveEventHighlightUploadPolicy} from '../../../modules/assets/event-highlight.js';
import {createSocialThumbnailAssetService,resolveSocialThumbnailUploadPolicy} from '../../../modules/assets/social-thumbnail.js';
import {createSkillImageAssetService} from '../../../modules/assets/skill-image.js';
import type { ExecutionContext, Hyperdrive, ImagesBinding as OfficialImagesBinding, R2Bucket } from '@cloudflare/workers-types';
import type { Context, Hono } from 'hono';
import { parseAccept } from 'hono/utils/accept';
import { isIP } from 'node:net';
import type { Pool } from 'pg';
import { createRequestPool } from '../../../packages/db/index.js';
import { createR2ObjectStore, type AssetR2Binding } from '../../../packages/asset-storage/r2.js';
import { Problem } from '../../../packages/shared/problem.js';
import { createUnavailableImageProcessor, runWithImageProcessor } from '../../../packages/shared/image-runtime.js';
import { createCloudflareImageProcessor, type ImagesBinding } from '../../../packages/shared/image-cloudflare.js';
import { createAdminAccessVerifier, type AdminAccessVerifier } from '../../../modules/platform-admin/access.js';
import { assertOriginAllowed, resolveFreedomEnv, type FreedomEnv } from './env.js';
import { sitemapUnavailable } from './routes/public-index.js';
import { createPlatformApp, isMemberCardPage, platformResponseHeaders } from './platform-app.js';
import { readSessionCookie } from './session-cookie.js';
import { assertDatabaseReady, ReadinessError } from './readiness.js';
import { isFastPathBuildAsset, publicAssetCacheControl } from './static-assets.js';
import { SHARED_NETWORK_KEY, type PlatformRuntime } from './runtime.js';
import { commerceCheckoutQueryDeps } from './routes/hosted-checkout.js';
import { GITHUB_SYNC_REQUEST_BUDGET, syncGitHubRepositories } from '../../../modules/community/github-sync.js';
import {refreshGuildDiscoveryReports} from '../../../modules/community/guild-discovery.js';
import {pruneExpiredAuthRecords} from '../../../modules/identity-membership/auth-pruning.js';
import {processEventWaitlist,processEventNotices} from '../../../modules/community/event-waitlist.js';
import {processEventReminders} from '../../../modules/community/event-reminders.js';
import {createEventVideoAssetService,resolveEventVideoUploadPolicy} from '../../../modules/assets/event-video.js';
import {createEventBannerAssetService,resolveEventBannerUploadPolicy} from '../../../modules/assets/event-banner.js';
import {createServiceCoverAssetService,resolveServiceCoverUploadPolicy} from '../../../modules/assets/media-domain.js';
import {createMessageImageAssetService} from '../../../modules/assets/message-image.js';
import { workerPrivateAiPorts,type WorkerPrivateAiBindings } from './worker-private-ai.js';
import {guildReviewerFromBindings,type GuildReviewBindings} from './guild-review.js';
import {sweepDueOperations} from '../../../modules/module-registry/operations.js';
import { workerPreviewFetch } from './worker-preview-fetch.js';

/**
 * Cloudflare Worker adapter. Bindings contract (see wrangler.jsonc):
 * - HYPERDRIVE: the single Hyperdrive binding for all platform data. It MUST be a
 *   configuration created with caching disabled (`--caching-disabled`), because
 *   sessions, CSRF, rate limits and grants are read-your-writes. Nothing in this
 *   code or its config can disable provider caching; the infrastructure owner
 *   creates and preflights it.
 * - ASSETS: the built browser app (apps/portal-web/dist), with run_worker_first.
 * - IMAGES (optional): Cloudflare Images binding that decodes and re-encodes uploads.
 *   Without it only image mutations answer 503; everything else keeps working.
 * - MEDIA (optional): private native R2 binding for asset-backed avatars. Absence
 *   never enables a legacy fallback or GC; legacy avatars keep their current path.
 * Secrets arrive as bindings and are passed through explicit host options.
 * This adapter never reads or writes process.env.
 */
export interface WorkerEnv extends GuildReviewBindings,WorkerPrivateAiBindings,GuildToolSigningBindings {
  COMMERCE_CREDENTIAL_KEYS?:string;
  FREEDOM_COMMERCE_CHECKOUT_ENABLED?:string;
  FREEDOM_COMMERCE_SELF_SHIP_ENABLED?:string;
  FREEDOM_COMMERCE_CONTACT_RETENTION?:string;
  FREEDOM_COMMERCE_DROP_SHIP_ENABLED?:string;
  FREEDOM_COMMERCE_ORDER_NOTIFICATIONS_ENABLED?:string;
  FREEDOM_COMMERCE_CONSOLE_ENABLED?:string;
  FREEDOM_COMMERCE_EMAIL_ENABLED?:string;
  FREEDOM_COMMERCE_QUARANTINE?:string;
  FREEDOM_COMMERCE_PROVIDER_PROFILES?:string;
  COMMERCE_JOURNAL?:Pick<R2Bucket,'put'|'get'>;
  /** Explicit cover composition; native MEDIA alone grants no persistence. */
  FREEDOM_SERVICE_COVER_ENABLED?: string;
  /** Explicit banner composition; canonical community policy remains required. */
  FREEDOM_EVENT_BANNER_ENABLED?: string;
  FREEDOM_EVENT_VIDEO_ENABLED?: string;
  FREEDOM_SKILL_IMAGE_ENABLED?: string;
  /** Direct-message images (#230). Default off; the canonical media policy row must also be enabled. */
  FREEDOM_MESSAGE_IMAGE_ENABLED?: string;
  FREEDOM_SOCIAL_THUMBNAIL_ENABLED?: string;
  FREEDOM_EVENT_HIGHLIGHT_ENABLED?: string;
  HYPERDRIVE: { readonly connectionString: string };
  ASSETS: { fetch(request: Request): Promise<Response> };
  IMAGES?: ImagesBinding;
  MEDIA?: AssetR2Binding;
  /** Separate private-origin bucket, read-only purpose-specific public asset path. */
  GUIDE_STATIC?: GuideR2Binding;
  FREEDOM_PUBLIC_GUIDE_ENABLED?: string;
  EMAIL?: {send(message:{to:string;from:string;subject:string;text:string;replyTo?:string}):Promise<{messageId:string}>};
  FREEDOM_SHOP_KEY_POLICY?: 'legacy-compatible'|'purpose-bound-only';
  FREEDOM_GUILD_LAUNCHPAD_ENABLED?: string;
  FREEDOM_AGENT_PINGS_DISABLED?: string;
  FREEDOM_HOSTED_RESERVATIONS_ENABLED?: string;
  FREEDOM_SUPPLIER_CONSOLE_ENABLED?: string;
  FREEDOM_SUPPLY_MATERIAL_MEDIA_ENABLED?: string;
  FREEDOM_SUPPLY_MATERIAL_UPLOADS_ENABLED?: string;
  FREEDOM_DISTRIBUTION_PHOTOS_ENABLED?: string;
  FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED?: string;
  FREEDOM_STORE_APPEARANCE_ENABLED?: string;
  FREEDOM_STORE_POLICIES_ENABLED?: string;
  FREEDOM_STORE_CATEGORIES_ENABLED?: string;
  FREEDOM_STORE_VARIANTS_ENABLED?: string;
  FREEDOM_STORE_GALLERY_ENABLED?: string;
  FREEDOM_HOSTED_STORE_PHOTOS_ENABLED?: string;
  FREEDOM_HOSTED_STORE_PHOTO_UPLOADS_ENABLED?: string;
  /** Dedicated secret: canonical base64url encoding of 32 random bytes, unique per environment. */
  FREEDOM_TENANT_CURSOR_SIGNING_KEY?: string;
  FREEDOM_COMMUNITY_DISCOVERY_ENABLED?: string;
  FREEDOM_MEMBER_BLOCKING_ENABLED?: string;
  FREEDOM_MEMBER_REPORTING_ENABLED?: string;
  FREEDOM_SOCIAL_ACHIEVEMENTS_ENABLED?: string;
  FREEDOM_COMMUNITY_SEARCH_ENABLED?: string;
  FREEDOM_AR_ENABLED?:string;
  FREEDOM_SHORT_VIDEOS_ENABLED?:string;
  FREEDOM_COMMUNITY_RELATIONS_ENABLED?: string;
  FREEDOM_PERSONAL_CONTENT_ENABLED?: string;
  FREEDOM_SQUAD_OUTCOMES_ENABLED?: string;
  FREEDOM_EVENT_OUTCOMES_ENABLED?: string;
  FREEDOM_FIRST_PARTICIPATION_ENABLED?: string;
  FREEDOM_NOTIFICATION_PREFERENCES_ENABLED?: string;
  FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED?: string;
  FREEDOM_EVENT_PARTICIPATION_ENABLED?: string;
  FREEDOM_PARTICIPATION_METRICS_ENABLED?: string;
  FREEDOM_COMMUNITY_CERTIFICATION_ENABLED?: string;
  FREEDOM_SKILL_BOOK_STAR_GATE_ENABLED?: string;
  FREEDOM_ENV?: string;
  APP_ORIGIN?: string;
  /** Git commit deployed, 40 lowercase hex; required outside local. */
  FREEDOM_RELEASE_SHA?: string;
  FREEDOM_DATABASE_NAME?: string;
  FREEDOM_REGISTRATION_COMMUNITY_ID?: string;
  /** "true" only on deployed staging/public custom domains; rejected in local. */
  FREEDOM_TRUST_CF_CONNECTING_IP?: string;
  FREEDOM_ADMIN_ACCESS_ISSUER?: string;
  FREEDOM_ADMIN_ACCESS_AUD?: string;
  FREEDOM_ADMIN_CSRF_SECRET?: string;
  GITHUB_SOCIAL_TOKEN_KEY?: string;
  TOTP_ENCRYPTION_KEY?: string;
  FREEDOM_LINE_ENABLED?: string;
  LINE_LOGIN_CHANNEL_ID?: string;
  LINE_LIFF_ID?: string;
  LINE_MESSAGING_CHANNEL_SECRET?: string;
  LINE_MESSAGING_CHANNEL_ACCESS_TOKEN?: string;
  FREEDOM_GOOGLE_LOGIN_ENABLED?: string;
  GOOGLE_LOGIN_CLIENT_ID?: string;
  GOOGLE_LOGIN_CLIENT_SECRET?: string;
  /** Optional read-only GitHub token: Workers share egress IPs, so anonymous GitHub quota is gone. */
  GITHUB_METRICS_TOKEN?: string;
  /** Optional. Without it only POST /api/v1/maintainer/github/webhook answers 503. */
  GITHUB_MAINTAINER_WEBHOOK_SECRET?: string;
  FREEDOM_EMAIL_CODE_LOGIN_ENABLED?: string;
  FREEDOM_PASSWORD_RESET_EMAIL_ENABLED?: string;
}
export type WorkerContext = { waitUntil(promise: Promise<unknown>): void; passThroughOnException?(): void };
// Compile-time proof that the official binding types satisfy these structural ones.
type Satisfies<T extends true> = T;
export type OfficialBindingsFit = Satisfies<Hyperdrive extends WorkerEnv['HYPERDRIVE'] ? ExecutionContext extends WorkerContext ? true : false : false>;
// workers-types declares its own ReadableStream, which never unifies with the Node lib
// stream in this compilation, so only the Images method names are checked here.
export type OfficialImagesFit = Satisfies<keyof ImagesBinding extends keyof OfficialImagesBinding ? true : false>;
export type WorkerConfig = { freedomEnv: FreedomEnv; origin: string; release: string | null; trustConnectingIp: boolean;commerceSettings?:CommerceSettings;commerceCredentialKeyring?:CommerceCredentialKeyring|null;commerceProviderEnvironment?:'sandbox'|'live' };

const RELEASE = /^[0-9a-f]{40}$/;
/** Validates bindings without I/O. Errors never echo binding values. */
export function readWorkerConfig(env: WorkerEnv): WorkerConfig {
  const commerceSettings=readCommerceSettings(env);
  const ecpayListed=commerceSettings.providerProfiles.some(profile=>profile.startsWith('ecpay.'));
  let commerceCredentialKeyring:CommerceCredentialKeyring|null;
  try{commerceCredentialKeyring=CommerceCredentialKeyring.parse(env.COMMERCE_CREDENTIAL_KEYS);}
  catch{throw new ReadinessError(ecpayListed?'commerce_profiles_require_keyring':'Commerce credential keyring configuration is invalid.');}
  if(ecpayListed){
    if(!commerceCredentialKeyring)throw new ReadinessError('commerce_profiles_require_keyring');
    if(typeof env.COMMERCE_JOURNAL?.put!=='function'||typeof env.COMMERCE_JOURNAL?.get!=='function')throw new ReadinessError('commerce_profiles_require_journal');
  }
  if(commerceSettings.emailEnabled){
    if(typeof env.EMAIL?.send!=='function')throw new ReadinessError('commerce_email_binding_required');
    if(typeof env.COMMERCE_JOURNAL?.put!=='function'||typeof env.COMMERCE_JOURNAL?.get!=='function')throw new ReadinessError('commerce_journal_binding_required');
  }
  if (typeof env.FREEDOM_ENV !== 'string' || !env.FREEDOM_ENV.trim()) throw new ReadinessError('FREEDOM_ENV binding is required.');
  let freedomEnv: FreedomEnv;
  try { freedomEnv = resolveFreedomEnv(env.FREEDOM_ENV); } catch { throw new ReadinessError('FREEDOM_ENV binding is invalid.'); }
  if(env.FREEDOM_SHOP_KEY_POLICY!==undefined&&!['legacy-compatible','purpose-bound-only'].includes(env.FREEDOM_SHOP_KEY_POLICY))throw new ReadinessError('FREEDOM_SHOP_KEY_POLICY is invalid.');
  const origin = env.APP_ORIGIN ?? '';
  try { assertOriginAllowed(freedomEnv, origin); } catch { throw new ReadinessError('APP_ORIGIN binding is invalid for this environment.'); }
  const release = env.FREEDOM_RELEASE_SHA || null;
  if (release !== null && !RELEASE.test(release)) throw new ReadinessError('FREEDOM_RELEASE_SHA must be a full commit SHA.');
  if (freedomEnv !== 'local' && release === null) throw new ReadinessError('FREEDOM_RELEASE_SHA is required outside local.');
  const trustConnectingIp = env.FREEDOM_TRUST_CF_CONNECTING_IP === 'true';
  if (env.FREEDOM_TRUST_CF_CONNECTING_IP !== undefined && !['true', 'false'].includes(env.FREEDOM_TRUST_CF_CONNECTING_IP)) throw new ReadinessError('FREEDOM_TRUST_CF_CONNECTING_IP must be true or false.');
  if (trustConnectingIp && freedomEnv === 'local') throw new ReadinessError('Local Workers never trust client address headers.');
  if (typeof env.HYPERDRIVE?.connectionString !== 'string' || !env.HYPERDRIVE.connectionString) throw new ReadinessError('HYPERDRIVE binding is required.');
  if (typeof env.ASSETS?.fetch !== 'function') throw new ReadinessError('ASSETS binding is required.');
  if(env.FREEDOM_EMAIL_CODE_LOGIN_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_EMAIL_CODE_LOGIN_ENABLED))throw new ReadinessError('Email code login flag must be true or false.');
  if(env.FREEDOM_EMAIL_CODE_LOGIN_ENABLED==='true'){
    try {
      if(env.FREEDOM_PASSWORD_RESET_EMAIL_ENABLED!=='true'||typeof env.EMAIL?.send!=='function')throw new Error();
      keyBytes(env.TOTP_ENCRYPTION_KEY);
    } catch {throw new ReadinessError('email_code_login_unavailable');}
  }
  if (env.FREEDOM_PASSWORD_RESET_EMAIL_ENABLED !== undefined && !['true','false'].includes(env.FREEDOM_PASSWORD_RESET_EMAIL_ENABLED)) throw new ReadinessError('FREEDOM_PASSWORD_RESET_EMAIL_ENABLED must be true or false.');
  if (env.FREEDOM_PASSWORD_RESET_EMAIL_ENABLED === 'true' && typeof env.EMAIL?.send !== 'function') throw new ReadinessError('EMAIL binding is required when password recovery is enabled.');
  for(const flag of [env.FREEDOM_SQUAD_OUTCOMES_ENABLED,env.FREEDOM_EVENT_OUTCOMES_ENABLED]){
    if(flag!==undefined&&!['true','false'].includes(flag))throw new ReadinessError('Outcome publication flag must be true or false.');
  }
  if(env.FREEDOM_EVENT_OUTCOMES_ENABLED==='true'&&env.FREEDOM_SQUAD_OUTCOMES_ENABLED!=='true')throw new ReadinessError('Event outcomes require squad outcomes to expose all canonical sources.');
  if(env.FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED))throw new ReadinessError('FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED must be true or false');
  if(env.FREEDOM_EVENT_PARTICIPATION_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_EVENT_PARTICIPATION_ENABLED))throw new ReadinessError('FREEDOM_EVENT_PARTICIPATION_ENABLED must be true or false.');
  if(env.FREEDOM_EVENT_PARTICIPATION_ENABLED==='true'&&typeof env.EMAIL?.send!=='function')throw new ReadinessError('EMAIL binding is required when event participation is enabled.');
  if(env.FREEDOM_NOTIFICATION_PREFERENCES_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_NOTIFICATION_PREFERENCES_ENABLED))throw new ReadinessError('FREEDOM_NOTIFICATION_PREFERENCES_ENABLED must be true or false.');
  if(env.FREEDOM_AR_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_AR_ENABLED))throw new ReadinessError('AR flag must be true or false.');
  if(env.FREEDOM_AR_ENABLED==='true'&&!env.MEDIA)throw new ReadinessError('AR requires MEDIA storage.');
  if(env.FREEDOM_SHORT_VIDEOS_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_SHORT_VIDEOS_ENABLED))throw new ReadinessError('Short video flag must be true or false.');
  if(env.FREEDOM_FIRST_PARTICIPATION_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_FIRST_PARTICIPATION_ENABLED))throw new ReadinessError('First participation flag must be true or false.');
  if(env.FREEDOM_FIRST_PARTICIPATION_ENABLED==='true'&&env.FREEDOM_PERSONAL_CONTENT_ENABLED!=='true')throw new ReadinessError('First participation requires personal content.');
  if(env.FREEDOM_COMMUNITY_CERTIFICATION_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_COMMUNITY_CERTIFICATION_ENABLED))throw new ReadinessError('Community certification flag must be true or false.');
  if(env.FREEDOM_PARTICIPATION_METRICS_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_PARTICIPATION_METRICS_ENABLED))throw new ReadinessError('Participation metrics flag must be true or false.');
  for(const flag of [env.FREEDOM_SERVICE_COVER_ENABLED,env.FREEDOM_EVENT_BANNER_ENABLED,env.FREEDOM_SKILL_IMAGE_ENABLED,env.FREEDOM_SOCIAL_THUMBNAIL_ENABLED,env.FREEDOM_EVENT_HIGHLIGHT_ENABLED,env.FREEDOM_MESSAGE_IMAGE_ENABLED]){
    if(flag!==undefined&&!['true','false'].includes(flag))throw new ReadinessError('Media installation flag must be true or false.');
    if(flag==='true'&&(['get','put','head','delete'].some(method=>typeof (env.MEDIA as unknown as Record<string,unknown>|undefined)?.[method]!=='function')||typeof env.IMAGES?.info!=='function'||typeof env.IMAGES?.input!=='function'))throw new ReadinessError('MEDIA and IMAGES are required for enabled image lifecycle.');
  }
  if(env.FREEDOM_SUPPLIER_CONSOLE_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_SUPPLIER_CONSOLE_ENABLED))throw new ReadinessError('Supplier console flag must be true or false.');
  if(env.FREEDOM_SUPPLIER_CONSOLE_ENABLED==='true'&&env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true')throw new ReadinessError('Supplier console requires guild launchpad.');
  for(const flag of [env.FREEDOM_HOSTED_STORE_PHOTOS_ENABLED,env.FREEDOM_HOSTED_STORE_PHOTO_UPLOADS_ENABLED])if(flag!==undefined&&!['true','false'].includes(flag))throw new ReadinessError('Store photo flags must be true or false.');
  if(env.FREEDOM_HOSTED_STORE_PHOTOS_ENABLED==='true'&&(env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true'||['get','put','head','delete'].some(method=>typeof (env.MEDIA as unknown as Record<string,unknown>|undefined)?.[method]!=='function')))throw new ReadinessError('Hosted store photos require guild launchpad and MEDIA.');
  if(env.FREEDOM_HOSTED_STORE_PHOTO_UPLOADS_ENABLED==='true'&&(env.FREEDOM_HOSTED_STORE_PHOTOS_ENABLED!=='true'||typeof env.IMAGES?.info!=='function'||typeof env.IMAGES?.input!=='function'))throw new ReadinessError('Store photo uploads require installed photos and IMAGES.');
  for(const flag of [env.FREEDOM_SUPPLY_MATERIAL_MEDIA_ENABLED,env.FREEDOM_SUPPLY_MATERIAL_UPLOADS_ENABLED,env.FREEDOM_DISTRIBUTION_PHOTOS_ENABLED,env.FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED])if(flag!==undefined&&!['true','false'].includes(flag))throw new ReadinessError('Supply material flags must be true or false.');
  if(env.FREEDOM_STORE_APPEARANCE_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_STORE_APPEARANCE_ENABLED))throw new ReadinessError('Store appearance flag must be true or false.');
  if(env.FREEDOM_STORE_APPEARANCE_ENABLED==='true'&&env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true')throw new ReadinessError('Store appearance requires guild launchpad.');
  if(env.FREEDOM_STORE_GALLERY_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_STORE_GALLERY_ENABLED))throw new ReadinessError('Store gallery flag must be true or false.');
  if(env.FREEDOM_STORE_GALLERY_ENABLED==='true'&&env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true')throw new ReadinessError('Store gallery requires guild launchpad.');
  if(env.FREEDOM_STORE_POLICIES_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_STORE_POLICIES_ENABLED))throw new ReadinessError('Store policies flag must be true or false.');
  if(env.FREEDOM_STORE_POLICIES_ENABLED==='true'&&env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true')throw new ReadinessError('Store policies requires guild launchpad.');
  if(env.FREEDOM_STORE_CATEGORIES_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_STORE_CATEGORIES_ENABLED))throw new ReadinessError('Store categories flag must be true or false.');
  if(env.FREEDOM_STORE_VARIANTS_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_STORE_VARIANTS_ENABLED))throw new ReadinessError('Store variants flag must be true or false.');
  if(env.FREEDOM_STORE_CATEGORIES_ENABLED==='true'&&env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true')throw new ReadinessError('Store categories requires guild launchpad.');
  if(env.FREEDOM_STORE_VARIANTS_ENABLED==='true'&&env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true')throw new ReadinessError('Store variants requires guild launchpad.');
  if(env.FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED==='true'&&(env.FREEDOM_GUILD_LAUNCHPAD_ENABLED!=='true'||env.FREEDOM_SUPPLIER_CONSOLE_ENABLED!=='true'||env.FREEDOM_HOSTED_STORE_PHOTOS_ENABLED!=='true'))throw new ReadinessError('Supply offer photos require guild launchpad, supplier console and hosted store photos.');
  if(env.FREEDOM_SUPPLY_MATERIAL_MEDIA_ENABLED==='true'&&(env.FREEDOM_SUPPLIER_CONSOLE_ENABLED!=='true'||['get','put','head','delete'].some(method=>typeof (env.MEDIA as unknown as Record<string,unknown>|undefined)?.[method]!=='function')))throw new ReadinessError('Supply material media requires supplier console and MEDIA.');
  if(env.FREEDOM_SUPPLY_MATERIAL_UPLOADS_ENABLED==='true'&&(env.FREEDOM_SUPPLY_MATERIAL_MEDIA_ENABLED!=='true'||typeof env.IMAGES?.info!=='function'||typeof env.IMAGES?.input!=='function'))throw new ReadinessError('Supply material uploads require installed media and IMAGES.');
  if(env.FREEDOM_EVENT_VIDEO_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_EVENT_VIDEO_ENABLED))throw new ReadinessError('Video installation flag must be true or false.');
  if(env.FREEDOM_EVENT_VIDEO_ENABLED==='true'&&(['get','put','head','delete'].some(method=>typeof (env.MEDIA as unknown as Record<string,unknown>|undefined)?.[method]!=='function')))throw new ReadinessError('MEDIA is required for enabled video lifecycle.');
  if(env.FREEDOM_PUBLIC_GUIDE_ENABLED!==undefined&&!['true','false'].includes(env.FREEDOM_PUBLIC_GUIDE_ENABLED))throw new ReadinessError('Guide release flag must be true or false.');
  if(env.GUIDE_STATIC&&env.GUIDE_STATIC===env.MEDIA)throw new ReadinessError('Guide assets require a separate purpose binding.');
  if(env.FREEDOM_PUBLIC_GUIDE_ENABLED==='true'&&typeof env.GUIDE_STATIC?.get!=='function')throw new ReadinessError('GUIDE_STATIC is required for public guide assets.');
  return { freedomEnv, origin, release, trustConnectingIp,commerceSettings,commerceCredentialKeyring,commerceProviderEnvironment:providerEnvironment(freedomEnv) };
}

/**
 * Rate-limit key for an address that already passed `isIP`. IPv6 collapses to its /64,
 * since one subscriber usually holds the whole prefix; only a true IPv4-mapped address
 * (::ffff:a.b.c.d, first 80 bits zero) keeps its IPv4 budget, so a host inside some /64
 * cannot mint IPv4 keys by choosing its last 32 bits.
 */
export function rateLimitNetworkKey(address: string): string {
  if (isIP(address) === 4) return address;
  const bare = address.split('%')[0].toLowerCase();
  // A trailing dotted quad is the last two hextets written in decimal.
  const quad = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  const hex = quad ? `${bare.slice(0, -quad[0].length)}${((+quad[1] << 8) | +quad[2]).toString(16)}:${((+quad[3] << 8) | +quad[4]).toString(16)}` : bare;
  const [left, right] = hex.includes('::') ? hex.split('::') : [hex, undefined];
  const l = left ? left.split(':') : [], r = right ? right.split(':') : [];
  const hextets = right === undefined ? l : [...l, ...Array(8 - l.length - r.length).fill('0'), ...r];
  if (hextets.length !== 8) return address;
  const words = hextets.map(h => parseInt(h, 16));
  // ::ffff:0:0/96 in either notation is an IPv4 client.
  if (words.slice(0, 5).every(w => w === 0) && words[5] === 0xffff) return [words[6] >> 8, words[6] & 255, words[7] >> 8, words[7] & 255].join('.');
  return `${words.slice(0, 4).map(w => w.toString(16)).join(':')}::/64`;
}

/**
 * Cloudflare's edge sets CF-Connecting-IP on requests to a custom domain, replacing
 * any client-supplied value. workerd, `wrangler dev` and Miniflare pass inbound
 * headers through and fabricate `request.cf`, so neither the header nor `cf` proves
 * an edge request. The header is therefore used only when the deployment opted in
 * (non-local env, explicit binding), the request carries `cf`, and the worker
 * already required Host to equal the configured custom-domain origin. Otherwise
 * every client shares one conservative key. X-Forwarded-For is never read.
 * Keep the full address for existing non-limiter consumers such as promotion scoring.
 */
export function cloudflareSourceNetwork(trustConnectingIp: boolean) {
  return (c: Context): string => {
    if (!trustConnectingIp || !(c.req.raw as Request & { cf?: unknown }).cf) return SHARED_NETWORK_KEY;
    const address = c.req.header('CF-Connecting-IP')?.trim() ?? '';
    return isIP(address) ? address : SHARED_NETWORK_KEY;
  };
}

/** Group only request budgets; never replace the visitor identity with a prefix. */
export function cloudflareRateLimitNetwork(trustConnectingIp: boolean) {
  const sourceNetwork = cloudflareSourceNetwork(trustConnectingIp);
  return (c: Context): string => {
    const address = sourceNetwork(c);
    return isIP(address) ? rateLimitNetworkKey(address) : SHARED_NETWORK_KEY;
  };
}

/** Built from this request's bindings; missing or invalid settings fail closed. */
export function workerAdminVerifier(env: WorkerEnv): AdminAccessVerifier {
  const issuer = env.FREEDOM_ADMIN_ACCESS_ISSUER ?? '', audience = env.FREEDOM_ADMIN_ACCESS_AUD ?? '', csrfSecret = env.FREEDOM_ADMIN_CSRF_SECRET ?? '';
  const unavailable: AdminAccessVerifier = async () => { throw new Problem(503, 'admin_not_configured', '管理員登入尚未設定完成。'); };
  if (!issuer || !audience || csrfSecret.length < 32) return unavailable;
  try { return createAdminAccessVerifier({ issuer, audience, csrfSecret }); } catch { return unavailable; }
}

const limitedPlatformEmailSender=(binding:NonNullable<WorkerEnv['EMAIL']>)=>withSendLimit(async(to:string,subject:string,text:string)=>{
  await binding.send({to,from:'no-reply@mail.freetwai.com',subject,text});
});
const limitedCommerceEmailSender=(binding:NonNullable<WorkerEnv['EMAIL']>)=>{
  const raw=createWorkerEmailSender(binding);
  return {send:withSendLimit(raw.send.bind(raw))};
};

export function workerRuntime(env: WorkerEnv, config: WorkerConfig,options:{queryTransport?:PaymentQueryTransport}={}): PlatformRuntime {
  const settings=config.commerceSettings??readCommerceSettings(env),environment=providerEnvironment(config.freedomEnv),admission=createStoreAdmissionPort(environment,settings.providerProfiles);
  const queryTransport=options.queryTransport??createEcpayQueryTransport();
  const ecpayListed=settings.providerProfiles.some(profile=>profile.startsWith('ecpay.'));
  const journal=(ecpayListed||settings.emailEnabled)&&env.COMMERCE_JOURNAL?createR2EffectJournal(config.freedomEnv,env.COMMERCE_JOURNAL):undefined;
  const payments=ecpayListed&&journal?{gateway:createEcpayPaymentGateway(environment,config.origin),journal,profiles:settings.providerProfiles}:undefined;
  const cardPorts=payments?createCheckoutPaymentPorts({environment,admission,settings,...payments,keyring:config.commerceCredentialKeyring??null},commerceCheckoutQueryDeps({transport:queryTransport,keyring:config.commerceCredentialKeyring??null,freedomEnv:config.freedomEnv,quarantine:settings.quarantine,emailEnabled:settings.emailEnabled})):undefined;
  const paymentMethods=settings.providerProfiles.length?createPaymentMethodsPort({environment,profiles:settings.providerProfiles,card:cardPorts?.payment}):undefined;
  const emailSender=settings.emailEnabled&&env.EMAIL?limitedCommerceEmailSender(env.EMAIL):undefined;
  const community = env.FREEDOM_REGISTRATION_COMMUNITY_ID || undefined, tokenKey = env.GITHUB_SOCIAL_TOKEN_KEY || undefined;
  const metricsToken = env.GITHUB_METRICS_TOKEN || undefined;
  const maintainerWebhookSecret = env.GITHUB_MAINTAINER_WEBHOOK_SECRET || undefined;
  let avatarAssetStore: PlatformRuntime['avatarAssetStore'];
  // Optional storage failure is scoped to asset operations, not login/health.
  // The adapter captures only this environment’s binding. App ports cannot delete objects.
  const platformMail=env.EMAIL?limitedPlatformEmailSender(env.EMAIL):undefined;
  try { if (env.MEDIA) avatarAssetStore = createR2ObjectStore(env.MEDIA); } catch { /* unavailable, no binding diagnostics */ }
  return {
    avatarAssetStore,
    shortVideosEnabled:env.FREEDOM_SHORT_VIDEOS_ENABLED==='true',
    arEnabled:env.FREEDOM_AR_ENABLED==='true',arAssetStore:env.FREEDOM_AR_ENABLED==='true'?avatarAssetStore:undefined,
    shopKeyPolicy:env.FREEDOM_SHOP_KEY_POLICY,
    registrationCommunityId: () => community,
    githubTokenKey: () => tokenKey,
    totpEncryptionKey: () => env.TOTP_ENCRYPTION_KEY,
    line:env.FREEDOM_LINE_ENABLED==='true'&&env.LINE_LOGIN_CHANNEL_ID&&env.LINE_LIFF_ID?{channelId:env.LINE_LOGIN_CHANNEL_ID,liffId:env.LINE_LIFF_ID,channelSecret:env.LINE_MESSAGING_CHANNEL_SECRET,accessToken:env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN}:undefined,
    googleLogin:env.FREEDOM_GOOGLE_LOGIN_ENABLED==='true'&&env.GOOGLE_LOGIN_CLIENT_ID&&env.GOOGLE_LOGIN_CLIENT_SECRET?{enabled:true,clientId:env.GOOGLE_LOGIN_CLIENT_ID,clientSecret:env.GOOGLE_LOGIN_CLIENT_SECRET}:undefined,
    githubMetricsToken: () => metricsToken,
    maintainerWebhookSecret: () => maintainerWebhookSecret,
    // Keep the Access verifier's remote key cache and pending fetch request-local.
    adminVerifier: request => workerAdminVerifier(env)(request),
    sourceNetwork: cloudflareSourceNetwork(config.trustConnectingIp),
    rateLimitNetwork: cloudflareRateLimitNetwork(config.trustConnectingIp),
    allowedHosts: new Set([new URL(config.origin).hostname]),
    // Every Worker links, canonicalizes and documents its own configured origin;
    // only the existing Node deployments keep the live-site default.
    publicOrigin: config.origin,
    guildReviewer: guildReviewerFromBindings(env),
    passwordEmailSender:env.FREEDOM_PASSWORD_RESET_EMAIL_ENABLED==='true'&&platformMail
      ?(to,url)=>platformMail(to,'自由工坊：重設密碼',`有人申請重設自由工坊帳號的密碼。\n\n請在 30 分鐘內開啟以下連結：\n${url}\n\n若不是你提出申請，請忽略此信。`)
      :undefined,
    eventEmailSender:platformMail,
    emailCodeLogin:env.FREEDOM_EMAIL_CODE_LOGIN_ENABLED==='true'?createEmailCodeLogin(platformMail,env.TOTP_ENCRYPTION_KEY):undefined,
    health: { runtime: 'cloudflare-workers', release_sha: config.release },
    linkPreviewFetch: workerPreviewFetch,
    guildToolFetch: workerGuildToolFetch,
    agentPingFetch: createAgentPingFetch(globalThis.fetch, config.origin),
    agentObjectCommunityEnabled: env.FREEDOM_AGENT_OBJECT_COMMUNITY_ENABLED === 'true',
    agentPingsDisabled: env.FREEDOM_AGENT_PINGS_DISABLED === 'true',
    moduleProviders: undefined,
    guildLaunchpadEnabled: env.FREEDOM_GUILD_LAUNCHPAD_ENABLED === 'true',
    commerceQueryTransport:queryTransport,commercePayments:payments,commerceJournal:journal,commerceEmailSender:emailSender,commerceSettings:settings,commerceOrderNotificationsEnabled:readCommerceOrderNotificationsEnabled(env),commerceSelfShipEnabled:readCommerceSelfShipEnabled(env),commerceDropShipEnabled:readCommerceDropShipEnabled(env),
    commerceCredentialKeyring:config.commerceCredentialKeyring,commerceProviderEnvironment:config.commerceProviderEnvironment??providerEnvironment(config.freedomEnv),
    commercePorts:{admission,shipping:createShippingQuotePort({environment,selfShipEnabled:readCommerceSelfShipEnabled(env),dropShipEnabled:readCommerceDropShipEnabled(env)}),...cardPorts,...(paymentMethods?{paymentMethods}:{}),...(settings.emailEnabled?{email:commerceEmailOutbox}:{})},
    hostedReservationsEnabled: env.FREEDOM_HOSTED_RESERVATIONS_ENABLED === 'true',
    supplierConsoleEnabled: env.FREEDOM_SUPPLIER_CONSOLE_ENABLED === 'true',
    distributionPhotosEnabled:env.FREEDOM_DISTRIBUTION_PHOTOS_ENABLED==='true',
    supplyOfferPhotosEnabled:env.FREEDOM_SUPPLY_OFFER_PHOTOS_ENABLED==='true',
    storeAppearanceEnabled:env.FREEDOM_STORE_APPEARANCE_ENABLED==='true',
    storePoliciesEnabled:env.FREEDOM_STORE_POLICIES_ENABLED==='true',
    storeCategoriesEnabled:env.FREEDOM_STORE_CATEGORIES_ENABLED==='true',
    storeVariantsEnabled:env.FREEDOM_STORE_VARIANTS_ENABLED==='true',
    storeGalleryEnabled:env.FREEDOM_STORE_GALLERY_ENABLED==='true',
    tenantListCursors: createTenantListCursorCodec(env.FREEDOM_TENANT_CURSOR_SIGNING_KEY, { environment: config.freedomEnv, origin: config.origin }),
    communityDiscoveryEnabled: env.FREEDOM_COMMUNITY_DISCOVERY_ENABLED === 'true',
    memberBlockingEnabled: env.FREEDOM_MEMBER_BLOCKING_ENABLED === 'true',
    memberReportingEnabled: env.FREEDOM_MEMBER_REPORTING_ENABLED === 'true',
    socialAchievementsEnabled: env.FREEDOM_SOCIAL_ACHIEVEMENTS_ENABLED === 'true',
    communitySearchEnabled: env.FREEDOM_COMMUNITY_SEARCH_ENABLED === 'true',
    communityRelationsEnabled: env.FREEDOM_COMMUNITY_RELATIONS_ENABLED === 'true',
    personalContentEnabled: env.FREEDOM_PERSONAL_CONTENT_ENABLED === 'true',
    squadOutcomesEnabled: env.FREEDOM_SQUAD_OUTCOMES_ENABLED === 'true',
    eventOutcomesEnabled: env.FREEDOM_EVENT_OUTCOMES_ENABLED === 'true',
    firstParticipationEnabled: env.FREEDOM_FIRST_PARTICIPATION_ENABLED === 'true',
    notificationPreferencesEnabled: env.FREEDOM_NOTIFICATION_PREFERENCES_ENABLED === 'true',
    eventParticipationEnabled: env.FREEDOM_EVENT_PARTICIPATION_ENABLED === 'true',
    participationMetricsEnabled: env.FREEDOM_PARTICIPATION_METRICS_ENABLED === 'true',
    communityCertificationEnabled: env.FREEDOM_COMMUNITY_CERTIFICATION_ENABLED === 'true',
    skillBookStarGateEnabled: env.FREEDOM_SKILL_BOOK_STAR_GATE_ENABLED === 'true',
    tenantWorkAssetStore: env.FREEDOM_GUILD_LAUNCHPAD_ENABLED === 'true' && avatarAssetStore ? avatarAssetStore : undefined,
  };
}

const SAFE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'" };
function problem(status: number, code: string, detail: string) {
  return Response.json({ type: 'about:blank', title: code, status, code, detail }, { status, headers: SAFE_HEADERS });
}
function requestFailure(request: Request, status: 500 | 503) {
  if (['GET', 'HEAD'].includes(request.method) && new URL(request.url).pathname === '/sitemap.xml') {
    return sitemapUnavailable(request.method, SAFE_HEADERS);
  }
  return status === 503
    ? problem(503, 'runtime_not_ready', '服務設定尚未完成。')
    : problem(500, 'internal_error', '操作未完成，請重新整理並查看目前狀態。');
}
// Security headers from the platform middleware win over asset metadata, like the Node static server.
const ASSET_OVERRIDDEN = new Set(['cache-control', 'content-security-policy', 'x-content-type-options', 'referrer-policy', 'set-cookie']);

function preferredEncoding(request: Request) {
  // The edge normalizes Accept-Encoding to br, gzip. Respect the original client weights.
  const cf = (request as Request & { cf?: { clientAcceptEncoding?: string } }).cf;
  const accepted = parseAccept((cf?.clientAcceptEncoding ?? request.headers.get('Accept-Encoding') ?? '').toLowerCase());
  const quality = (name: string) => accepted.find(entry => entry.type === name)?.q;
  const wildcard = quality('*') ?? 0;
  const br = quality('br') ?? wildcard, gzip = quality('gzip') ?? wildcard;
  const best = Math.max(br, gzip);
  if (!best || best < (quality('identity') ?? 0)) return;
  return br >= gzip ? 'br' : 'gzip';
}

// Keep Cloudflare analytics injection out. The Workers runtime encodes the
// original body on transmission (Response defaults to encodeBody: automatic).
function htmlHeaders(request: Request, response: Response, assetPolicy?: string) {
  if (!/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '')) return;
  const policy = assetPolicy ?? (response.headers.get('cache-control') || 'no-store');
  const noTransform = policy.split(',').some(part => part.trim().toLowerCase() === 'no-transform');
  const negotiable = response.status !== 206 && !response.headers.has('Content-Range')
    && !response.headers.has('Content-Encoding') && (response.body !== null || request.method === 'HEAD' || response.status === 304);
  if (noTransform && !negotiable) return;
  const headers = new Headers(response.headers);
  if (!noTransform) headers.set('Cache-Control', policy + ', no-transform');
  if (!negotiable) return headers;

  // Vary even for identity, HEAD and 304. The same HTML has different wire bytes across encodings.
  const vary = headers.get('Vary')?.toLowerCase().split(',').map(value => value.trim());
  if (!vary?.includes('*') && !vary?.includes('accept-encoding')) headers.append('Vary', 'Accept-Encoding');
  const tag = headers.get('ETag');
  if (tag?.startsWith('"')) headers.set('ETag', 'W/' + tag);
  const encoding = response.body && request.method !== 'HEAD' ? preferredEncoding(request) : undefined;
  if (encoding) {
    headers.delete('Content-Length');
    headers.set('Content-Encoding', encoding);
  }
  return headers;
}

function htmlResponse(request: Request, response: Response) {
  const headers = htmlHeaders(request, response);
  return headers ? new Response(response.body, { status: response.status, statusText: response.statusText, headers }) : response;
}

// Hono strips the body on HEAD. Hash the bundled UTF-8 strings once per isolate for both methods.
const BUNDLED_PUBLIC_FILES = new Map([
  ['/development.css', developmentCss + collaborationCss + skillPageCss + githubSocialCss],
  ['/development-share.js', developmentShareJs],
  ['/highlights.css', highlightsCss],
  ['/share-page.css', sharePageCss],
  ['/public-revalidation.js', PUBLIC_REVALIDATION_SCRIPT],
].map(([path, body]) => [path, '"' + createHash('sha256').update(body).digest('hex') + '"']));

function revalidateBundledFile(request: Request, path: string, response: Response) {
  const tag = BUNDLED_PUBLIC_FILES.get(path);
  if (!tag || response.status !== 200 || !['GET', 'HEAD'].includes(request.method)) return response;
  const policy = publicAssetCacheControl(path, response.headers.get('content-type'), path, 'worker');
  if (!policy) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', policy);
  headers.set('ETag', 'W/' + tag);
  const matches = request.headers.get('If-None-Match')?.split(',').some(value => {
    const candidate = value.trim();
    return candidate === '*' || candidate.replace(/^W\//, '') === tag;
  });
  if (matches) {
    headers.delete('Content-Length');
    return new Response(null, { status: 304, headers });
  }
  return new Response(response.body, { headers });
}

export function assetHeaders(request:Request,asset:Response,directAsset=false) {
  const headers: Record<string, string> = {};
  const html = htmlHeaders(request, asset, 'no-store');
  for (const [name, value] of html ?? asset.headers) if (!ASSET_OVERRIDDEN.has(name.toLowerCase())) headers[name] = value;
  const pathname = new URL(request.url).pathname;
  if (html) headers['Cache-Control'] = html.get('Cache-Control')!;
  else if (directAsset && [200, 206, 304].includes(asset.status)) {
    const policy = publicAssetCacheControl(pathname, asset.headers.get('content-type'), pathname, 'worker');
    if (policy) headers['Cache-Control'] = policy;
  }
  if (isMemberCardPage(pathname)) headers['X-Robots-Tag'] = 'noindex, nofollow';
  return headers;
}
function fromAsset(c: Context, asset: Response, directAsset = false) {
  return c.body(asset.body as ReadableStream, asset.status as 200, assetHeaders(c.req.raw,asset,directAsset));
}
/** Same order as server.ts: files after every app route, then the browser shell for GET navigation. */
export function mountAssets(app: Hono<any>, assets: WorkerEnv['ASSETS']) {
  app.use('/*', async (c, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method)) return next();
    const asset = await assets.fetch(c.req.raw);
    if (asset.status === 404) return next();
    return fromAsset(c, asset, true);
  });
  app.get('*', async c => {
    const shell = await assets.fetch(new Request(new URL('/', c.req.url), { method: c.req.method, headers: { Accept: 'text/html' } }));
    return shell.status === 200 ? fromAsset(c, shell) : c.notFound();
  });
}

export type WorkerDependencies = {
  createPool?: (env: WorkerEnv) => Pool;
  /** Test seams for proving files avoid runtime and route construction. */
  createRuntime?: typeof workerRuntime;
  createApp?: typeof createPlatformApp;
  /** Request-scoped wrapper for host services (the image processor attaches here). */
  scope?: (env: WorkerEnv, run: () => Promise<Response>) => Promise<Response>;
  /** Test seam. Production uses syncGitHubRepositories. */
  syncGitHub?: typeof syncGitHubRepositories;
  githubFetcher?: typeof fetch;
  guildDiscovery?: typeof refreshGuildDiscoveryReports;
  sharesRefresh?: typeof refreshDueRepositories;
  /** Test seam. Production uses pruneExpiredAuthRecords. */
  authPrune?: typeof pruneExpiredAuthRecords;
  /** Test seam. Production uses sweepAgentPings. */
  agentPings?: typeof sweepAgentPings;
  commerceDueWork?:typeof runDueCommerceWork;
  commerceRetention?:typeof runContactRetentionWork;
  commerceQueryTransport?:PaymentQueryTransport;
  commerceSweep?:typeof sweepDueCheckoutHolds;
  commerceEmailSweep?:typeof sweepCommerceOutboundEmails;
  commerceApplyDeferred?:typeof applyDeferredPaymentEvents;
  commerceFlushJournal?:typeof flushControlEvents;
};

/**
 * Default request scope: this request's IMAGES binding decodes uploads. Without the
 * binding, image mutations refuse with 503 image_processing_unavailable while every
 * other route, login and static file keeps working. The bundle aliases `sharp` to a
 * fail-closed stub (wrangler.jsonc), so the Node default processor never runs here.
 */
export function workerScope(env: WorkerEnv, run: () => Promise<Response>): Promise<Response> {
  return runWithImageProcessor(env.IMAGES ? createCloudflareImageProcessor(env.IMAGES) : createUnavailableImageProcessor(), run);
}

// Current Free/Paid Workers limit a cron invocation to 15 minutes, so a
// 20-minute lease outlives a terminated run. Only its owner may release it.
const SCHEDULED_GITHUB_REQUEST_BUDGET=18;
const SCHEDULED_REPOSITORY_REQUEST_BUDGET=8;
const SCHEDULED_REPOSITORY_LIMIT=2;
async function acquireScheduledLease(pool:Pool,owner:string){
  const result=await pool.query(`INSERT INTO github_feed_state(feed_name,etag,checked_at,next_sync_at)
    VALUES('worker_scheduled_lease',$1,clock_timestamp(),clock_timestamp()+interval '20 minutes')
    ON CONFLICT(feed_name) DO UPDATE SET etag=EXCLUDED.etag,checked_at=EXCLUDED.checked_at,next_sync_at=EXCLUDED.next_sync_at
    WHERE github_feed_state.next_sync_at<=clock_timestamp() RETURNING etag`,[owner]);
  return result.rows.length===1;
}
async function releaseScheduledLease(pool:Pool,owner:string){
  await pool.query("DELETE FROM github_feed_state WHERE feed_name='worker_scheduled_lease' AND etag=$1",[owner]);
}

type WorkerRequest = {
  pool: Pool;
  afterResponse: (() => Promise<void>)[];
  privateAi?: Awaited<ReturnType<typeof workerPrivateAiPorts>>;
};
const requests = new AsyncLocalStorage<WorkerRequest>();

function currentRequest() {
  const state = requests.getStore();
  if (!state) throw new Error('worker_request_scope_missing');
  return state;
}

// One identity per app for pool-keyed installation policy. Resolve at call time,
// including for methods retained by a service. Only the host owns end().
function scopedPool(): Pool {
  return {
    query(...args: unknown[]) {
      const { pool } = currentRequest();
      return Reflect.apply(pool.query, pool, args);
    },
    connect(...args: unknown[]) {
      const { pool } = currentRequest();
      return Reflect.apply(pool.connect, pool, args);
    },
  } as Pool;
}

function installAssetServices(runtime: PlatformRuntime, pool: Pool, env: WorkerEnv) {
  // Reuse only the installed storage transport. The new purpose has its
  // own canonical default-OFF policy; no banner/avatar grant is reused.
  runtime.eventPrizePhotoAssetStore=runtime.avatarAssetStore;
  runtime.gameSourceAssetStore=runtime.avatarAssetStore;
  if(env.FREEDOM_SERVICE_COVER_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.serviceCoverAssetStore=runtime.avatarAssetStore;
    runtime.serviceCoverAssets=createServiceCoverAssetService(pool,{store:runtime.avatarAssetStore,resolvePolicy:resolveServiceCoverUploadPolicy});
  }
  if(env.FREEDOM_EVENT_BANNER_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.eventBannerAssetStore=runtime.avatarAssetStore;
    runtime.eventBannerAssets=createEventBannerAssetService(pool,{store:runtime.avatarAssetStore,resolvePolicy:resolveEventBannerUploadPolicy});
  }
  if(env.FREEDOM_EVENT_VIDEO_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.eventVideoAssetStore=runtime.avatarAssetStore;
    runtime.eventVideoAssets=createEventVideoAssetService(pool,{store:runtime.avatarAssetStore,resolvePolicy:resolveEventVideoUploadPolicy});
  }
  if(env.FREEDOM_SKILL_IMAGE_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.skillImageAssetStore=runtime.avatarAssetStore;
    runtime.skillImageAssets=createSkillImageAssetService(pool,{store:runtime.avatarAssetStore});
  }
  if(env.FREEDOM_HOSTED_STORE_PHOTOS_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.storePhotoAssetStore=runtime.avatarAssetStore;
    runtime.storePhotoUploadsEnabled=env.FREEDOM_HOSTED_STORE_PHOTO_UPLOADS_ENABLED==='true';
    // Keep the closed service installed for retained original receipts; admission remains separate.
    runtime.storePhotoAssets=createStorefrontProductPhotoLifecycle(pool,{store:runtime.avatarAssetStore});
    if(runtime.storeGalleryEnabled===true)runtime.storeGalleryAssets=createStorefrontGalleryLifecycle(pool,{store:runtime.avatarAssetStore});
    if(runtime.storeAppearanceEnabled===true)runtime.storeAppearanceAssets=createStorefrontAppearanceLifecycle(pool,{store:runtime.avatarAssetStore});
  }
  if(env.FREEDOM_SUPPLY_MATERIAL_MEDIA_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.supplyMaterialAssetStore=runtime.avatarAssetStore;
    runtime.supplyMaterialUploadsEnabled=env.FREEDOM_SUPPLY_MATERIAL_UPLOADS_ENABLED==='true';
    runtime.supplyMaterialAssets=createSupplyMaterialLifecycle(pool,{store:runtime.avatarAssetStore});
  }
  if(env.FREEDOM_MESSAGE_IMAGE_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.messageImageAssetStore=runtime.avatarAssetStore;
    runtime.messageImageAssets=createMessageImageAssetService(pool,{store:runtime.avatarAssetStore});
  }
  if(env.FREEDOM_SOCIAL_THUMBNAIL_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.socialThumbnailAssetStore=runtime.avatarAssetStore;
    runtime.socialThumbnailAssets=createSocialThumbnailAssetService(pool,{store:runtime.avatarAssetStore,resolvePolicy:resolveSocialThumbnailUploadPolicy});
  }
  if(env.FREEDOM_EVENT_HIGHLIGHT_ENABLED==='true'&&runtime.avatarAssetStore){
    runtime.eventHighlightAssetStore=runtime.avatarAssetStore;
    runtime.eventHighlightAssets=createEventHighlightAssetService(pool,{store:runtime.avatarAssetStore,resolvePolicy:resolveEventHighlightUploadPolicy});
  }
}

export function createWorkerHandler(deps: WorkerDependencies = {}) {
  const createPool = deps.createPool ?? (env => createRequestPool(env.HYPERDRIVE.connectionString));
  const scope = deps.scope ?? workerScope;
  const syncGitHub = deps.syncGitHub ?? syncGitHubRepositories;
  // Never share pending I/O or a real pool between requests.
  const verified = new WeakSet<WorkerEnv>();
  // Hosts must replace env when bindings or variables change. Workers uses a new
  // version and isolate. Mutating the same object won't invalidate the app.
  // Finish response SQL before returning a body, since delayed pulls run outside the request scope.
  const apps = new WeakMap<WorkerEnv, {
    app: ReturnType<typeof createPlatformApp>;
    guides: PlatformRuntime['publicGuideAssets'];
    privateAiEnabled: boolean;
    setupOrigin?: string;
  }>();

  async function application(env: WorkerEnv, config: WorkerConfig, privateAi: WorkerRequest['privateAi']) {
    // These installers already cache local work. Guide installation can retry a
    // partial result. Private AI carries request-local recovery and pool state.
    const signer = await installWorkerGuildToolSigner(env);
    const guides = await installWorkerGuideAssets(env);
    const privateAiEnabled = !!privateAi;
    const setupOrigin = privateAi?.privateAiSetupOrigin();
    const cached = apps.get(env);
    if (cached && cached.guides === guides && cached.privateAiEnabled === privateAiEnabled
      && cached.setupOrigin === setupOrigin) return cached.app;

    // No await between lookup and publication. A throwing build leaves no entry.
    const pool = scopedPool();
    const runtime = (deps.createRuntime ?? workerRuntime)(env, config, {queryTransport: deps.commerceQueryTransport});
    runtime.guildToolSigner = signer;
    runtime.afterResponse = work => { currentRequest().afterResponse.push(work); };
    if (deps.commerceQueryTransport) runtime.commerceQueryTransport = deps.commerceQueryTransport;
    if (privateAiEnabled) {
      runtime.privateAiProduct = request => currentRequest().privateAi!.privateAiProduct(request);
      runtime.privateAiSetupOrigin = () => setupOrigin;
    }
    runtime.publicGuideAssets = guides;
    installAssetServices(runtime, pool, env);
    const app = (deps.createApp ?? createPlatformApp)(pool, config.origin, config.freedomEnv, runtime, {
      requestPool: () => currentRequest().pool,
    });
    mountAssets(app, env.ASSETS);
    // A failed optional MEDIA install can serve this request. Retry on the next one without invoking the getter again here.
    if (!('MEDIA' in env) || runtime.avatarAssetStore) apps.set(env, { app, guides, privateAiEnabled, setupOrigin });
    return app;
  }

  return {
    async fetch(request: Request, env: WorkerEnv, ctx: WorkerContext): Promise<Response> {
      let config: WorkerConfig;
      try { config = readWorkerConfig(env); } catch (error) {
        console.error('runtime_not_ready', error instanceof ReadinessError ? error.message : 'invalid_configuration');
        return requestFailure(request, 503);
      }
      const url = new URL(request.url), configured = new URL(config.origin);
      if (url.host !== configured.host) return problem(403, 'host_rejected', config.freedomEnv === 'local' ? '此版本只提供本機使用。' : '請從自由工坊網站操作。');
      if (url.protocol !== configured.protocol) {
        if (request.method === 'GET' || request.method === 'HEAD') return new Response(null, { status: 308, headers: { ...SAFE_HEADERS, Location: config.origin + url.pathname + url.search } });
        return problem(403, 'host_rejected', '請從自由工坊網站操作。');
      }
      if(env.FREEDOM_FIRST_PARTICIPATION_ENABLED!=='true'&&(url.pathname==='/api/v1/me/first-participation'||url.pathname.startsWith('/api/v1/first-participation/')))return problem(404,'not_found','找不到這個頁面。');
      let pool: Pool;
      // A throwing factory must not escape with its raw error or leave anything to end.
      try { pool = createPool(env); } catch (error) {
        console.error('runtime_not_ready', 'pool_unavailable', error instanceof Error ? error.name : 'unknown');
        return requestFailure(request, 503);
      }
      const state: WorkerRequest = { pool, afterResponse: [] };
      try {
        if (!verified.has(env)) {
          try { await assertDatabaseReady(pool, config.freedomEnv, { registrationCommunityId: env.FREEDOM_REGISTRATION_COMMUNITY_ID || undefined, databaseName: env.FREEDOM_DATABASE_NAME || undefined }); }
          catch (error) {
            console.error('runtime_not_ready', error instanceof ReadinessError ? error.message : 'database_unavailable');
            return requestFailure(request, 503);
          }
          verified.add(env);
        }
        // Only build outputs and favicon: no SPA, guide, domain, or machine route
        // can be shadowed. Genuine private-AI installations keep the full path,
        // whose browser CSP depends on validated, request-scoped broker ports.
        if(['GET','HEAD'].includes(request.method)&&env.FREEDOM_PRIVATE_AI_ENABLED!=='true'
          &&(url.pathname==='/favicon.ico'||isFastPathBuildAsset(url.pathname))){
          let validCookie=true;
          try{readSessionCookie(request.headers.get('Cookie')??undefined,config.origin);}catch{validCookie=false;}
          if(validCookie){
            const asset=await env.ASSETS.fetch(request);
            if(asset.status!==404)return new Response(request.method==='HEAD'?null:asset.body,{status:asset.status,headers:{
              ...platformResponseHeaders(url.pathname),...assetHeaders(request,asset,true),
            }});
          }
        }
        state.privateAi = await workerPrivateAiPorts(pool, env, config);
        const app = await application(env, config, state.privateAi);
        const response = await requests.run(state, () => scope(env, async () => app.fetch(request, env, ctx as never)));
        return revalidateBundledFile(request, url.pathname, htmlResponse(request, response));
      } catch (error) {
        console.error('request_failed', error instanceof Error ? error.name : 'unknown');
        return requestFailure(request, 500);
      } finally {
        // Sockets are request-bound in Workers; always release them, even after errors.
        ctx.waitUntil(requests.run(state, async()=>{
          await Promise.allSettled(state.afterResponse.map(work=>runAfterResponseWork(work).catch(()=>console.error('commerce_after_response_failed'))));
          await pool.end().catch(()=>console.error('pool_end_failed'));
        }));
      }
    },
    async scheduled(_controller: {readonly cron?: string; readonly scheduledTime?: number}, env: WorkerEnv, ctx: WorkerContext): Promise<void> {
      const token = env.GITHUB_METRICS_TOKEN || undefined;
      let pool: Pool | undefined;
      const owner=crypto.randomUUID();let leased=false;
      let githubRequests=0,repositoryRequests=0;
      const githubFetch:typeof fetch=async(input,init)=>{
        if(githubRequests>=SCHEDULED_GITHUB_REQUEST_BUDGET)throw Error('scheduled_github_budget_exhausted');
        githubRequests++;return (deps.githubFetcher??globalThis.fetch)(input,init);
      };
      const repositoryFetch:typeof fetch=async(input,init)=>{
        if(repositoryRequests>=SCHEDULED_REPOSITORY_REQUEST_BUDGET)throw Error('scheduled_repository_budget_exhausted');
        repositoryRequests++;return githubFetch(input,init);
      };
      const work = (async () => {
        try {
          pool = createPool(env);
          leased=await acquireScheduledLease(pool,owner);if(!leased)return;
          try{await (deps.authPrune??pruneExpiredAuthRecords)(pool);}
          catch{console.error('auth_prune_failed');}
          if(env.FREEDOM_AGENT_PINGS_DISABLED!=='true'){
            const pingOrigin=(()=>{try{return env.APP_ORIGIN?new URL(env.APP_ORIGIN).origin:'';}catch{return '';}})();
            try{await (deps.agentPings??sweepAgentPings)(pool,createAgentPingFetch(globalThis.fetch,pingOrigin),{publicOrigin:pingOrigin});}
            catch{console.error('agent_pings_failed');}
          }
          if(env.FREEDOM_GUILD_LAUNCHPAD_ENABLED==='true'){
            try{await sweepDueOperations(pool);}
            catch{console.error('module_provision_sweep_failed');}
          }
          if(env.FREEDOM_EVENT_PARTICIPATION_ENABLED==='true'){
            try{
              const config=readWorkerConfig(env);
              const send=limitedPlatformEmailSender(env.EMAIL!);
              try{await processEventWaitlist(pool,send,config.origin);}catch{console.error('event_waitlist_failed');}
              try{await processEventReminders(pool,send,{enabled:true,limit:3});}catch{console.error('event_reminders_failed');}
            }catch{console.error('event_participation_not_ready');}
          }
          if(env.FREEDOM_EVENT_PARTICIPATION_ENABLED!=='true'&&env.EMAIL){
            try{const config=readWorkerConfig(env);await processEventNotices(pool,limitedPlatformEmailSender(env.EMAIL),config.origin);}catch{console.error('event_notices_failed');}
          }
          if(env.EMAIL){try{await deliverMemberCardCases(pool,limitedPlatformEmailSender(env.EMAIL),readWorkerConfig(env).origin,3);}catch{console.error('member_card_case_delivery_failed');}}
          let contactRetention:CommerceContactRetention|undefined;
          try{contactRetention=readCommerceContactRetention(env);}catch{console.error('commerce_contact_retention_invalid');}
          if(contactRetention==='all'){
            try{await (deps.commerceRetention??runContactRetentionWork)(pool,contactRetention);}catch{console.error('commerce_contact_retention_failed');}
          }
          let commerce:CommerceSettings|undefined;
          try{commerce=readCommerceSettings(env);}catch{console.error('commerce_settings_invalid');}
          if(commerce&&!commerce.quarantine){
            const email=commerce.emailEnabled?commerceEmailOutbox:undefined;
            try{const result=await (deps.commerceApplyDeferred??applyDeferredPaymentEvents)(pool,{limit:200,...(email?{email}:{})});if(result.failed>0)console.error('commerce_payment_deferred_partial',result);}catch{console.error('commerce_payment_deferred_failed');}
            try{await (deps.commerceSweep??sweepDueCheckoutHolds)(pool,{limit:200});}catch{console.error('commerce_sweep_failed');}
            try{
              let emailDeps:{email:typeof commerceEmailOutbox;emailEnabled:true;emailSender:ReturnType<typeof createWorkerEmailSender>;journal:ReturnType<typeof createR2EffectJournal>;origin:string}|undefined;
              if(commerce.emailEnabled)try{
                const config=readWorkerConfig(env);
                emailDeps={email:commerceEmailOutbox,emailEnabled:true,emailSender:limitedCommerceEmailSender(env.EMAIL!),journal:createR2EffectJournal(config.freedomEnv,env.COMMERCE_JOURNAL!),origin:config.origin};
              }catch{console.error('commerce_email_not_ready');}
              const keyring=env.COMMERCE_CREDENTIAL_KEYS?CommerceCredentialKeyring.parse(env.COMMERCE_CREDENTIAL_KEYS):null;
              const freedomEnv=resolveFreedomEnv(env.FREEDOM_ENV);
              const orderNotifications=createOrderNotifications(readCommerceOrderNotificationsEnabled(env),commerce);
              await (deps.commerceDueWork??runDueCommerceWork)(pool,{...(keyring?{transport:deps.commerceQueryTransport??createEcpayQueryTransport(),keyring}:{}),freedomEnv,...(email?{email}:{}),...emailDeps,...(orderNotifications?{orderNotifications}:{})},{limit:3,maxExternalCalls:3});
            }catch{console.error('commerce_due_work_failed');}
            try{
              await (deps.commerceEmailSweep??sweepCommerceOutboundEmails)(pool,{limit:500});
            }catch{console.error('commerce_email_sweep_failed');}
            if(typeof env.COMMERCE_JOURNAL?.put==='function'&&typeof env.COMMERCE_JOURNAL?.get==='function')try{
              await (deps.commerceFlushJournal??flushControlEvents)(pool,createR2EffectJournal(resolveFreedomEnv(env.FREEDOM_ENV),env.COMMERCE_JOURNAL),{limit:2});
            }catch{console.error('commerce_control_journal_failed');}
          }
          try{await (deps.sharesRefresh??refreshDueRepositories)(pool,{fetcher:repositoryFetch,token},SCHEDULED_REPOSITORY_LIMIT);}catch{console.error('shares_refresh_failed');}
          try{await syncGitHub(pool, {fetcher:githubFetch, token, budget:Math.min(GITHUB_SYNC_REQUEST_BUDGET,SCHEDULED_GITHUB_REQUEST_BUDGET-githubRequests)});}
          catch(error){const name=error instanceof Error&&/^[A-Za-z][A-Za-z0-9_]*$/.test(error.name)?error.name:'unknown';console.error('github_sync_failed',name);}
          if(env.FREEDOM_REGISTRATION_COMMUNITY_ID){
            try{await (deps.guildDiscovery??refreshGuildDiscoveryReports)(pool,{communityId:env.FREEDOM_REGISTRATION_COMMUNITY_ID,reviewer:guildReviewerFromBindings(env)});}
            catch{console.error('guild_discovery_failed');}
          }
        } catch (error) {
          const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_]*$/.test(error.name) ? error.name : 'unknown';
          console.error('github_sync_failed', name);
        } finally {
          if(pool&&leased)await releaseScheduledLease(pool,owner).catch(()=>console.error('scheduled_lease_release_failed'));
          if (pool) await pool.end().catch(() => console.error('pool_end_failed'));
        }
      })();
      ctx.waitUntil(work);
      await work;
    },
  };
}

export default createWorkerHandler();

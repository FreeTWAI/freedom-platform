import {createEmailCodeLogin} from '../../../modules/identity-membership/email-code.js';
import {detachAfterResponse} from '../../../modules/agent-commerce/operations/due-work.js';
import {commerceEmailOutbox} from '../../../modules/agent-commerce/operations/notifications/outbox.js';
import {createCheckoutPaymentPorts} from '../../../modules/agent-commerce/payments/attempts.js';
import {createPaymentMethodsPort} from '../../../modules/agent-commerce/payments/offline/methods.js';
import {createStoreAdmissionPort,providerEnvironment} from '../../../modules/agent-commerce/operations/admissions.js';
import {assertDropShipDependencies} from '../../../modules/agent-commerce/operations/runtime-settings.js';
import {createShippingQuotePort} from '../../../modules/agent-commerce/fulfilment/quote/index.js';
import { createTenantListCursorCodec } from '../../../packages/shared/tenant-list-cursor.js';
import type { Context } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import { isIP } from 'node:net';
import type { Pool } from 'pg';
import { verifyAdminAccess, type AdminAccessVerifier } from '../../../modules/platform-admin/access.js';
import { allowedRequestHosts, type FreedomEnv } from './env.js';
import { createPlatformApp } from './platform-app.js';
import { LIVE_PUBLIC_ORIGIN } from './routes/published-skills.js';
import type { GitHubSocialOptions } from './routes/github-social.js';
import { SHARED_NETWORK_KEY, type PlatformRuntime } from './runtime.js';
import { commerceCheckoutQueryDeps } from './routes/hosted-checkout.js';
import type { PasswordEmailSender } from '../../../modules/identity-membership/password-recovery.js';
import type { EventEmailSender } from '../../../modules/community/events.js';
import { bindPrivateAiProductTransport, bindPrivateAiProductBrowserPolicy, type PrivateAiProductTransport } from './private-ai-product.js';
import type { ModuleProviderMap } from '../../../modules/module-registry/providers.js';
import { createAgentPingFetch } from '../../../modules/client-connections/agent-pings.js';
import { createNodePreviewFetch } from './node-preview-fetch.js';

type NodeAppOptions = {agentPingFetch?:PlatformRuntime['agentPingFetch'];agentPingsDisabled?:boolean;agentObjectCommunityEnabled?:boolean;guildToolFetch?:PlatformRuntime['guildToolFetch'];guildToolSigner?:PlatformRuntime['guildToolSigner'];shortVideosEnabled?:boolean;supplyMaterialAssetStore?:PlatformRuntime['supplyMaterialAssetStore'];supplyMaterialAssets?:PlatformRuntime['supplyMaterialAssets'];supplyMaterialUploadsEnabled?:boolean;afterResponse?:PlatformRuntime['afterResponse'];commerceQueryTransport?:PlatformRuntime['commerceQueryTransport'];commercePayments?:PlatformRuntime['commercePayments'];commerceJournal?:PlatformRuntime['commerceJournal'];commerceEmailSender?:PlatformRuntime['commerceEmailSender'];commerceCredentialKeyring?:PlatformRuntime['commerceCredentialKeyring'];commerceSettings?:PlatformRuntime['commerceSettings'];commerceOrderNotificationsEnabled?:boolean;commerceSelfShipEnabled?:boolean;commerceDropShipEnabled?:boolean;commercePorts?:PlatformRuntime['commercePorts'];arEnabled?:boolean;arAssetStore?:PlatformRuntime['arAssetStore'];storePhotoAssetStore?:PlatformRuntime['storePhotoAssetStore'];storePhotoAssets?:PlatformRuntime['storePhotoAssets'];storeAppearanceAssets?:PlatformRuntime['storeAppearanceAssets'];storeGalleryAssets?:PlatformRuntime['storeGalleryAssets'];storePhotoUploadsEnabled?:boolean;shopKeyPolicy?:PlatformRuntime['shopKeyPolicy'];publicGuideAssets?:PlatformRuntime['publicGuideAssets'];adminVerifier?:AdminAccessVerifier;githubSocial?:GitHubSocialOptions;passwordEmailSender?:PasswordEmailSender;
  googleLogin?:PlatformRuntime['googleLogin'];
  lineEnabled?:boolean;
  line?:PlatformRuntime['line'];
  registrationCommunityId?:string;
  emailCodeLoginEnabled?:boolean;
  emailCodeSender?:EventEmailSender;
  totpEncryptionKey?:string;
  eventEmailSender?:EventEmailSender;maintainerWebhookSecret?:string;now?:()=>Date;avatarAssetStore?:PlatformRuntime['avatarAssetStore'];serviceCoverAssets?:PlatformRuntime['serviceCoverAssets'];serviceCoverAssetStore?:PlatformRuntime['serviceCoverAssetStore'];messageImageAssets?:PlatformRuntime['messageImageAssets'];messageImageAssetStore?:PlatformRuntime['messageImageAssetStore'];eventBannerAssets?:PlatformRuntime['eventBannerAssets'];eventBannerAssetStore?:PlatformRuntime['eventBannerAssetStore'];eventPrizePhotoAssetStore?:PlatformRuntime['eventPrizePhotoAssetStore'];gameSourceAssetStore?:PlatformRuntime['gameSourceAssetStore'];eventVideoAssets?:PlatformRuntime['eventVideoAssets'];eventVideoAssetStore?:PlatformRuntime['eventVideoAssetStore'];skillImageAssets?:PlatformRuntime['skillImageAssets'];skillImageAssetStore?:PlatformRuntime['skillImageAssetStore'];socialThumbnailAssets?:PlatformRuntime['socialThumbnailAssets'];socialThumbnailAssetStore?:PlatformRuntime['socialThumbnailAssetStore'];eventHighlightAssets?:PlatformRuntime['eventHighlightAssets'];eventHighlightAssetStore?:PlatformRuntime['eventHighlightAssetStore'];
  linkPreviewFetch?:PlatformRuntime['linkPreviewFetch'];privateAiProduct?:PrivateAiProductTransport;moduleProviders?:ModuleProviderMap;guildLaunchpadEnabled?:boolean;hostedReservationsEnabled?:boolean;supplierConsoleEnabled?:boolean;distributionPhotosEnabled?:boolean;supplyOfferPhotosEnabled?:boolean;storeAppearanceEnabled?:boolean;storePoliciesEnabled?:boolean;storeVariantsEnabled?:boolean;storeCategoriesEnabled?:boolean;storeGalleryEnabled?:boolean;tenantCursorSigningKey?:string;communityDiscoveryEnabled?:boolean;memberBlockingEnabled?:boolean;memberReportingEnabled?:boolean;communitySearchEnabled?:boolean;communityRelationsEnabled?:boolean;personalContentEnabled?:boolean;notificationPreferencesEnabled?:boolean;firstParticipationEnabled?:boolean;eventParticipationEnabled?:boolean;squadOutcomesEnabled?:boolean;eventOutcomesEnabled?:boolean;participationMetricsEnabled?:boolean;communityCertificationEnabled?:boolean;socialAchievementsEnabled?:boolean;skillBookStarGateEnabled?:boolean;tenantWorkAssetStore?:PlatformRuntime['tenantWorkAssetStore']};

// Node host adapter. The Worker bundle never imports this module, so the
// socket-based address below is only ever read from a real Node server.
function authNetwork(c:Context) {
  let address='';try {address=getConnInfo(c).remote.address??'';} catch { /* direct in-process tests have no socket */ }
  const loopback=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);
  const forwarded=c.req.header('CF-Connecting-IP')??'';
  if(process.env.FREEDOM_TRUST_CF==='true'&&loopback&&isIP(forwarded))return forwarded;
  return address&&isIP(address)?address:SHARED_NETWORK_KEY;
}

/** Node runtime: settings are read from process configuration when used, as before. */
export function nodeRuntime(freedomEnv:FreedomEnv,origin:string,options:Omit<NodeAppOptions,'privateAiProduct'>={}):PlatformRuntime {
  assertDropShipDependencies(options.commerceDropShipEnabled===true,options.commerceSelfShipEnabled===true,options.supplierConsoleEnabled===true);
  const environment=providerEnvironment(freedomEnv),settingsProfiles=options.commerceSettings?.providerProfiles??[];
  const admission=options.commercePorts?.admission??createStoreAdmissionPort(environment,settingsProfiles);
  const email=options.commerceSettings?.emailEnabled?(options.commercePorts?.email??commerceEmailOutbox):undefined;
  const listed=settingsProfiles.length?settingsProfiles:(options.commercePayments?.profiles??[]);
  const payments=options.commercePayments?createCheckoutPaymentPorts({environment,admission,settings:options.commerceSettings??{checkoutEnabled:false,quarantine:false,providerProfiles:[]},profiles:options.commercePayments.profiles,gateway:options.commercePayments.gateway,keyring:options.commerceCredentialKeyring??null},options.commerceQueryTransport?commerceCheckoutQueryDeps({transport:options.commerceQueryTransport,keyring:options.commerceCredentialKeyring??null,freedomEnv,quarantine:options.commerceSettings?.quarantine,emailEnabled:options.commerceSettings?.emailEnabled,email:options.commercePorts?.email}):undefined):undefined;
  const paymentMethods=options.commercePorts?.paymentMethods??(listed.length?createPaymentMethodsPort({environment,profiles:listed,card:options.commercePorts?.payment??payments?.payment}):undefined);
  if(options.publicGuideAssets&&freedomEnv!=='local')throw new Error('guide_fixture_requires_local');
  return {
    afterResponse:options.afterResponse??detachAfterResponse,commerceQueryTransport:options.commerceQueryTransport,
    commercePayments:options.commercePayments,commerceJournal:options.commerceJournal,commerceEmailSender:options.commerceEmailSender,commerceSettings:options.commerceSettings,commerceOrderNotificationsEnabled:options.commerceOrderNotificationsEnabled===true,commerceSelfShipEnabled:options.commerceSelfShipEnabled===true,commerceDropShipEnabled:options.commerceDropShipEnabled===true,commercePorts:{admission,shipping:createShippingQuotePort({environment,selfShipEnabled:options.commerceSelfShipEnabled===true,dropShipEnabled:options.commerceDropShipEnabled===true}),...payments,...(paymentMethods?{paymentMethods}:{}),...options.commercePorts,...(email?{email}:{})},commerceCredentialKeyring:options.commerceCredentialKeyring,commerceProviderEnvironment:providerEnvironment(freedomEnv),
    publicGuideAssets:options.publicGuideAssets,
    supplyMaterialAssetStore:options.supplyMaterialAssetStore,supplyMaterialAssets:options.supplyMaterialAssets,supplyMaterialUploadsEnabled:options.supplyMaterialUploadsEnabled===true,
    storeAppearanceAssets:options.storeAppearanceAssets,
    storeGalleryAssets:options.storeGalleryAssets,
    storePhotoAssetStore:options.storePhotoAssetStore,storePhotoAssets:options.storePhotoAssets,storePhotoUploadsEnabled:options.storePhotoUploadsEnabled===true,
    shopKeyPolicy:options.shopKeyPolicy??process.env.FREEDOM_SHOP_KEY_POLICY as PlatformRuntime['shopKeyPolicy'],
    googleLogin:options.googleLogin??(process.env.FREEDOM_GOOGLE_LOGIN_ENABLED==='true'&&process.env.GOOGLE_LOGIN_CLIENT_ID&&process.env.GOOGLE_LOGIN_CLIENT_SECRET?{enabled:true,clientId:process.env.GOOGLE_LOGIN_CLIENT_ID,clientSecret:process.env.GOOGLE_LOGIN_CLIENT_SECRET}:undefined),
    line:(options.lineEnabled??process.env.FREEDOM_LINE_ENABLED==='true')?(options.line?.channelId&&options.line.liffId?options.line:process.env.LINE_LOGIN_CHANNEL_ID&&process.env.LINE_LIFF_ID?{channelId:process.env.LINE_LOGIN_CHANNEL_ID,liffId:process.env.LINE_LIFF_ID,channelSecret:process.env.LINE_MESSAGING_CHANNEL_SECRET,accessToken:process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN}:undefined):undefined,
    registrationCommunityId:()=>options.registrationCommunityId??process.env.FREEDOM_REGISTRATION_COMMUNITY_ID,
    githubTokenKey:()=>options.githubSocial?.tokenKey??process.env.GITHUB_SOCIAL_TOKEN_KEY,
    totpEncryptionKey:()=>options.totpEncryptionKey??process.env.TOTP_ENCRYPTION_KEY,
    githubMetricsToken:()=>options.githubSocial?.metricsToken??(process.env.GITHUB_METRICS_TOKEN||undefined),
    // An explicit option wins even when it is empty, so a test can force 503 while a developer env var is set.
    maintainerWebhookSecret:()=>Object.prototype.hasOwnProperty.call(options,'maintainerWebhookSecret')?(options.maintainerWebhookSecret||undefined):(process.env.GITHUB_MAINTAINER_WEBHOOK_SECRET||undefined),
    adminVerifier:options.adminVerifier??verifyAdminAccess,
    sourceNetwork:authNetwork,
    allowedHosts:allowedRequestHosts(freedomEnv,origin),
    publicOrigin:LIVE_PUBLIC_ORIGIN,
    arEnabled:options.arEnabled===true,arAssetStore:options.arAssetStore,shortVideosEnabled:options.shortVideosEnabled===true,
    passwordEmailSender:options.passwordEmailSender,avatarAssetStore:options.avatarAssetStore,serviceCoverAssets:options.serviceCoverAssets,serviceCoverAssetStore:options.serviceCoverAssetStore,messageImageAssets:options.messageImageAssets,messageImageAssetStore:options.messageImageAssetStore,eventBannerAssets:options.eventBannerAssets,eventBannerAssetStore:options.eventBannerAssetStore,eventPrizePhotoAssetStore:options.eventPrizePhotoAssetStore,gameSourceAssetStore:options.gameSourceAssetStore,eventVideoAssets:options.eventVideoAssets,eventVideoAssetStore:options.eventVideoAssetStore,skillImageAssets:options.skillImageAssets,skillImageAssetStore:options.skillImageAssetStore,socialThumbnailAssets:options.socialThumbnailAssets,socialThumbnailAssetStore:options.socialThumbnailAssetStore,eventHighlightAssets:options.eventHighlightAssets,eventHighlightAssetStore:options.eventHighlightAssetStore,
    eventEmailSender:options.eventEmailSender,
    now:options.now,
    guildToolSigner:options.guildToolSigner,
    guildToolFetch:options.guildToolFetch??options.linkPreviewFetch??createNodePreviewFetch(),
    agentPingFetch:options.agentPingFetch??createAgentPingFetch(globalThis.fetch,origin),
    agentObjectCommunityEnabled:options.agentObjectCommunityEnabled===true,
    agentPingsDisabled:(options.agentPingsDisabled??process.env.FREEDOM_AGENT_PINGS_DISABLED==='true')===true,
    linkPreviewFetch:options.linkPreviewFetch??createNodePreviewFetch(),
    moduleProviders:options.moduleProviders,
    guildLaunchpadEnabled:options.guildLaunchpadEnabled===true,
    hostedReservationsEnabled:options.hostedReservationsEnabled===true,
    supplierConsoleEnabled:options.supplierConsoleEnabled===true,
    distributionPhotosEnabled:options.distributionPhotosEnabled===true,
    supplyOfferPhotosEnabled:options.supplyOfferPhotosEnabled===true,
    storeAppearanceEnabled:options.storeAppearanceEnabled===true,
    storePoliciesEnabled:options.storePoliciesEnabled===true,
    storeCategoriesEnabled:options.storeCategoriesEnabled===true,
    storeVariantsEnabled:options.storeVariantsEnabled===true,
    storeGalleryEnabled:options.storeGalleryEnabled===true,
    communityDiscoveryEnabled:options.communityDiscoveryEnabled===true,
    memberBlockingEnabled:options.memberBlockingEnabled===true,
    memberReportingEnabled:options.memberReportingEnabled===true,
    socialAchievementsEnabled:options.socialAchievementsEnabled===true,
    communitySearchEnabled:options.communitySearchEnabled===true,
    communityRelationsEnabled:options.communityRelationsEnabled===true,
    personalContentEnabled:options.personalContentEnabled===true,
    squadOutcomesEnabled:options.squadOutcomesEnabled===true,
    eventOutcomesEnabled:options.eventOutcomesEnabled===true,
    notificationPreferencesEnabled:options.notificationPreferencesEnabled===true,
    eventParticipationEnabled:options.eventParticipationEnabled===true,
    emailCodeLogin:options.emailCodeLoginEnabled===true?createEmailCodeLogin(options.emailCodeSender,options.totpEncryptionKey??process.env.TOTP_ENCRYPTION_KEY):undefined,
    firstParticipationEnabled:options.firstParticipationEnabled===true,
    participationMetricsEnabled:options.participationMetricsEnabled===true,
    communityCertificationEnabled:options.communityCertificationEnabled===true,
    skillBookStarGateEnabled:options.skillBookStarGateEnabled===true,
    tenantWorkAssetStore:options.tenantWorkAssetStore,
    tenantListCursors:createTenantListCursorCodec(
      Object.prototype.hasOwnProperty.call(options,'tenantCursorSigningKey') ? options.tenantCursorSigningKey : process.env.FREEDOM_TENANT_CURSOR_SIGNING_KEY,
      { environment:freedomEnv, origin },
    ),
  };
}

export function createApp(pool:Pool,origin='http://127.0.0.1:4310',freedomEnv:FreedomEnv='local',options:NodeAppOptions={}) {
  const runtime=nodeRuntime(freedomEnv,origin,options);
  const product=options.privateAiProduct;
  if(product!==undefined){
    runtime.privateAiProduct=bindPrivateAiProductTransport(product,pool,origin,freedomEnv);
    runtime.privateAiSetupOrigin=bindPrivateAiProductBrowserPolicy(product,pool,origin,freedomEnv);
  }
  return createPlatformApp(pool,origin,freedomEnv,runtime,{githubSocial:options.githubSocial});
}

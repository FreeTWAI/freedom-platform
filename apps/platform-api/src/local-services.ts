import {mkdir,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {escapeHtml} from '../../../packages/shared/html.js';
import {googleAvailable} from '../../../modules/identity-membership/google/service.js';
import {lineAvailable} from '../../../modules/line-channel/identity.js';
import type {FreedomEnv} from './env.js';
import type {PlatformRuntime} from './runtime.js';
import {messageImagesInstalled} from './routes/member-communications.js';
import {storePhotosInstalled,storePhotoUploadsInstalled} from './routes/hosted-store-media.js';
import {supplyMaterialMediaInstalled,supplyMaterialUploadsInstalled} from './routes/hosted-supply-material-media.js';
import {distributionPhotosInstalled} from './routes/hosted-distribution-photos.js';
import {supplyOfferPhotosInstalled} from './routes/hosted-supply-offer-photos.js';
import {commerceOrderNotificationsInstalled} from './routes/hosted-checkout.js';

type MailServices=Pick<PlatformRuntime,'passwordEmailSender'|'eventEmailSender'>&{emailCodeSender?:NonNullable<PlatformRuntime['eventEmailSender']>};

export async function localMail(env:FreedomEnv,dir:string|undefined):Promise<MailServices>{
  if(dir===undefined)return {};
  if(env!=='local')throw new Error('local_mail_requires_local');
  if(!isAbsolute(dir))throw new Error('local_mail_requires_absolute_directory');
  await mkdir(dir,{recursive:true,mode:0o700});
  const capture:NonNullable<MailServices['eventEmailSender']>=async(to,subject,text)=>{
    const file=join(dir,`${Date.now()}-${crypto.randomUUID()}.json`);
    const html=`<pre>${escapeHtml(text)}</pre>`;
    await writeFile(file,JSON.stringify({to,subject,text,html}),{flag:'wx',mode:0o600});
  };
  return {
    passwordEmailSender:(to,url)=>capture(to,'自由工坊：重設密碼',`請在 30 分鐘內開啟以下連結重設密碼：\n${url}`),
    eventEmailSender:capture,
    emailCodeSender:capture,
  };
}

export function reportEffectiveFeatures(runtime:PlatformRuntime,env:NodeJS.ProcessEnv){
  const off:string[]=[];
  function check(name:string,available:unknown,reason:string){
    if(env[`FREEDOM_${name}_ENABLED`]==='true'&&!available)off.push(`${name.toLowerCase()}(${reason})`);
  }
  const mail=Boolean(runtime.passwordEmailSender);
  check('PASSWORD_RESET_EMAIL',mail,'no_mail_sender');
  if(env.FREEDOM_EVENT_PARTICIPATION_ENABLED==='true'&&!runtime.eventEmailSender)off.push('event_email(no_mail_sender)');
  check('GOOGLE_LOGIN',googleAvailable(runtime.googleLogin,mail),mail?'no_google_credentials':'no_mail_sender');
  check('LINE',lineAvailable(runtime.line),'no_line_credentials');
  check('PRIVATE_AI',runtime.privateAiProduct,'no_transport');
  check('PUBLIC_GUIDE',runtime.publicGuideAssets,'no_guide_assets');
  check('COMMUNITY_RELATIONS',runtime.communitySearchEnabled,'community_search_off');
  const launch=runtime.guildLaunchpadEnabled===true;
  for(const name of ['SUPPLIER_CONSOLE','STORE_APPEARANCE','STORE_GALLERY','STORE_CATEGORIES','STORE_POLICIES','STORE_VARIANTS']){
    check(name,launch,'guild_launchpad_off');
  }
  const commerce=runtime.commerceSettings;
  check('COMMERCE_CONSOLE',launch&&commerce?.consoleEnabled,'guild_launchpad_off');
  check('COMMERCE_CHECKOUT',commerce?.checkoutEnabled&&!commerce.quarantine,'checkout_off');
  for(const name of ['COMMERCE_SELF_SHIP','COMMERCE_DROP_SHIP']){
    check(name,launch&&commerce?.consoleEnabled&&!commerce.quarantine,'commerce_console_unavailable');
  }
  check('COMMERCE_EMAIL',runtime.commerceEmailSender,'no_mail_sender');
  check('COMMERCE_ORDER_NOTIFICATIONS',commerceOrderNotificationsInstalled(runtime),'checkout_off');
  const media={
    MESSAGE_IMAGE:messageImagesInstalled(runtime),
    HOSTED_STORE_PHOTOS:launch&&storePhotosInstalled(runtime),
    HOSTED_STORE_PHOTO_UPLOADS:launch&&storePhotoUploadsInstalled(runtime),
    SUPPLY_MATERIAL_MEDIA:launch&&runtime.supplierConsoleEnabled&&supplyMaterialMediaInstalled(runtime),
    SUPPLY_MATERIAL_UPLOADS:launch&&runtime.supplierConsoleEnabled&&supplyMaterialUploadsInstalled(runtime),
    DISTRIBUTION_PHOTOS:distributionPhotosInstalled(runtime),
    SUPPLY_OFFER_PHOTOS:supplyOfferPhotosInstalled(runtime),
    AR:runtime.arEnabled&&runtime.arAssetStore,
    SERVICE_COVER:runtime.serviceCoverAssetStore,
    EVENT_BANNER:runtime.eventBannerAssetStore,
    EVENT_HIGHLIGHT:runtime.eventHighlightAssetStore,
    EVENT_VIDEO:runtime.eventVideoAssetStore,
    SKILL_IMAGE:runtime.skillImageAssetStore,
    SOCIAL_THUMBNAIL:runtime.socialThumbnailAssetStore,
  };
  for(const [name,available] of Object.entries(media))check(name,available,'no_object_store');
  if(off.length)console.info(`effective_features_off: ${off.join(', ')}`);
}

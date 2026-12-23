import {z} from 'zod';
import {authRateLimit} from '../../../../modules/identity-membership/members.js';
import {lineSession,lineIdentityStatus,linkLineIdentity,unlinkLineIdentity} from '../../../../modules/line-channel/identity.js';
import {LINE_WEBHOOK_PATH} from '../../../../modules/line-channel/constants.js';
import {receiveLineWebhook} from '../../../../modules/line-channel/webhook.js';
import type {PlatformFeatureApp,PlatformFeatureContext} from '../features/context.js';
import {completeLoginResponse} from '../features/authentication.js';
const idToken=z.string().min(1).max(16384),password=z.string().min(1).max(200);
export function registerLinePublicRoutes(app:PlatformFeatureApp,context:PlatformFeatureContext){
 const {pool,runtime,authNetwork}=context,line=runtime.line!;
 app.get('/api/v1/auth/line/config',c=>{c.header('Cache-Control','no-store');return c.json({enabled:true,liff_id:line.liffId});});
 app.post('/api/v1/auth/line/session',async c=>{
  await authRateLimit(pool,'line-login-network',authNetwork(c),60);
  await authRateLimit(pool,'line-login-global','global',240,60);
  const body=z.object({id_token:idToken,code:z.string().min(1).max(64).optional()}).strict().parse(await c.req.json());
  const result=await lineSession(pool,line,body.id_token,body.code,runtime.totpEncryptionKey?.());
  return completeLoginResponse(c,context,result);
 });
 app.post(LINE_WEBHOOK_PATH,async c=>c.json(await receiveLineWebhook(pool,c.req.raw,line,runtime.afterResponse)));
}
export function registerLineMemberRoutes(app:PlatformFeatureApp,{pool,runtime,authNetwork}:PlatformFeatureContext){
 app.get('/api/v1/me/line',async c=>c.json(await lineIdentityStatus(pool,c.get('actor'))));
 app.post('/api/v1/me/line/link',async c=>{
  await authRateLimit(pool,'line-link-network',authNetwork(c),20);
  const body=z.object({id_token:idToken,password}).strict().parse(await c.req.json());
  return c.json(await linkLineIdentity(pool,runtime.line!,c.get('actor'),body.id_token,body.password));
 });
 app.post('/api/v1/me/line/unlink',async c=>{
  await authRateLimit(pool,'line-unlink-network',authNetwork(c),20);
  const body=z.object({password,identity_id:z.uuid()}).strict().parse(await c.req.json());return c.json(await unlinkLineIdentity(pool,c.get('actor'),body.password,body.identity_id));
 });
}

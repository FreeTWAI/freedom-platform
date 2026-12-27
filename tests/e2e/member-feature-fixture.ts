import {serve} from '@hono/node-server';
import {serveStatic} from '@hono/node-server/serve-static';
import {test as base} from './fixtures.js';
import {ownedSchema} from './hosted-order-fixture.js';
import {createApp} from '../../apps/platform-api/src/app.js';
import {TENANT_CURSOR_TEST_KEY} from '../runtime/tenant-cursor-fixture.js';
import {DEMO_COMMUNITY} from '../../packages/testing/seed.js';

export * from './fixtures.js';
type Features=Pick<NonNullable<Parameters<typeof createApp>[3]>,
  'linkPreviewFetch'|'shortVideosEnabled'|'memberReportingEnabled'|'personalContentEnabled'|'firstParticipationEnabled'|'notificationPreferencesEnabled'|'eventParticipationEnabled'|'squadOutcomesEnabled'|'eventOutcomesEnabled'|'eventEmailSender'|'emailCodeLoginEnabled'|'emailCodeSender'|'totpEncryptionKey'|'passwordEmailSender'|'communitySearchEnabled'|'participationMetricsEnabled'|'guildLaunchpadEnabled'|'hostedReservationsEnabled'|'supplierConsoleEnabled'|'storePoliciesEnabled'>;

/** `before` runs before the app sees a request; the optional `after` may replace the app's response (e.g. to stream it slowly). */
type RequestGate={before:(request:Request)=>Promise<void>;after?:(request:Request,response:Response)=>Promise<Response>};

/** Real per-test Node host on the existing owned schema. Both ON/OFF cases run in
 * the ordinary browser pass; feature coverage does not depend on a new CI pin. */
export const test=base.extend<{memberFeatures:Features;memberRequestGate:RequestGate|undefined}>({
  memberFeatures:[{},{option:true}],
  memberRequestGate:[undefined,{option:true}],
  baseURL:async({e2eAuthPool,memberFeatures,memberRequestGate},use)=>{
    await ownedSchema(e2eAuthPool);
    let app:ReturnType<typeof createApp>|undefined;
    const server=serve({hostname:'127.0.0.1',port:0,fetch:async request=>{
      if(memberRequestGate)await memberRequestGate.before(request);
      const response=app?await app.fetch(request):new Response(null,{status:503});
      return memberRequestGate?.after?memberRequestGate.after(request,response):response;
    }});
    try{
      if(!server.listening)await new Promise<void>((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
      const address=server.address();if(!address||typeof address==='string')throw Error('Owned feature listener unavailable.');
      const origin=`http://127.0.0.1:${address.port}`;
      app=createApp(e2eAuthPool,origin,'local',{...memberFeatures,registrationCommunityId:DEMO_COMMUNITY,tenantCursorSigningKey:TENANT_CURSOR_TEST_KEY});
      app.use('/*',serveStatic({root:'./apps/portal-web/dist'}));
      app.get('*',serveStatic({path:'./apps/portal-web/dist/index.html'}));
      await use(origin);
    }finally{
      if('closeAllConnections' in server)server.closeAllConnections();
      await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    }
  },
});

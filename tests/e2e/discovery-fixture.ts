import {test as base} from './fixtures.js';
import {serve} from '@hono/node-server';
import {serveStatic} from '@hono/node-server/serve-static';
import {createApp} from '../../apps/platform-api/src/app.js';
import {DEMO_COMMUNITY} from '../../packages/testing/seed.js';
import {createLocalGuideCatalog} from '../../packages/public-guide-assets/node.js';
import {TENANT_CURSOR_TEST_KEY} from '../runtime/tenant-cursor-fixture.js';

// Per-test real discovery host: runs in the ordinary pinned default pass too.
export const test=base.extend<{discoveryOn:boolean}>({
  discoveryOn:[false,{option:true}],
  baseURL:async({baseURL,e2eAuthPool,discoveryOn},use)=>{
    if(!discoveryOn){await use(baseURL);return;}
    let app:ReturnType<typeof createApp>|undefined;
    const server=serve({hostname:'127.0.0.1',port:Number(process.env.FREEDOM_E2E_DISCOVERY_PORT??0),fetch:request=>app?app.fetch(request):new Response(null,{status:503})});
    try{
      if(!server.listening)await new Promise<void>((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
      const address=server.address();if(!address||typeof address==='string')throw Error('Discovery listener unavailable');
      const origin=`http://127.0.0.1:${address.port}`;
      app=createApp(e2eAuthPool,origin,'local',{communityDiscoveryEnabled:true,registrationCommunityId:DEMO_COMMUNITY,
        publicGuideAssets:await createLocalGuideCatalog('local'),tenantCursorSigningKey:TENANT_CURSOR_TEST_KEY});
      app.use('/*',serveStatic({root:'./apps/portal-web/dist'}));
      app.get('*',serveStatic({path:'./apps/portal-web/dist/index.html'}));
      await use(origin);
    }finally{
      if('closeAllConnections' in server)server.closeAllConnections();
      await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    }
  },
});

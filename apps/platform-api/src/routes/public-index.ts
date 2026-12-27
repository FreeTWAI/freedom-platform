import { Hono, type Context } from 'hono';
import type { Pool } from 'pg';
import { discoveryEventSql } from '../../../../modules/community/discovery-visibility.js';
import { resolvePublicCommunity } from '../../../../modules/community/member-services.js';
import { authRateLimit } from '../../../../modules/identity-membership/members.js';
import { listedSql } from '../../../../modules/shares/public-listing.js';
import { escapeHtml, robotsPolicy } from '../../../../packages/shared/html.js';
import { Problem } from '../../../../packages/shared/problem.js';
import type { FreedomEnv } from '../env.js';
import type { PlatformRuntime } from '../runtime.js';

function robotsText(env:FreedomEnv,origin:string){
  if(env!=='public')return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /agent-api/
Disallow: /client-api/
Disallow: /shop-api/
Disallow: /development-agent/
Disallow: /guild-tool-preview/
Disallow: /member-cards/
Disallow: /go/
Disallow: /pay/
Disallow: /google/callback
Disallow: /github/callback
Disallow: /ar/
Disallow: /liff
Disallow: /shops/*/cart
Disallow: /shops/*/checkout
Disallow: /shops/*/order-access
Disallow: /shops/*/orders/
Disallow: /shops/*/payment-return/
Sitemap: ${new URL('/sitemap.xml',origin).href}
`;
}

type Entry={path:string;lastmod?:Date};
export function sitemapXml(origin:string,entries:Entry[]){
  const urls=entries.map(({path,lastmod})=>`<url><loc>${escapeHtml(new URL(path,origin).href)}</loc>${lastmod?`<lastmod>${lastmod.toISOString()}</lastmod>`:''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

async function entries(pool:Pool,scope:string|null,origin:string,enabled:boolean){
  const pages:Entry[]=[{path:'/'},{path:'/rules'},{path:'/privacy'}];
  if(!scope)return pages;
  const shares=`UNION ALL (SELECT '/s/'||x.share_id AS path,x.created_at,greatest(x.created_at,x.public_listed_at) AS lastmod
    FROM shares x JOIN users leader ON leader.user_id=x.first_sharer_user_id
    WHERE ${listedSql} ORDER BY x.created_at DESC,x.share_id DESC LIMIT 4000)`;
  const {rows}=await pool.query<Entry>(`SELECT path,lastmod FROM (
    (SELECT '/events/'||e.event_id AS path,e.created_at,e.updated_at AS lastmod
     FROM community_events e JOIN users u ON u.user_id=e.organizer_ref
     WHERE e.community_id=$1 AND ${discoveryEventSql} ORDER BY e.created_at DESC,e.event_id DESC LIMIT 1000)
    ${enabled?shares:''}
  ) urls ORDER BY created_at DESC,path`,enabled?[scope,new URL(origin).hostname]:[scope]);
  return pages.concat(rows);
}

// Worker readiness can fail before Hono is mounted. Keep the same XML endpoint failure contract.
export function sitemapUnavailable(method:string,headers:Record<string,string>={}){
  return new Response(method==='HEAD'?null:'Service unavailable',{status:503,headers:{
    ...headers,'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Retry-After':'60',
  }});
}

export function createPublicIndexRoutes(pool:Pool,origin:string,env:FreedomEnv,
  runtime:Pick<PlatformRuntime,'communityDiscoveryEnabled'|'registrationCommunityId'>,network:(c:Context)=>string){
  const app=new Hono();
  app.get('/robots.txt',c=>{
    c.header('Cache-Control','no-store');
    return c.text(robotsText(env,origin));
  });
  app.get('/sitemap.xml',async c=>{
    c.header('Cache-Control','no-store');
    if(env!=='public')c.header('X-Robots-Tag',robotsPolicy(false));
    try{
      if(new URL(c.req.url).search)return c.text('Invalid query',422);
      let urls:Entry[]=[];
      if(env==='public'){
        await authRateLimit(pool,'public-sitemap-network',network(c),12,60);
        const scope=await resolvePublicCommunity(pool,runtime.registrationCommunityId());
        urls=await entries(pool,scope,origin,runtime.communityDiscoveryEnabled===true);
      }
      const xml=sitemapXml(origin,urls);
      c.header('Content-Type','application/xml; charset=utf-8');
      return c.body(xml);
    }catch(error){
      if(error instanceof Problem&&error.status===429)return c.text('Too many requests',429,{'Retry-After':'60'});
      return sitemapUnavailable(c.req.method);
    }
  });
  return app;
}

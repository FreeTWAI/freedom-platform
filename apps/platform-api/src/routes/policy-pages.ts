import {Hono} from 'hono';
import {renderPolicyPage,type PolicyFeatures} from '../../../../modules/community/policy-pages.js';
import type {PlatformEnv} from '../module-context.js';

export function createPolicyPageRoutes(origin:string,features:PolicyFeatures){
  const app=new Hono<PlatformEnv>();
  app.get('/rules',c=>c.html(renderPolicyPage('rules',origin,features),200));
  app.get('/privacy',c=>c.html(renderPolicyPage('privacy',origin,features),200));
  app.get('/terms',c=>c.redirect('/rules',301));
  return app;
}

import { Hono } from 'hono';
import type { Pool } from 'pg';
import { moduleCommand, type PlatformEnv } from '../module-context.js';
import { readWithMemberSession } from '../../../../packages/db/member-session.js';
import { positioningView,saveProfile,listTracks,listGuilds,changeGuildMembership,leaveGuildV2 } from '../../../../modules/positioning/service.js';
import {isGuildDirectoryKey,quickStartOnboarding} from '../../../../modules/positioning/onboarding.js';
import { communitySwitched, getPreferenceView, setCategoryPreference } from '../../../../modules/positioning/guild-categories.js';
import { searchGuildDirectory } from '../../../../modules/positioning/guild-search.js';
import { entryQuestionsForGuild } from '../../../../modules/positioning/guild-questions.js';
import { requireCondition } from '../../../../packages/shared/problem.js';

import { assessmentDefinition,assessmentLabels,onboardingView,saveAssessmentAnswers,evaluateSavedAssessment,completeOnboarding,guildDirectory,guildDirectoryLabels,guildPreferences,setSecondaryGuilds,setPrimaryGuild,listSkillBooks,createGuildApplication,listGuildApplications,listGuildAnswers,saveGuildAnswers } from '../../../../modules/positioning/onboarding.js';

export function createPositioningRoutes(pool:Pool,options:{guildLaunchpadEnabled?:boolean;communitySearchEnabled?:boolean}={}) {
  const app=new Hono<PlatformEnv>();
  app.get('/me/positioning',async c=>c.json(await positioningView(pool,c.get('actor'))));
  app.post('/me/positioning',async c=>{
    const profile=await saveProfile(pool,await moduleCommand(c));
    c.header('ETag',`"${profile.aggregate_version}"`);return c.json(profile,201);
  });
  app.get('/career-tracks',async c=>c.json({items:await listTracks(pool)}));
  app.get('/guilds',async c=>c.json({items:await listGuilds(pool,c.get('actor'))}));
  for(const action of ['join','leave'] as const)app.post(`/guilds/:key/${action}`,async c=>{
    const membership=await changeGuildMembership(pool,await moduleCommand(c),c.req.param('key'),action);
    c.header('ETag',`"${membership.aggregate_version}"`);return c.json(membership);
  });
  app.get('/assessment-definition',c=>{
    const params=new URL(c.req.url).searchParams;
    if(params.size===1&&params.get('projection')==='labels')return c.json(assessmentLabels());
    return c.json(assessmentDefinition());
  });
  app.get('/me/onboarding',async c=>c.json(await onboardingView(pool,c.get('actor'))));
  app.post('/me/onboarding/quick-start',async c=>c.json(await quickStartOnboarding(pool,await moduleCommand(c))));
  app.get('/me/guild-answers',async c=>{
    const params=new URL(c.req.url).searchParams;
    const includeQuestions=params.size===1&&params.get('projection')==='questions';
    if(includeQuestions){c.header('Cache-Control','private, no-store');c.header('Vary','Cookie');}
    return c.json(await listGuildAnswers(pool,c.get('actor'),includeQuestions));
  });
  app.post('/me/guild-answers/:guild_key',async c=>{
    const item=await saveGuildAnswers(pool,await moduleCommand(c),c.req.param('guild_key'));
    c.header('ETag',`"${item.aggregate_version}"`);return c.json(item);
  });
  for(const [action,fn] of [['answers',saveAssessmentAnswers],['evaluate',evaluateSavedAssessment],['complete',completeOnboarding]] as const)app.post(`/me/onboarding/${action}`,async c=>{
    const result=await fn(pool,await moduleCommand(c));
    if(result.draft)c.header('ETag',`"${result.draft.aggregate_version}"`);return c.json(result);
  });
  app.get('/guilds/directory',async c=>{
    const params=new URL(c.req.url).searchParams;
    const projection=params.size===1?params.get('projection'):null;
    const key=params.get('guild_key');
    const books=params.size===2&&params.get('projection')==='books'&&key&&isGuildDirectoryKey(key);
    if(params.has('view')||projection==='labels'||projection==='memberships'||projection==='questions'||projection==='cards'||books){
      c.header('Cache-Control','private, no-store');c.header('Vary','Cookie');c.header('X-Robots-Tag','noindex, nofollow');
    }
    if(params.has('view')){
      requireCondition(options.communitySearchEnabled===true&&options.guildLaunchpadEnabled===true,404,'not_found','找不到這個頁面。');
      return c.json(await searchGuildDirectory(pool,c.get('actor'),params));
    }
    if(projection==='labels'){
      const actor=c.get('actor');
      return c.json({items:await readWithMemberSession(pool,actor,q=>guildDirectoryLabels(q,actor))});
    }
    if(projection==='questions'){
      const guilds=await guildDirectoryLabels(pool,c.get('actor'));
      return c.json({items:guilds.map(({guild_key})=>({guild_key,entry_questions:entryQuestionsForGuild(guild_key)}))});
    }
    const items=await guildDirectory(pool,c.get('actor'),books?key:undefined);
    if(projection==='cards')return c.json({items:items.map(({entry_questions,...card})=>card)});
    if(projection==='memberships')return c.json({items:items.map(({guild_key,name,alias,membership})=>({
      guild_key,name,alias,membership:membership?{state:membership.state,member_tier:membership.member_tier}:null
    }))});
    return c.json({items});
  });
  app.get('/me/guild-preferences',async c=>{
    const actor=c.get('actor');
    const prefs=await readWithMemberSession(pool,actor,async q=>{
      const prefs=await guildPreferences(q,actor);
      if(options.guildLaunchpadEnabled&&await communitySwitched(q,actor.community_id))return {...prefs,compatibility:'legacy_projection' as const};
      return prefs;
    });
    return c.json(prefs);
  });
  if(options.guildLaunchpadEnabled){
    app.get('/me/guild-preferences/v2',async c=>{
      const view=await readWithMemberSession(pool,c.get('actor'),q=>getPreferenceView(q,c.get('actor')));
      c.header('ETag',`"${view.aggregate_version}"`);c.header('Cache-Control','private, no-store');return c.json(view);
    });
    app.post('/me/guild-preferences/v2/set',async c=>{
      const view=await setCategoryPreference(pool,await moduleCommand(c));
      c.header('ETag',`"${view.aggregate_version}"`);c.header('Cache-Control','private, no-store');return c.json(view);
    });
    app.post('/guilds/:key/leave-v2',async c=>{
      const result=await leaveGuildV2(pool,await moduleCommand(c),c.req.param('key'),c.req.header('X-Preference-Version'));
      c.header('ETag',`"${result.membership.aggregate_version}"`);c.header('Cache-Control','private, no-store');return c.json(result);
    });
  }
  app.post('/me/guild-preferences/secondary',async c=>{
    const result=await setSecondaryGuilds(pool,await moduleCommand(c));
    c.header('ETag',`"${result.aggregate_version}"`);return c.json(result);
  });
  app.post('/guilds/:key/primary',async c=>{
    const result=await setPrimaryGuild(pool,await moduleCommand(c),c.req.param('key'));
    c.header('ETag',`"${result.aggregate_version}"`);return c.json(result);
  });
  app.get('/me/skill-books',async c=>c.json({items:await listSkillBooks(pool,c.get('actor'))}));
  app.get('/guild-applications',async c=>c.json({items:await listGuildApplications(pool,c.get('actor'))}));
  app.post('/guild-applications',async c=>c.json(await createGuildApplication(pool,await moduleCommand(c)),201));
  return app;
}

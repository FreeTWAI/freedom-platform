import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { Pool } from 'pg';
import { agentOperation, isAgentObjectCommunity, type AgentOperation } from './agent-allowlist.js';
import { authenticateAgent,consumeAgentRequestBudget,recordAgentResponse } from '../../../modules/client-connections/agent-authority.js';
import { Problem,requireCondition } from '../../../packages/shared/problem.js';
import type { PlatformEnv } from './module-context.js';

export function matchAgentBoundaryOperation(
  method:string,
  routes:readonly {method:string;path:string}[],
  operations?:readonly AgentOperation[],
):AgentOperation|undefined {
  const route=routes.find(r=>r.method===method);
  return route&&agentOperation(method,route.path,operations);
}

/** Installed before ANY public, member, provider or admin handler. Hono's matched
 * route metadata, never a caller-supplied path/prefix, selects the capability. */
export function agentBoundary(pool:Pool,responseHeaders:(path:string)=>Record<string,string>,agentObjectCommunityEnabled=false):MiddlewareHandler<PlatformEnv> {
 return async(c,next)=>{
  const authorization=c.req.header('Authorization');
  // Claim every raw spelling of our credential, and leave all other lanes untouched.
  if(!authorization||!/fw_agent_/i.test(authorization))return next();
  for(const [name,value] of Object.entries(responseHeaders(c.req.path)))c.header(name,value);
  requireCondition(c.req.header('Cookie')===undefined,400,'ambiguous_credentials','請只使用一種登入憑證。');
  requireCondition(c.req.header('X-CSRF-Token')===undefined,400,'ambiguous_credentials','請只使用 Agent 金鑰。');
  const actor=await authenticateAgent(pool,authorization);
  try {
   const op=matchAgentBoundaryOperation(c.req.method,matchedRoutes(c));
   if(op&&isAgentObjectCommunity(op)&&!agentObjectCommunityEnabled)throw new Problem(404,'not_found','找不到這個頁面。');
   requireCondition(op&&actor.agent!.scopes.includes(op.scope),403,'scope_required','Agent 沒有這項操作權限。');
   actor.agent={...actor.agent!,scope:op.scope,operation:`${c.req.method} ${c.req.path}`,public_item:op.publicItem===true};
   requireCondition(!actor.onboarding_required||Boolean(actor.onboarding_completed_at),403,'onboarding_required','請先選擇主要公會。');
   if(c.req.method!=='GET')requireCondition(/^[A-Za-z0-9_-]{8,128}$/.test(c.req.header('Idempotency-Key')??''),400,'idempotency_required','請提供有效的 Idempotency-Key。');
   if(['shares.preview','shares.links','events.links','tools.identity'].includes(op.id))await consumeAgentRequestBudget(pool,actor);
   c.set('actor',actor);
   await next();
   await recordAgentResponse(pool,actor,c.res.status);
  } catch(error) {
   await recordAgentResponse(pool,actor,error instanceof Problem?error.status:500);
   throw error;
  }
 };
}

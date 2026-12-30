import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import ts from '@typescript/typescript6';

const entry=await readFile(new URL('../../apps/portal-web/src/skill-social.tsx',import.meta.url),'utf8');
const widget=await readFile(new URL('../../apps/portal-web/src/skill-social-widget.tsx',import.meta.url),'utf8');
const compile=(source:string)=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
async function flush(){for(let n=0;n<30;n++)await Promise.resolve();}
class Node extends EventTarget {
  isConnected=true;
  dataset={skillSocial:'social-post',repository:'https://github.com/example/book'};
  child={};
  hasAttribute(name:string){return name==='data-skill-social-compact';}
  contains(value:unknown){return value===this||value===this.child;}
}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(reason:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function loader(options:{fetch?:typeof fetch;guest?:boolean;nodes?:number;observer?:boolean;importer?:()=>unknown;renderer?:(node:Node,signal:AbortSignal)=>boolean}={}){
  const nodes=Array.from({length:options.nodes??1},()=>new Node());
  const document=Object.assign(new EventTarget(),{visibilityState:'visible',activeElement:null as unknown,querySelectorAll:(selector:string)=>selector==='[data-skill-social]'?nodes:[]});
  const window=new EventTarget();let notify!:(entries:{target:Node;isIntersecting:boolean}[])=>void;
  const observed:Node[]=[],unobserved:Node[]=[],renders:{node:Node;signal:AbortSignal}[]=[];let imports=0,observerOptions:unknown;
  class Observer{constructor(callback:typeof notify,settings:unknown){notify=callback;observerOptions=settings;}observe(node:Node){observed.push(node);}unobserve(node:Node){unobserved.push(node);}}
  // No AbortSignal statics such as AbortSignal.any: the entry must run on the iOS 16.4 build target.
  runInNewContext(compile(entry),{document,window,AbortController,setTimeout,clearTimeout,queueMicrotask,fetch:options.fetch??(async()=>Response.json(session)),IntersectionObserver:options.observer===false?undefined:Observer,
    require(path:string){assert.equal(path,options.guest?'./skill-social-guest':'./skill-social-widget');imports++;if(options.importer)return options.importer();return {enhanceSkillSocial:(node:Node,signal:AbortSignal)=>{renders.push({node,signal});return options.renderer?options.renderer(node,signal):true;}};}});
  return {nodes,document,window,observed,unobserved,renders,get imports(){return imports;},get observerOptions(){return observerOptions;},intersect(near=true,node=nodes[0]){notify([{target:node,isIntersecting:near}]);}};
}
test('public entry has no static runtime imports or JSX before the visibility boundary',()=>{
  const ast=ts.createSourceFile('skill-social.tsx',entry,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  assert.equal(ast.statements.filter(ts.isImportDeclaration).length,0);
  const calls:ts.CallExpression[]=[];function visit(node:ts.Node){if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword)calls.push(node);ts.forEachChild(node,visit);}visit(ast);
  assert.deepEqual(calls.map(call=>call.arguments[0].getText(ast)),["'./skill-social-widget'","'./skill-social-guest'"]);
});
test('offscreen public reading imports nothing; visible entries enhance exactly once',async()=>{
  const h=loader();await flush();assert.equal(h.imports,0);assert.equal(h.observed.length,1);assert.equal(JSON.stringify(h.observerOptions),JSON.stringify({rootMargin:'300px 0px'}));
  h.intersect(false);await flush();assert.equal(h.imports,0);
  h.intersect();h.intersect();await flush();assert.equal(h.imports,1);assert.equal(h.renders.length,1);assert.deepEqual(h.unobserved,h.nodes);
  h.intersect();h.nodes[0].dispatchEvent(new Event('focusin'));h.window.dispatchEvent(new Event('pageshow'));await flush();assert.equal(h.imports,1);
});
test('documents without a social block import nothing',async()=>{const h=loader({nodes:0});h.window.dispatchEvent(new Event('pageshow'));await flush();assert.equal(h.imports,0);assert.equal(h.observed.length,0);});
test('browsers without IntersectionObserver retain eager enhancement',async()=>{const h=loader({observer:false});await flush();assert.equal(h.renders.length,1);});
test('keyboard focus can load the same enhancement without intercepting link activation',async()=>{
  const h=loader();const focus=new Event('focusin',{cancelable:true});h.nodes[0].dispatchEvent(focus);await flush();assert.equal(h.renders.length,1);assert.equal(focus.defaultPrevented,false);
  const click=new Event('click',{cancelable:true});h.nodes[0].dispatchEvent(click);assert.equal(click.defaultPrevented,false);
});
test('a failed import leaves public links intact and a later focus can retry',async()=>{
  let failed=true,renders=0;const h=loader({importer:()=>{if(failed)throw Error('offline chunk');return {enhanceSkillSocial:()=>{renders++;return true;}};}});
  h.intersect();await flush();assert.equal(renders,0);assert.equal(h.unobserved.length,0);failed=false;
  h.nodes[0].dispatchEvent(new Event('focusin'));await flush();assert.equal(renders,1);assert.equal(h.imports,2);
});
test('unavailable session enhancement can be retried on a later visible entry',async()=>{
  let available=false;const h=loader({renderer:()=>available});h.intersect();await flush();assert.equal(h.unobserved.length,0);
  available=true;h.intersect(false);h.intersect();await flush();assert.equal(h.renders.length,2);assert.equal(h.unobserved.length,1);
});
test('hidden pages do not begin an import and restore a visible entry on return',async()=>{
  const h=loader();h.document.visibilityState='hidden';h.intersect();await flush();assert.equal(h.imports,0);
  h.document.visibilityState='visible';h.document.dispatchEvent(new Event('visibilitychange'));await flush();assert.equal(h.renders.length,1);
});
test('a pagehide during a pending session read aborts it; pageshow uses a fresh attempt',async()=>{
  const pending=deferred<Response>(),signals:AbortSignal[]=[];
  const h=loader({fetch:async(_,options)=>{
    signals.push(options!.signal!);
    return signals.length===1?pending.promise:Response.json(session);
  }});
  h.intersect();await flush();
  h.window.dispatchEvent(new Event('pagehide'));assert.equal(signals[0].aborted,true);
  h.window.dispatchEvent(new Event('pageshow'));pending.resolve(new Response(null,{status:204}));await flush();
  assert.equal(signals.length,2);assert.equal(signals[1].aborted,false);assert.equal(h.unobserved.length,1);
  assert.equal(h.renders.length,1);
});
test('leaving while discovery is queued prevents a widget mount',async()=>{
  const h=loader();h.intersect();h.window.dispatchEvent(new Event('pagehide'));await flush();assert.equal(h.renders.length,0);
  h.window.dispatchEvent(new Event('pageshow'));await flush();assert.equal(h.renders.length,1);
});
test('removed blocks never import or render',async()=>{const h=loader();h.nodes[0].isConnected=false;h.intersect();await flush();assert.equal(h.imports,0);});
test('focusout waits for the next focused element and does not replace another link in the same block',async()=>{
  const h=loader();h.document.activeElement=h.nodes[0].child;h.nodes[0].dispatchEvent(new Event('focusout'));await flush();assert.equal(h.imports,0);
  h.document.activeElement=null;h.nodes[0].dispatchEvent(new Event('focusout'));await flush();assert.equal(h.renders.length,1);
});

const session={user:{user_id:'synthetic-reader'},csrf_token:'synthetic-csrf'};
function renderer(){
  const node=new Node(),document={activeElement:null as unknown},renders:any[]=[];
  class PortalClient{csrfToken:string|null=null;}
  let flushing=false;
  const modules:Record<string,unknown>={
    './zod-csp':{},'react-dom':{flushSync:(callback:()=>void)=>{flushing=true;try{callback();}finally{flushing=false;}}},'react-dom/client':{createRoot:(target:unknown)=>{assert.equal(target,node);return {render:(value:unknown)=>{assert.equal(flushing,true,'the SSR replacement commits inside the same focus fence');renders.push(value);}};}},
    './api':{PortalClient},'./modules/GitHubSocial':{GitHubBookSocial:'book'},'./modules/GitHubSocialContext':{GitHubSocialProvider:'provider'},
    './modules/MemberECard':{},'./modules/SkillBookCover':{skillBookStarUrl:()=>node.dataset.repository},'react/jsx-runtime':{jsx:(type:unknown,props:unknown)=>({type,props})},
  };
  const exports:any={};runInNewContext(compile(widget),{exports,document,require:(path:string)=>{assert.ok(path in modules,path);return modules[path];}});
  return {node,document,renders,enhance:(signal=new AbortController().signal)=>exports.enhanceSkillSocial(node,signal,session) as boolean};
}
test('deferred member rendering retains the same session provider, widget and book return destination',()=>{
  const h=renderer();assert.equal(h.enhance(),true);
  assert.equal(h.renders[0].type,'provider');assert.equal(h.renders[0].props.session,session);assert.equal(h.renders[0].props.client.csrfToken,session.csrf_token);
  assert.equal(h.renders[0].props.children.type,'book');assert.equal(h.renders[0].props.children.props.returnTo,'/development/skills/social-post');
});
for(const status of [200,204,401])test(`optional session ${status} renders guest links without the member widget`,async()=>{
  const h=loader({guest:true,fetch:async(path,options)=>{
    assert.equal(path,'/api/v1/session/optional');assert.equal(options?.cache,'no-store');assert.equal(options?.credentials,'same-origin');
    return status===200?Response.json(null):new Response(null,{status});
  }});
  h.intersect();await flush();assert.equal(h.imports,1);assert.equal(h.renders.length,1);
});
for(const kind of [403,500,'network'] as const)test(`session failure ${kind} leaves the SSR fallback intact`,async()=>{
  let calls=0;const h=loader({fetch:async()=>{
    if(calls++)return Response.json(session);
    if(kind==='network')throw Error('offline');
    return new Response(null,{status:kind});
  }});
  h.intersect();await flush();assert.equal(h.imports,0);assert.equal(h.renders.length,0);
  h.intersect();await flush();assert.equal(h.renders.length,1);
});
test('focused, detached and cancelled SSR links are fenced at member commit',()=>{
  const h=renderer(),controller=new AbortController();controller.abort();
  assert.equal(h.enhance(controller.signal),false);
  h.document.activeElement=h.node.child;assert.equal(h.enhance(),false);
  h.document.activeElement=null;h.node.isConnected=false;assert.equal(h.enhance(),false);
  assert.equal(h.renders.length,0);h.node.isConnected=true;assert.equal(h.enhance(),true);
});
test('aborted or detached late session results cannot replace the public fallback',async()=>{
  for(const mode of ['abort','detach']){
    const pending=deferred<Response>();let signal:AbortSignal|undefined;
    const h=loader({fetch:async(_,options)=>{signal=options?.signal??undefined;return pending.promise;}});
    h.intersect();await flush();
    if(mode==='abort'){h.window.dispatchEvent(new Event('pagehide'));assert.ok(signal?.aborted);}
    else h.nodes[0].isConnected=false;
    pending.resolve(Response.json(session));await flush();assert.equal(h.imports,0);assert.equal(h.renders.length,0);
  }
});
test('focus acquired while a session is pending postpones replacement until a fresh attempt',async()=>{
  const pending=deferred<Response>();let reads=0;
  const h=loader({fetch:async()=>++reads===1?pending.promise:Response.json(session),renderer:node=>!node.contains(h.document.activeElement)});
  h.intersect();h.document.activeElement=h.nodes[0].child;pending.resolve(Response.json(session));await flush();assert.equal(h.unobserved.length,0);
  h.document.activeElement=null;h.nodes[0].dispatchEvent(new Event('focusout'));await flush();assert.equal(h.unobserved.length,1);assert.equal(reads,2);
});

test('the account panel and a delayed observer share one discovery and release it for the next focus',async()=>{
  let reads=0;
  const h=loader({fetch:async()=>{reads++;return reads===1?Response.json(session):new Response(null,{status:204});}});
  const panel=h.document as typeof h.document & {readSkillSession(signal:AbortSignal):Promise<unknown>};
  assert.deepEqual(await panel.readSkillSession(new AbortController().signal),session);
  h.intersect();await flush();
  assert.equal(reads,1);assert.equal(h.renders.length,1);
  assert.equal(await panel.readSkillSession(new AbortController().signal),null);assert.equal(reads,2);
});

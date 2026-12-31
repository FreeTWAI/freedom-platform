import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {createRequire} from 'node:module';
import {transformSync} from 'esbuild';
import React from 'react';
import {ApiError} from '../../apps/portal-web/src/api';
class HostNode {
  [key: string]: any;
  parentNode: HostNode | null = null;
  childNodes: HostNode[] = [];
  attributes: Record<string, string> = {};
  style = {setProperty() {}, removeProperty() {}};
  listeners: Record<string, Function[]> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  constructor(public nodeType: number, public nodeName: string, public ownerDocument: any) {
    if (nodeType === 1) this.tagName = nodeName;
  }
  appendChild(node: HostNode) {
    node.parentNode?.removeChild(node); this.childNodes.push(node); node.parentNode = this; return node;
  }
  removeChild(node: HostNode) {
    const index = this.childNodes.indexOf(node); assert.notEqual(index, -1);
    this.childNodes.splice(index, 1); node.parentNode = null; return node;
  }
  insertBefore(node: HostNode, before: HostNode) {
    node.parentNode?.removeChild(node); const index = this.childNodes.indexOf(before); assert.notEqual(index, -1);
    this.childNodes.splice(index, 0, node); node.parentNode = this; return node;
  }
  setAttribute(key: string, value: unknown) {this.attributes[key] = String(value);}
  removeAttribute(key: string) {delete this.attributes[key];}
  getAttribute(key: string) {return this.attributes[key] ?? null;}
  setAttributeNS(_namespace: string, key: string, value: unknown) {this.setAttribute(key, value);}
  addEventListener(type: string, fn: Function) {(this.listeners[type] ??= []).push(fn);}
  removeEventListener(type: string, fn: Function) {this.listeners[type] = (this.listeners[type] ?? []).filter(item => item !== fn);}
  get firstChild(): HostNode | null {return this.childNodes[0] ?? null;}
  get lastChild(): HostNode | null {return this.childNodes.at(-1) ?? null;}
  get nextSibling(): HostNode | null {return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null;}
  get textContent(): string {return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(node => node.textContent).join('');}
  set textContent(value: string) {this.childNodes.forEach(node => {node.parentNode = null;}); this.childNodes = []; if (value) this.appendChild(this.ownerDocument.createTextNode(String(value)));}
  get options() {return this.childNodes;}
  get src() {return this.attributes.src ?? '';}
  set src(value: string) {this.attributes.src = String(value);}
  contains(node: HostNode): boolean {return node === this || this.childNodes.some(child => child.contains(node));}
}
class HostDocument extends HostNode {
  constructor() {
    super(9, '#document', null); this.ownerDocument = this;
    this.documentElement = new HostNode(1, 'HTML', this); this.body = new HostNode(1, 'BODY', this);
    this.appendChild(this.documentElement); this.documentElement.appendChild(this.body); this.activeElement = this.body;
  }
  createElement(name: string) {return new HostNode(1, name.toUpperCase(), this);}
  createElementNS(namespace: string, name: string) {const node = this.createElement(name); node.namespaceURI = namespace; return node;}
  createTextNode(value: string) {const node = new HostNode(3, '#text', this); node.nodeValue = value; return node;}
}
const document = new HostDocument();
const scheduled = new Map<number,Function>();let nextTimer=0;
const windowListeners=new Map<string,Set<Function>>();
const window = {location:{origin:'https://fixture.invalid'},setTimeout(fn:Function){const id=++nextTimer;scheduled.set(id,fn);return id;},clearTimeout(id:number){scheduled.delete(id);},open(){throw Error('No external navigation permitted');},document, HTMLElement: HostNode, HTMLIFrameElement: class {}, addEventListener(t:string,fn:Function){if(!windowListeners.has(t))windowListeners.set(t,new Set());windowListeners.get(t)!.add(fn);}, removeEventListener(t:string,fn:Function){windowListeners.get(t)?.delete(fn);}, dispatchEvent(e:{type:string}){for(const fn of [...(windowListeners.get(e.type)??[])])fn(e);}, get event() {return undefined;}};
document.defaultView = window;
Object.assign(globalThis, {document, window, HTMLElement: HostNode, Node: HostNode, IS_REACT_ACT_ENVIRONMENT: true});
// Initialize ReactDOM after installing its synthetic host, in this test process.
const require = createRequire(import.meta.url);
const {createRoot} = require('react-dom/client') as typeof import('react-dom/client');
const {flushSync} = require('react-dom') as typeof import('react-dom');
const flush = (fn: () => void) => React.act(() => flushSync(fn));


HostNode.prototype.closest = function () { return null; };
HostNode.prototype.showModal = function () { this.open = true; };
HostNode.prototype.close = function () { this.open = false; };
HostNode.prototype.focus = function () { this.ownerDocument.activeElement = this; };
HostNode.prototype.select = function () {};
const base = fileURLToPath(new URL('../../',import.meta.url));
const effects:{copies:string[];shares:any[]}={copies:[],shares:[]};
const navigator={clipboard:{async writeText(value:string){effects.copies.push(value);}},async share(value:any){effects.shares.push(value);}};
const descendants=(node:HostNode):HostNode[]=>[node,...node.childNodes.flatMap(descendants)];
const props=(node:HostNode)=>node[Object.keys(node).find(k=>k.startsWith('__reactProps$'))!];
const modules=new Map<string,any>();
function compile(relative:string):any{
 const file=path.resolve(base,relative);if(modules.has(file))return modules.get(file);
 const module={exports:{} as any};modules.set(file,module.exports);
 const raw=readFileSync(file,'utf8');
 runInNewContext(transformSync(raw,{loader:relative.endsWith('.tsx')?'tsx':'ts',format:'cjs',jsx:'automatic'}).code,{module,exports:module.exports,crypto:webcrypto,Intl,URL,URLSearchParams,Event,Error,setTimeout,clearTimeout,window,document,navigator,console,fetch(){throw Error('No real network permitted');},require(name:string){
 if(name==='react')return React;
 if(name==='react/jsx-runtime')return require(name);
 if(name==='../api')return {ApiError};
 if(name.endsWith('.css'))return {};
 if(relative.endsWith('/AccountSettingsPanel.tsx')){
  if(name==='./Membership')return {MemberCard:({member}:any)=>React.createElement('output',{'data-avatar':member.avatar_url},member.nickname),Status:()=>null,identityLabels:{},contactLabels:{}};
  // Mount the real settings owner and share editor, omitting unrelated sibling editors.
  if(!['./OpenedDetails','./account-settings-view','./account-settings-leave','../portal-route','./shared','./MemberShare','./authoring-drafts','./member-labels'].includes(name))return new Proxy({},{get:()=>()=>null});
 }
 if(name.startsWith('.')){
  const resolved=path.resolve(path.dirname(file),name);const target=[resolved,resolved+'.ts',resolved+'.tsx'].find(existsSync);assert(target,`missing dependency ${name}`);return compile(path.relative(base,target));
 }
 if(name==='qrcode'||name==='react-dom')return require(name);
 throw Error('Unexpected dependency: '+name);
 }});modules.set(file,module.exports);return module.exports;
}
const {OpenedDetails}=compile('apps/portal-web/src/modules/OpenedDetails.tsx');

function disclosure(t:TestContext,initialOpen?:boolean){
 const container=document.createElement('div'),root=createRoot(container as unknown as HTMLElement);
 t.after(()=>{flush(()=>root.unmount());});
 const render=(open?:boolean)=>flush(()=>root.render(React.createElement(OpenedDetails,
   {open,summary:React.createElement('summary',null,'More')},React.createElement('input'))));
 render(initialOpen);
 return {details:container.firstChild!,render};
}

test('OpenedDetails mounts on the first toggle and keeps the same body after closing',t=>{
 const {details}=disclosure(t),summary=details.firstChild!;
 assert.equal(summary.nodeName,'SUMMARY');
 assert.equal(details.childNodes.length,1,'closed body must not mount');
 const toggle=(open:boolean)=>flush(()=>{
   details.open=open;
   props(details).onToggle({currentTarget:details});
 });
 toggle(true);
 const input=details.lastChild!;
 assert.equal(input.nodeName,'INPUT');
 toggle(false);
 assert.equal(details.childNodes.length,2,'closing must keep the mounted body');
 toggle(true);
 assert.equal(details.firstChild,summary);
 assert.equal(details.lastChild,input);
});

test('OpenedDetails honors initial and subsequent open props before a native toggle',t=>{
 assert.equal(disclosure(t,true).details.lastChild?.nodeName,'INPUT');
 const {details,render}=disclosure(t,false);
 assert.equal(details.childNodes.length,1);
 render(true);
 const input=details.lastChild!;
 assert.equal(input.nodeName,'INPUT');
 render(false);
 assert.equal(details.lastChild,input);
});

const {AccountPanel}=compile('apps/portal-web/src/modules/AccountSettingsPanel.tsx');
const {loadOwnCard}=compile('apps/portal-web/src/modules/member-labels.ts');
const {setSharingDraftAccount}=compile('apps/portal-web/src/modules/authoring-drafts.ts');
const {MemberCardShareActions}=compile('apps/portal-web/src/modules/MemberCardShareActions.tsx');
const ID='30000000-0000-4000-8000-000000000001',OTHER='30000000-0000-4000-8000-000000000002';
const profile={source:'contact:github',platform:'github',label:'GitHub',handle:'fixture',url:'https://example.invalid/fixture',shown:true};
const initialSettings=()=>({enabled:true,include_avatar:false,aggregate_version:1,share_path:'/member-cards/'+'a'.repeat(43),design:'calm',headline:'已保存的介紹' as string|null,links:[],show_profile_links:true,profile_link_prefs:{},profile_links:[{...profile}]});
// This is a minimal DOM-shaped host for real React/ReactDOM, not a browser.
// It invokes only handlers on mounted, enabled, visible controls and enforces modal containment.
// Transport, clipboard, system sharing, timers and navigation are local fakes.
const avatar=(id:string)=>`/api/v1/members/${id}/avatar?v=1`;
const account=(id:string)=>({user_id:id,nickname:id===ID?'合成會員':'新會員',avatar:{avatar_url:avatar(id)},aggregate_version:7,login_email:'test@example.test',
 contacts:Object.fromEntries(['email','discord','github','line'].map(k=>[k,{value:'',audiences:[]}]))});
const card=(id:string)=>({user_id:id,nickname:account(id).nickname,primary_guild:{name:'合成公會'},capabilities:['skill'],avatar_url:avatar(id)});
const definition={capability_categories:[{options:[{id:'skill',label:'能力名稱'}]}],equipment_categories:[]};
function fixture(t:TestContext){
 const requests:any[]=[],container=document.createElement('div');document.body.appendChild(container);const root=createRoot(container as unknown as HTMLElement);
 const transport=(method:string)=>(url:string,body?:any,options?:any)=>new Promise((resolve,reject)=>requests.push({method,path:url,body,options,resolve,reject}));
 const client={sessionGeneration:1,get:transport('GET'),post:transport('POST')};
 let activeClient=client,key='owner:1',mounted=true;
 const render=(next=activeClient,nextKey=key,id=ID)=>{
   activeClient=next;key=nextKey;setSharingDraftAccount(id,next.sessionGeneration);
   flush(()=>root.render(React.createElement(AccountPanel,{client:activeClient,key,session:{user:{user_id:id}}})));
   const share=descendants(container).find(node=>node.getAttribute('data-settings-view')==='cardSharing')!;
   if(!props(share).open)flush(()=>props(share.firstChild!).onClick({preventDefault(){}}));
 };
 const unmount=()=>{if(mounted){flush(()=>root.unmount());document.body.removeChild(container);mounted=false;}};t.after(()=>{unmount();scheduled.clear();effects.copies=[];effects.shares=[];});
 render();
 const all=(f:(n:HostNode)=>boolean)=>descendants(document.body).filter(f),find=(f:(n:HostNode)=>boolean)=>all(f)[0];
 const openCard=()=>{
   const details=find(n=>n.nodeName==='SUMMARY'&&n.textContent==='查看目前的會員名片')!.parentNode!;
   details.open=true;
   flush(()=>props(details).onToggle({currentTarget:details}));
 };
 const button=(text:string)=>find(n=>n.nodeName==='BUTTON'&&n.textContent===text)!;
 const assertReachable=(node:HostNode)=>{assert(node,'node exists');assert(document.body.contains(node),'node is in current rendered tree (the share dialog is portaled to body)');assert(!props(node).disabled,'node is enabled');for(let n:HostNode|null=node;n;n=n.parentNode){assert(!props(n)?.hidden,'node ancestor is not hidden');if(n.nodeName==='DIALOG')assert(n.open,'dialog is open');}const modal=find(n=>n.nodeName==='DIALOG'&&n.open);if(modal)assert(modal.contains(node),'cannot interact behind modal');};
 const click=(node:HostNode)=>{assertReachable(node);assert(['BUTTON','A'].includes(node.nodeName));let prevented=false;flush(()=>props(node).onClick?.({preventDefault(){prevented=true;}}));return prevented;};
 const designButton=(name:string)=>find(n=>n.nodeName==='BUTTON'&&(n.getAttribute('class')??'').includes('ecard-design-option')&&n.textContent===name)!;
 const design=(name:string)=>{click(designButton(name));};
 const activeDesign=()=>all(n=>n.nodeName==='BUTTON'&&(n.getAttribute('class')??'').includes('ecard-design-option')&&n.getAttribute('aria-pressed')==='true')[0]?.textContent??'';
 const headlineText=()=>find(n=>n.nodeName==='DIV'&&n.getAttribute('class')==='field'&&n.childNodes[0]?.textContent==='一句話介紹')?.childNodes[1]?.textContent??'';
 const headlineLink=()=>find(n=>n.nodeName==='A'&&n.getAttribute('href')==='#me/settings?view=page');
 const check=(label:string,checked:boolean)=>{const node=find(n=>n.nodeName==='INPUT'&&n.getAttribute('aria-label')===label)!;assertReachable(node);flush(()=>props(node).onChange({target:{checked}}));};
 const settle=async(request:any,value:any,reject=false)=>{await React.act(async()=>{request[reject?'reject':'resolve'](value);await new Promise(r=>setImmediate(r));});};
 const pending=(method:string,url:string)=>requests.filter(r=>r.method===method&&r.path===url);
 const start=async(settings=initialSettings(),id=ID,failPreview=false)=>{
   await settle(pending('GET','/me/member-card-share').at(-1),settings);
   await settle(pending('GET','/me/account').at(-1),failPreview?new ApiError({status:503,message:'Preview unavailable'}):account(id),failPreview);
   if(!failPreview){await settle(pending('GET',`/members/${id}`).at(-1),card(id));await settle(pending('GET','/assessment-definition').at(-1),definition);}
 };
 const openLink=()=>find(n=>n.nodeName==='A'&&n.getAttribute('class')==='btn btn-ghost'&&n.getAttribute('href')?.includes('/member-cards/'))!;
 const status=()=>find(n=>n.getAttribute('class')==='ecard-save-status')!.textContent;
 const state=()=>({status:status(),design:activeDesign(),headline:headlineText(),downloadDisabled:!!props(button('下載名片 PNG')).disabled,openDisabled:openLink().getAttribute('aria-disabled')==='true',shareDisabled:!!props(button('分享名片')).disabled,promotionRequests:pending('POST','/promotion/links').length,copies:effects.copies.length,shares:effects.shares.length});
 const share=async(kind:'copy'|'share'='copy')=>{
  click(button('分享名片'));const req=pending('POST','/promotion/links').at(-1);assert(req);assert.equal(JSON.stringify(req.body),JSON.stringify({kind:'member_card',target:activeClient===client?ID:OTHER}));
  await settle(req,{path:'/go/fixture123',points:{week:0,all:0}});click(button(kind==='copy'?'複製連結':'分享'));await React.act(async()=>{await new Promise(r=>setImmediate(r));});return req;
 };
 const close=()=>click(find(n=>n.nodeName==='BUTTON'&&n.getAttribute('aria-label')==='關閉分享')!);
 return{client,requests,container,render,unmount,openCard,all,find,button,click,design,activeDesign,headlineText,headlineLink,check,settle,pending,start,openLink,status,state,share,close};
}
function assertShareBlocked(h:ReturnType<typeof fixture>){
 const button=h.button('分享名片');assert(button);assert.equal(props(button).disabled,true);assert.equal(props(button).onClick,undefined);
 assert.equal(h.all(n=>n.nodeName==='DIALOG').length,0,'blocked wrapper does not mount sharing dialog');assert.equal(h.pending('POST','/promotion/links').length,0);assert.equal(effects.copies.length,0);assert.equal(effects.shares.length,0);
}
function preview(h:ReturnType<typeof fixture>){return h.find(n=>n.nodeName==='ARTICLE'&&(n.getAttribute('class')??'').split(' ').includes('ecard'))!;}
test('the topbar, settings and preview share one mount read each and wait for labels',async t=>{
 const h=fixture(t),owner=loadOwnCard(h.client,ID);
 await h.settle(h.pending('GET','/me/member-card-share')[0],initialSettings());
 await h.settle(h.pending('GET','/me/account')[0],account(ID));
 await h.settle(h.pending('GET',`/members/${ID}`)[0],card(ID));
 assert.equal(await owner,await loadOwnCard(h.client,ID));
 assertShareBlocked(h);
 await h.settle(h.pending('GET','/assessment-definition')[0],definition);
 assert.match(preview(h).textContent,/能力名稱/);
 for(const path of [`/members/${ID}`,'/me/account','/assessment-definition'])assert.equal(h.pending('GET',path).length,1,path);
});

test('post-save reload reads a fresh account and card independently of the profile event',async t=>{
 const h=fixture(t);await h.start();
 h.openCard();
 const input=h.find(n=>n.getAttribute('data-guide-anchor')==='account:display-name')!;
 const form=h.find(n=>n.getAttribute('aria-label')==='修改個人資料')!;
 flush(()=>props(input).onChange({target:{value:'修改名字'}}));
 flush(()=>props(form).onSubmit({preventDefault(){}}));
 const write=h.pending('POST','/me/account')[0];
 assert.equal(write.options.ifMatch,7);
 await h.settle(write,{...account(ID),nickname:write.body.nickname,aggregate_version:8});
 // The preview is still waiting for its own account read when the panel reloads.
 assert.equal(h.pending('GET','/me/account').length,3);
 const cards=h.pending('GET',`/members/${ID}`);
 assert.equal(cards.length,2,'the panel must fetch the card again after saving');
 await h.settle(cards[1],{...card(ID),nickname:'重新讀取的名片'});
 await h.settle(h.pending('GET','/me/account')[2],{...account(ID),nickname:'已儲存',aggregate_version:8});
 assert.equal(props(input).value,'已儲存');
 assert.equal(h.find(n=>n.nodeName==='OUTPUT')?.textContent,'重新讀取的名片');
});

for(const event of ['focus','freedom-profile-updated','freedom-social-links-updated'])test(`${event} reloads preview data independently of a pending mount`,async t=>{
 const h=fixture(t);
 await h.settle(h.pending('GET','/me/member-card-share')[0],initialSettings());
 flush(()=>window.dispatchEvent({type:event}));
 for(const [path,data] of [['/me/account',account(ID)],[`/members/${ID}`,{...card(ID),nickname:'最新名片'}],['/assessment-definition',definition]] as const){
  const reads=h.pending('GET',path);assert.equal(reads.length,2,path);
  await h.settle(reads[1],data);
 }
 assert.match(preview(h).textContent,/最新名片/);
 await h.settle(h.pending('GET','/me/account')[0],account(ID));
 await h.settle(h.pending('GET',`/members/${ID}`)[0],card(ID));
 await h.settle(h.pending('GET','/assessment-definition')[0],definition);
 assert.match(preview(h).textContent,/最新名片/);
});

test('mount results cannot enable sharing while a newer preview refresh is pending',async t=>{
 const h=fixture(t);
 await h.settle(h.pending('GET','/me/member-card-share')[0],initialSettings());
 flush(()=>window.dispatchEvent({type:'focus'}));
 await h.settle(h.pending('GET','/me/account')[0],account(ID));
 await h.settle(h.pending('GET',`/members/${ID}`)[0],card(ID));
 await h.settle(h.pending('GET','/assessment-definition')[0],definition);
 assertShareBlocked(h);
});

test('failed shared reads leave sharing disabled and retry on the next mount',async t=>{
 const h=fixture(t);
 await h.settle(h.pending('GET','/me/member-card-share')[0],initialSettings());
 for(const path of ['/me/account',`/members/${ID}`,'/assessment-definition'])await h.settle(h.pending('GET',path)[0],Error('offline'),true);
 assertShareBlocked(h);
 h.render(h.client,'reopened');
 await h.start();
 for(const path of ['/me/account',`/members/${ID}`,'/assessment-definition'])assert.equal(h.pending('GET',path).length,2,path);
 assert.equal(h.state().shareDisabled,false);
});

test('retrying a failed card read enables the already open share preview',async t=>{
 const h=fixture(t);
 await h.settle(h.pending('GET','/me/member-card-share')[0],initialSettings());
 await h.settle(h.pending('GET','/me/account')[0],account(ID));
 await h.settle(h.pending('GET','/assessment-definition')[0],definition);
 await h.settle(h.pending('GET',`/members/${ID}`)[0],Error('offline'),true);
 assertShareBlocked(h);
 h.click(h.button('重新載入我的資料'));
 await h.settle(h.pending('GET','/me/account')[1],account(ID));
 await h.settle(h.pending('GET',`/members/${ID}`)[1],card(ID));
 assert.equal(h.pending('GET',`/members/${ID}`).length,2);
 assert.equal(h.state().shareDisabled,false);
});

test('a failed label read alone still shows the preview with raw capability IDs and allows sharing',async t=>{
 const h=fixture(t);
 await h.settle(h.pending('GET','/me/member-card-share')[0],initialSettings());
 await h.settle(h.pending('GET','/me/account')[0],account(ID));
 await h.settle(h.pending('GET',`/members/${ID}`)[0],card(ID));
 await h.settle(h.pending('GET','/assessment-definition')[0],Error('offline'),true);
 assert.match(preview(h).textContent,/skill/);
 assert.equal(h.state().shareDisabled,false);
});

test('switching member IDs within a generation clears the panel and preview, including late replies',async t=>{
 const h=fixture(t);await h.start({...initialSettings(),include_avatar:true});
 assert.match(preview(h).textContent,/合成會員/);
 assert.equal(h.find(n=>n.nodeName==='IMG')?.src,avatar(ID));
 flush(()=>window.dispatchEvent({type:'focus'}));
 const pending=h.pending('GET','/me/account').at(-1);
 h.render(h.client,'owner:1',OTHER);
 assert(!h.container.textContent.includes('合成會員'));
 assert(!h.find(n=>n.src===avatar(ID)));
 assert.equal(h.pending('GET',`/members/${OTHER}`).length,1,'a different user ID needs its own card');
 await h.start({...initialSettings(),include_avatar:true},OTHER);
 await h.settle(pending,account(ID));
 assert.equal(h.pending('GET',`/members/${ID}`).length,1,'an old account response cannot start a card request under the next login');
 h.openCard();
 assert.equal(h.find(n=>n.nodeName==='OUTPUT')?.getAttribute('data-avatar'),avatar(OTHER));
 assert.equal(props(h.find(n=>n.getAttribute('data-guide-anchor')==='account:display-name')!).value,'新會員');
 assert.match(preview(h).textContent,/新會員/);
 assert.equal(h.find(n=>n.nodeName==='IMG')?.src,avatar(OTHER));
 assert(!h.container.textContent.includes('合成會員'));
});

test('a saved card retains the full promotion dialog, copy and system-share flow',async t=>{
 const h=fixture(t);await h.start();assert(!h.state().downloadDisabled&&!h.state().openDisabled&&!h.state().shareDisabled);await h.share();
 assert.deepEqual(effects.copies,['一起加入自由工坊，找到夥伴、學習與創作。\nhttps://fixture.invalid/go/fixture123']);h.close();assert.equal(document.activeElement,h.button('分享名片'));await h.share('share');assert.equal(effects.shares.length,1);assert.equal(effects.shares[0].url,'https://fixture.invalid/go/fixture123');assert.equal(h.pending('POST','/me/member-card-share').length,0);
});
test('read-only headline links to #me/settings?view=page and lacks duplicate input',async t=>{
 const h=fixture(t);await h.start();
 assert.equal(h.all(n=>n.nodeName==='INPUT'&&Boolean(n.parentNode?.textContent.includes('一句話介紹'))).length,0);
 assert.equal(h.headlineText(),'已保存的介紹');assert.equal(h.headlineLink()?.textContent,'到公開個人頁編輯');
 assert.equal(h.pending('GET','/me/profile-publication').length,0);
 assert(preview(h).textContent.includes('已保存的介紹'));
 h.render(h.client,'cleared-row');await h.start({...initialSettings(),headline:null,aggregate_version:2});
 assert.equal(h.headlineText(),'尚未設定');assert(!preview(h).textContent.includes('已保存的介紹'));
});
for(const change of ['design','profile-field'])test(`${change}: pending save blocks sharing without changing the queued save`,async t=>{
 const h=fixture(t);await h.start();if(change==='design'){h.design('工坊誌');assert.equal(preview(h).getAttribute('data-design'),'editorial');}else{h.check('顯示 GitHub 在名片上',false);assert(!preview(h).textContent.includes('GitHub'));}
 const save=h.pending('POST','/me/member-card-share')[0];assert(save);assert(h.status().includes('儲存中'));assert(h.state().downloadDisabled&&h.state().openDisabled);assert(h.click(h.openLink()),'existing open action still prevents navigation');assertShareBlocked(h);assert.equal(h.pending('POST','/me/member-card-share').length,1);assert.equal(save.body.enabled,true);assert.equal(save.body.rotate,false);
 await h.settle(save,{...initialSettings(),...save.body,profile_links:change==='profile-field'?[{...profile,shown:false}]:[{...profile}],aggregate_version:2});assert(!h.state().shareDisabled);await h.share();assert.equal(effects.copies.length,1);
});
for(const change of ['design','profile-field'])test(`${change}: known rejection stays blocked until an explicit retry succeeds`,async t=>{
 const h=fixture(t);await h.start();if(change==='design'){h.design('工坊誌');}else h.check('顯示 GitHub 在名片上',false);
 await h.settle(h.pending('POST','/me/member-card-share')[0],new ApiError({status:422,message:'設定未保存（合成已知拒絕）'}),true);
 assert(h.status().includes('設定未保存'));assert(h.state().downloadDisabled&&h.state().openDisabled);assertShareBlocked(h);assert.equal(h.pending('POST','/me/member-card-share').length,1);
 h.click(h.button('重試'));assertShareBlocked(h);const retry=h.pending('POST','/me/member-card-share')[1];assert(retry);await h.settle(retry,{...initialSettings(),...retry.body,aggregate_version:2});assert(h.status().includes('已自動儲存'));await h.share('share');assert.equal(effects.shares.length,1);
});
test('an older save ACK cannot reopen sharing while the newer visible design is still pending',async t=>{
 const h=fixture(t);await h.start();h.design('工坊誌');const first=h.pending('POST','/me/member-card-share')[0];h.design('夜空');assertShareBlocked(h);
 await h.settle(first,{...initialSettings(),...first.body,aggregate_version:2});assert.equal(h.activeDesign(),'夜空');assertShareBlocked(h);const second=h.pending('POST','/me/member-card-share')[1];assert(second);assert.equal(second.body.design,'night');
 await h.settle(second,{...initialSettings(),...second.body,aggregate_version:3});assert(h.status().includes('已自動儲存'));await h.share();
});
test('missing preview target cannot share, even when settings are saved',async t=>{
 const h=fixture(t);await h.start(initialSettings(),ID,true);assertShareBlocked(h);assert(h.state().downloadDisabled);
});
test('close and reopen after a confirmed save discards old link responses',async t=>{
 const h=fixture(t);await h.start();h.click(h.button('分享名片'));const old=h.pending('POST','/promotion/links')[0];h.close();await h.settle(old,{path:'/go/old-closed',points:{week:0,all:0}});assert(!h.container.textContent.includes('/go/old-closed'));assert.equal(effects.copies.length,0);
 await h.share();assert.equal(h.pending('POST','/promotion/links').length,2);assert.equal(effects.copies.length,1);
});
test('editor remount rereads stored settings rather than retaining a rejected draft',async t=>{
 const h=fixture(t);await h.start();h.design('工坊誌');await h.settle(h.pending('POST','/me/member-card-share')[0],new ApiError({status:422,message:'已知拒絕'}),true);assertShareBlocked(h);
 h.render(h.client,'editor-reopened');await h.start();assert.equal(h.activeDesign(),'清新');assert(!h.state().downloadDisabled&&!h.state().openDisabled);await h.share();
});
for(const replacementKind of ['client','session'])test(`keyed ${replacementKind} replacement drops the old draft and ignores its late ACK`,async t=>{
 const h=fixture(t);await h.start();h.design('工坊誌');assertShareBlocked(h);const old=h.pending('POST','/me/member-card-share')[0];h.client.sessionGeneration++;
 const transport=(method:string)=>(url:string,body?:any,options?:any)=>new Promise((resolve,reject)=>h.requests.push({method,path:url,body,options,resolve,reject}));
 const replacement=replacementKind==='client'?{sessionGeneration:2,get:transport('GET'),post:transport('POST')}:h.client;
 const id=replacementKind==='client'?OTHER:ID;h.render(replacement,'owner:2',id);await h.start({...initialSettings(),design:'workshop',share_path:'/member-cards/'+'b'.repeat(43)},id);
 await h.settle(old,{...initialSettings(),design:'editorial',aggregate_version:2});assert.equal(h.activeDesign(),'工坊');await h.share();assert.equal(h.pending('POST','/promotion/links').at(-1).body.target,id);
});
test('unmount during a pending save has no promotion side effects after the late response',async t=>{
 const h=fixture(t);await h.start();h.design('工坊誌');assertShareBlocked(h);const save=h.pending('POST','/me/member-card-share')[0];h.unmount();await h.settle(save,{...initialSettings(),...save.body,aggregate_version:2});assert.equal(h.container.childNodes.length,0);assert.equal(h.pending('POST','/promotion/links').length,0);assert.equal(effects.copies.length,0);assert.equal(effects.shares.length,0);
});
test('unmount during promotion loading does not copy or share its late link',async t=>{
 const h=fixture(t);await h.start();h.click(h.button('分享名片'));const link=h.pending('POST','/promotion/links')[0];h.unmount();await h.settle(link,{path:'/go/late-link',points:{week:0,all:0}});assert.equal(h.container.childNodes.length,0);assert.equal(effects.copies.length,0);assert.equal(effects.shares.length,0);
});
for(const flags of [{pending:true,blocked:false},{pending:false,blocked:true},{pending:true,blocked:true},{pending:false,blocked:false}])test(`wrapper honors pending=${flags.pending} and blocked=${flags.blocked} independently`,t=>{
 const writes:any[]=[];const client={post:(...args:any[])=>{writes.push(args);return new Promise(()=>{});}};
 const container=document.createElement('div');document.body.appendChild(container);const root=createRoot(container as unknown as HTMLElement);t.after(()=>{flush(()=>root.unmount());document.body.removeChild(container);});
 flush(()=>root.render(React.createElement(MemberCardShareActions,{client,target:ID,title:'名片',url:'https://fixture.invalid/member-cards/'+'a'.repeat(43),...flags})));
 const button=descendants(container).find(n=>n.nodeName==='BUTTON'&&n.textContent==='分享名片')!;assert(button);
 const inactive=flags.pending||flags.blocked;assert.equal(!!props(button).disabled,inactive);
 if(inactive){assert.equal(props(button).onClick,undefined);assert.equal(descendants(document.body).some(n=>n.nodeName==='DIALOG'),false);assert.equal(writes.length,0);}else{assert.equal(props(button).disabled,undefined);flush(()=>props(button).onClick());assert.equal(writes.length,1);assert.equal(writes[0][0],'/promotion/links');}
});
test('freedom-profile-updated reloads server headline from member-card-share without client-side bio copy',async t=>{
 const h=fixture(t);await h.start();
 assert.equal(h.pending('GET','/me/profile-publication').length,0);
 assert.equal(h.pending('POST','/me/member-card-share').length,0);
 await React.act(async()=>{window.dispatchEvent({type:'freedom-profile-updated'});});
 assert.equal(h.pending('GET','/me/profile-publication').length,0);
 await h.settle(h.pending('GET','/me/member-card-share').at(-1),{...initialSettings(),headline:'新公開介紹',aggregate_version:2});
 assert.equal(h.pending('POST','/me/member-card-share').length,0);
 assert.equal(h.headlineText(),'新公開介紹');
 assert(preview(h).textContent.includes('新公開介紹'));
 await React.act(async()=>{window.dispatchEvent({type:'freedom-profile-updated'});});
 await h.settle(h.pending('GET','/me/member-card-share').at(-1),{...initialSettings(),headline:null,aggregate_version:3});
 assert.equal(h.headlineText(),'尚未設定');
 assert(!preview(h).textContent.includes('新公開介紹'));
 h.design('工坊誌');
 const save=h.pending('POST','/me/member-card-share')[0];
 assert(save);assert.equal('headline' in save.body,false);
 await h.settle(save,{...initialSettings(),...save.body,headline:null,aggregate_version:4});
});

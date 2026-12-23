import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFile,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {lineRichMenu} from '../../modules/line-channel/rich-menu.js';
import {PORTAL_PLACES} from '../../apps/portal-web/src/portal-route.js';
// @ts-expect-error The operator CLI is deliberately dependency-free JavaScript.
import {provisionLineRichMenu} from '../../scripts/line-rich-menu.mjs';
test('rich menu labels, URI targets and non-overlapping bounds satisfy LINE limits',()=>{
 const menu=lineRichMenu('test-liff');assert.deepEqual(menu.size,{width:2500,height:1686});assert.ok(menu.size.width>=800&&menu.size.width<=2500&&menu.size.height>=250&&menu.size.width/menu.size.height>=1.45);assert.ok(menu.selected);assert.ok(menu.name.length<=300);assert.ok(menu.chatBarText.length<=14);assert.equal(menu.areas.length,6);assert.ok(menu.areas.length<=20);
 assert.deepEqual(menu.areas.map(a=>a.action.label),[...PORTAL_PLACES.map(p=>p.title),'分享']);
 for(const [i,a] of menu.areas.entries()){const b=a.bounds;assert.ok(b.x>=0&&b.y>=0&&b.width>0&&b.height>0&&b.x+b.width<=2500&&b.y+b.height<=1686);assert.ok(a.action.label.length<=20&&a.action.uri.length<=1000);assert.equal(a.action.uri,`https://liff.line.me/test-liff?to=${['home','explore','guilds','automation','me','share'][i]}`);for(const other of menu.areas.slice(i+1)){const c=other.bounds;assert.ok(b.x+b.width<=c.x||c.x+c.width<=b.x||b.y+b.height<=c.y||c.y+c.height<=b.y);}}
});
test('plan mode has no network or credentials and CLI defaults to plan',async()=>{
 const logs:string[]=[];await provisionLineRichMenu({liffId:'test-liff',fetch:()=>{throw Error('plan must not fetch');},log:(s:string)=>logs.push(s)});assert.match(logs.join('\n'),/validate.*create.*upload.*set default/s);assert.ok(!logs.join('\n').includes('Bearer'));
 const output=execFileSync(process.execPath,['scripts/line-rich-menu.mjs'],{encoding:'utf8',env:{...process.env,LINE_LIFF_ID:'test-liff',LINE_MESSAGING_CHANNEL_ACCESS_TOKEN:'never-print-this'}});assert.match(output,/plan/i);assert.ok(!output.includes('never-print-this'));
});
test('apply validates, creates, uploads, sets default; replace lists then deletes old menus only after success',async()=>{
 const calls:{url:string;init:RequestInit}[]=[],logs:string[]=[];const token='synthetic-never-print';
 await provisionLineRichMenu({apply:true,replace:true,liffId:'test-liff',token,image:new Uint8Array([137,80,78,71]),fetch:async(url:string,init:RequestInit)=>{calls.push({url,init});assert.equal(new Headers(init.headers).get('Authorization'),`Bearer ${token}`);return Response.json(url.endsWith('/list')?{richmenus:[{richMenuId:'richmenu-old',name:'自由工坊入口'}]}:url.endsWith('/richmenu')?{richMenuId:'richmenu-new'}:{});},log:(s:string)=>logs.push(s)});
 assert.deepEqual(calls.map(c=>[c.init.method,c.url]),[['POST','https://api.line.me/v2/bot/richmenu/validate'],['POST','https://api.line.me/v2/bot/richmenu'],['POST','https://api-data.line.me/v2/bot/richmenu/richmenu-new/content'],['POST','https://api.line.me/v2/bot/user/all/richmenu/richmenu-new'],['GET','https://api.line.me/v2/bot/richmenu/list'],['DELETE','https://api.line.me/v2/bot/richmenu/richmenu-old']]);assert.ok(!logs.join('\n').includes(token));assert.equal(new Headers(calls[2].init.headers).get('Content-Type'),'image/png');
});
test('failed provisioning never publishes or deletes existing menu',async()=>{
 const calls:string[]=[];await assert.rejects(provisionLineRichMenu({apply:true,liffId:'test-liff',token:'synthetic',image:new Uint8Array([1]),fetch:async(url:string)=>{calls.push(url);return new Response('{}',{status:400});},log:()=>{}}));assert.equal(calls.length,1);
});

test('HTTP diagnostics redact echoed input before limiting the LINE message to 200 characters',async()=>{
 const token='synthetic-never-print',padding='word '.repeat(60);
 await assert.rejects(provisionLineRichMenu({apply:true,liffId:'test-liff',token,image:new Uint8Array([1]),
  fetch:async(_url:string,init:RequestInit)=>Response.json({message:`Invalid menu ${init.body} ${token} ${padding}`,details:'private'},{status:400})
 }),{message:'validate HTTP 400 '+JSON.stringify(('Invalid menu [redacted] [redacted] '+padding).slice(0,200))});
});

test('HTTP diagnostics redact escaped, encoded and cut-off copies of the token',async()=>{
 const token='SyntheticLongLived/Token+Value=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/xyz+';
 for(const echo of [`bad {\"Authorization\":\"Bearer ${token.replaceAll('/','\\/')}\"}`,`Authorization = Bearer ${encodeURIComponent(token)}`,`token ${token.slice(0,30)}…`,`bad ${JSON.stringify({token})}`]){
  await assert.rejects(provisionLineRichMenu({apply:true,liffId:'test-liff',token,image:new Uint8Array([1]),
   fetch:async()=>Response.json({message:echo},{status:400})
  }),(error:Error)=>{
   assert.match(error.message,/^validate HTTP 400/);
   for(const part of [token,token.replaceAll('/','\\/'),encodeURIComponent(token),token.slice(0,24),token.slice(-24)])assert.equal(error.message.includes(part),false,echo);
   assert.doesNotMatch(error.message,/bearer|authorization/i);return true;
  });
 }
});

test('CLI reports the network code without exposing the fetch error',async()=>{
 const stub=`globalThis.fetch=async()=>{throw new TypeError('private connection details',{cause:{code:'ECONNRESET'}});};`;
 await assert.rejects(promisify(execFile)(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(stub),'scripts/line-rich-menu.mjs','--apply'],{
  env:{...process.env,LINE_LIFF_ID:'test-liff',LINE_MESSAGING_CHANNEL_ACCESS_TOKEN:'synthetic-never-print'}
 }),(error:{code:number;stdout:string;stderr:string})=>{
  assert.equal(error.code,1);assert.equal(error.stdout,'');
  assert.equal(error.stderr,'line_rich_menu_failed validate ECONNRESET\n');return true;
 });
});

test('CLI reports the failed step, HTTP status and LINE message without credentials or headers',async t=>{
 const token='synthetic-never-print';
 const server=createServer((req,res)=>{
  req.resume();
  res.setHeader('Content-Type','application/json');
  if(req.url?.endsWith('/validate'))return res.end('{}');
  res.writeHead(400);
  res.end(JSON.stringify({message:'Invalid menu name '+token+'\nAuthorization: '+req.headers.authorization+'\nContent-Type: '+req.headers['content-type'],headers:req.headers}));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const address=server.address();assert.ok(address&&typeof address==='object');
 const stub=`const localFetch=globalThis.fetch;globalThis.fetch=(url,init)=>localFetch('http://127.0.0.1:${address.port}'+new URL(url).pathname,init);`;
 await assert.rejects(promisify(execFile)(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(stub),'scripts/line-rich-menu.mjs','--apply'],{
  env:{...process.env,LINE_LIFF_ID:'test-liff',LINE_MESSAGING_CHANNEL_ACCESS_TOKEN:token}
 }),(error:{code:number;stdout:string;stderr:string})=>{
  assert.equal(error.code,1);assert.match(error.stderr,/line_rich_menu_failed.*create.*400.*Invalid menu name/);
  assert.doesNotMatch(error.stdout+error.stderr,/synthetic-never-print|authorization|bearer|content-type/i);return true;
 });
});

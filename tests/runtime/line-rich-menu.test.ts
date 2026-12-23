import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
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

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {platformContentSecurityPolicy as policy} from '../../apps/platform-api/src/platform-app.js';
const ordinary="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data: https:; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
test('only exact enabled LIFF entry paths add SDK script and connect sources',()=>{
 for(const path of ['/liff','/liff/']){assert.equal(policy(path),ordinary);assert.equal(policy(path,undefined,undefined,false,undefined,false),ordinary);assert.equal(policy(path,undefined,undefined,false,undefined,true),ordinary.replace("script-src 'self'","script-src 'self' https://static.line-scdn.net").replace("connect-src 'self'","connect-src 'self' https://api.line.me https://liffsdk.line-scdn.net"));}
});
test('other paths remain byte-identical with LINE on in every existing policy variant',()=>{
 for(const path of ['/','/play','/play/','/admin','/admin/github/callback','/api/v1/site','/liff/child','/liff-extra','/LIFF','/pay/ecpay/'+'a'.repeat(43)])for(const video of [false,true])assert.equal(policy(path,'https://broker.example','https://pay.example',video,['https://tool.example'],true),policy(path,'https://broker.example','https://pay.example',video,['https://tool.example']));
});

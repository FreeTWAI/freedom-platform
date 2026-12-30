// Keep the original API problem available even if the offline settings decoder cannot load.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {PortalClient} from '../../apps/portal-web/src/api.js';

async function withoutDecoder():Promise<typeof PortalClient>{
  const result=await build({
    entryPoints:['apps/portal-web/src/api.ts'],bundle:true,format:'cjs',write:false,
    supported:{'dynamic-import':false},
    plugins:[{name:'missing-decoder',setup(builder){
      builder.onResolve({filter:/offline-settings-field-error$/},()=>({path:'missing',namespace:'decoder'}));
      builder.onLoad({filter:/.*/,namespace:'decoder'},()=>({contents:"throw new Error('Chunk unavailable')"}));
    }}],
  });
  const module={exports:{} as typeof import('../../apps/portal-web/src/api.js')};
  new Function('module',result.outputFiles[0].text)(module);
  return module.exports.PortalClient;
}

test('API problems preserve field errors on success and the general message on decoder failure',async t=>{
  const fields=[{code:'required',path:'accounts.0.name'}];
  const problem={status:422,type:'about:blank',title:'offline_settings_invalid',detail:'設定有誤',code:'offline_settings_invalid',fields};
  t.mock.method(globalThis,'fetch',async()=>Response.json(problem,{status:422}));
  for(const Client of [PortalClient,await withoutDecoder()]){
    await assert.rejects(new Client().get('/settings'),{
      status:422,message:problem.detail,errors:Client===PortalClient?fields:undefined,
    });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {notify} from '../../modules/line-channel/notify.js';

function fixture(){
  const botId='U'+'a'.repeat(32);
  const input={id:randomUUID(),botId,text:'private example',mode:'push',consentConfirmed:true,recipients:['U'+'b'.repeat(32)],maxRecipients:2,monthlyCap:12};
  const posts:RequestInit[]=[],records:any[]=[],logs:any[]=[];
  const transport=async(url:string,init:RequestInit)=>{
    assert.equal(init.redirect,'error');
    if(init.method==='POST'){posts.push(init);assert.equal(records.at(-1).state,'pending');return Response.json({});}
    return Response.json(url.endsWith('/info')?{userId:botId}:url.endsWith('/quota')?{type:'limited',value:15}:{totalUsage:10});
  };
  const opts={input,transport,token:'synthetic',record:(entry:unknown)=>records.push(entry),log:(entry:unknown)=>logs.push(entry)};
  return {opts,input,logs,records,posts};
}
for(const mode of ['push','broadcast'])test('LINE '+mode+' binds confirmation to account, audience and content',async()=>{
  const {opts,input,logs,records,posts}=fixture();
  input.mode=mode;
  if(mode==='broadcast')input.recipients.push('U'+'c'.repeat(32));
  await notify(opts);assert.equal(posts.length,0);
  const confirm=logs[0].approval;
  await assert.rejects(notify({...opts,confirm,input:{...input,text:'other'}}),/confirmation/);
  assert.equal(posts.length,0);
  await notify({...opts,confirm});
  assert.equal(posts.length,1);
  assert.deepEqual(JSON.parse(String(posts[0].body)).to,mode==='push'?input.recipients[0]:input.recipients);
  assert.deepEqual(records.map(r=>r.state),['pending','accepted']);
  for(const secret of [input.text,input.botId,opts.token,...input.recipients])assert.ok(!JSON.stringify([logs,records]).includes(secret));
});
test('LINE fails closed on wrong bot, insufficient quota, repeats and audit failure',async()=>{
  const {opts,input,logs,posts}=fixture();
  for(const patch of [{consentConfirmed:false},{botId:'U'+'d'.repeat(32)},{monthlyCap:10},{mode:'broadcast',recipients:[...input.recipients,...input.recipients]}]){
    await assert.rejects(notify({...opts,input:{...input,...patch}}));
  }
  await notify(opts);
  await assert.rejects(notify({...opts,confirm:logs[0].approval,record:()=>{throw Error('duplicate');}}),/duplicate/);
  assert.equal(posts.length,0);
});
test('LINE uncertain outcome is audited and never automatically replayed',async()=>{
  const {opts,logs,records}=fixture();
  await notify(opts);
  let count=0;
  await assert.rejects(notify({...opts,confirm:logs[0].approval,transport:(url:string,init:RequestInit)=>{
    if(init.method==='POST'){count++;throw Error('timeout');}
    return opts.transport(url,init);
  }}),/unconfirmed/);
  assert.equal(count,1);assert.deepEqual(records.map(r=>r.state),['pending','unconfirmed']);
});

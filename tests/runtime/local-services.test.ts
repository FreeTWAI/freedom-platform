import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {nodeRuntime} from '../../apps/platform-api/src/app.js';
import {localMail,reportEffectiveFeatures} from '../../apps/platform-api/src/local-services.js';

test('mail capture requires local mode and an absolute directory',async()=>{
  for(const env of ['staging','public'] as const)await assert.rejects(localMail(env,tmpdir()),/local_mail_requires_local/);
  await assert.rejects(localMail('local','relative'),/local_mail_requires_absolute_directory/);
  assert.deepEqual(await localMail('public',undefined),{});
});

test('captures private, exclusive JSON files and never prints messages',async t=>{
  const root=await mkdtemp(join(tmpdir(),'local-mail-')),dir=join(root,'mail');
  t.after(()=>rm(root,{recursive:true,force:true}));
  const logged=t.mock.method(console,'log',()=>{}),info=t.mock.method(console,'info',()=>{});
  const mail=await localMail('local',dir);
  assert.equal((await stat(dir)).mode&0o777,0o700);
  t.mock.method(Date,'now',()=>123);
  const uuid=t.mock.method(crypto,'randomUUID',()=> '10000000-0000-4000-8000-000000000001');
  const to='member@example.test';
  await mail.eventEmailSender!(to,'活動','<event>');
  await assert.rejects(mail.eventEmailSender!(to,'overwrite','no'),{code:'EEXIST'});
  const [file]=await readdir(dir);
  assert.match(file,/^123-.+\.json$/);
  assert.equal((await stat(join(dir,file))).mode&0o777,0o600);
  assert.deepEqual(JSON.parse(await readFile(join(dir,file),'utf8')),{to,subject:'活動',text:'<event>',html:'<pre>&lt;event&gt;</pre>'});
  uuid.mock.restore();
  await mail.passwordEmailSender!(to,'https://example.test/reset');
  const files=await readdir(dir);
  assert.equal(files.length,2);
  const reset=JSON.parse(await readFile(join(dir,files.find(f=>f!==file)!),'utf8'));
  assert.equal(reset.to,to);assert.match(reset.subject,/重設密碼/);assert.match(reset.text,/example\.test\/reset/);
  assert.equal(logged.mock.callCount()+info.mock.callCount(),0);
});

test('Node reports only requested unavailable services on one line',t=>{
  const info=t.mock.method(console,'info',()=>{});
  const runtime=nodeRuntime('local','http://127.0.0.1:4310',{eventParticipationEnabled:true});
  const flags={FREEDOM_PASSWORD_RESET_EMAIL_ENABLED:'true',FREEDOM_EVENT_PARTICIPATION_ENABLED:'true'};
  reportEffectiveFeatures(runtime,{...flags,FREEDOM_MESSAGE_IMAGE_ENABLED:'true',FREEDOM_HOSTED_STORE_PHOTOS_ENABLED:'true',FREEDOM_HOSTED_STORE_PHOTO_UPLOADS_ENABLED:'true'});
  reportEffectiveFeatures({...runtime,passwordEmailSender:async()=>{},eventEmailSender:async()=>{}},flags);
  reportEffectiveFeatures(runtime,{FREEDOM_MESSAGE_IMAGE_ENABLED:'false'});
  assert.deepEqual(info.mock.calls.map(call=>call.arguments),[
    ['effective_features_off: password_reset_email(no_mail_sender), event_email(no_mail_sender), message_image(no_object_store), hosted_store_photos(no_object_store), hosted_store_photo_uploads(no_object_store)'],
  ]);
});

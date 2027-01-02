import {test} from 'node:test';
import assert from 'node:assert/strict';
import {COMMUNITY_GROUPS, communityLinks, groupsByPlatform, isSafeInviteUrl} from '../../modules/community-hub/index.js';

test('community-hub: accepts safe invite URLs',()=>{
  for(const host of ['line.me','discord.gg','discord.com','facebook.com','www.facebook.com'])assert.equal(isSafeInviteUrl(`https://${host}/invite`),true,host);
});

test('community-hub: rejects unsafe invite URLs',()=>{
  for(const url of ['http://line.me/test','https://line.me.evil.test/x','javascript:alert(1)','https://discord.gg@evil.test/x','https://user:pass@facebook.com/x','https://discord.gg:8443/x','//line.me/x','https://www.facebook.com.example.org/groups/x','https://www.facebook.com@evil.test/'])assert.equal(isSafeInviteUrl(url),false,url);
});

test('the footer and hub share all eleven destinations, including the supplied LINE parameters',()=>{
  const urls=communityLinks.map(link=>link.url);
  assert.equal(new Set(urls).size,11);
  assert.equal(urls.length,11);
  assert.equal(urls[0],'https://freetwai.com');
  assert.equal(new Set(COMMUNITY_GROUPS.map(group=>group.id)).size,10);
  for(const group of COMMUNITY_GROUPS)assert.ok(isSafeInviteUrl(group.url),group.id);
  const byPlatform=Object.fromEntries(groupsByPlatform().map(({platform,groups})=>[platform,groups.map(group=>group.url)]));
  assert.deepEqual(byPlatform.Discord,['https://discord.gg/MtccYqJxCx']);
  assert.deepEqual(byPlatform.LINE,[
    'DPTQR_XE6IYP8c5lBxsbRwsvEUsxI-70p1jWoA','83dpd53WEvKWbgDROTV2t0z5hXnNSZTUTq17tg',
    'qwiG-IhXAyEBMzVNt6J-I1ryqj6dKhNoyCTr2A','bcEl31n1-AnAeM3fo-ZKkdkyErG2GSObkzuSJQ',
    '1KmHYEtPvF_dewJioFak4v6uQTaEMqHnYRyF8Q',
  ].map(code=>`https://line.me/ti/g2/${code}?utm_source=invitation&utm_medium=link_copy&utm_campaign=default`));
  assert.deepEqual(byPlatform.Facebook,['1317626560441303','1356996282046050','aidao','1004632619386221']
    .map(id=>`https://www.facebook.com/groups/${id}`));
  assert.deepEqual(new Set(urls.slice(1)),new Set(Object.values(byPlatform).flat()));
});

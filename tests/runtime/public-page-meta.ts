import assert from 'node:assert/strict';

export function assertPublicHead(html:string,canonical:string,type='website'){
 const head=html.split('</head>')[0];
 const tags=new Map<string,string>();
 for(const [,key,value] of head.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)">/g)){
  assert.ok(!tags.has(key),`duplicate ${key} on ${canonical}`);
  tags.set(key,value);
 }
 assert.equal(head.match(/<title>[^<]+<\/title>/g)?.length,1);
 assert.deepEqual(head.match(/<link rel="canonical"[^>]+>/g),[`<link rel="canonical" href="${canonical}">`]);
 assert.equal(tags.has('robots'),false);
 assert.equal(tags.get('og:site_name'),'自由工坊');
 assert.equal(tags.get('og:locale'),'zh_TW');
 assert.equal(tags.get('og:type'),type);
 assert.equal(tags.get('og:url'),canonical);
 assert.ok(tags.get('description'));
 assert.equal(tags.get('og:description'),tags.get('description'));
 assert.ok(tags.get('og:image')?.startsWith(new URL(canonical).origin+'/'));
 for(const key of ['width','height'])assert.ok(Number(tags.get('og:image:'+key))>0);
 assert.ok(tags.get('og:image:alt'));
 assert.equal(tags.get('twitter:card'),'summary_large_image');
 for(const key of ['title','description','image']){
  assert.ok(tags.get('og:'+key));
  assert.equal(tags.get('twitter:'+key),tags.get('og:'+key));
 }
 return tags;
}

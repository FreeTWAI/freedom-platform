// Compare the published classic Zod contracts with Mini on real responses and single-rule mutations.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as mini from '../../packages/shared/community-discovery.js';
import {fixture,link,origin,wall} from './public-wall-fixture.js';
import {z} from 'zod';

const card=z.object({id:z.string(),title:z.string(),summary:z.string(),author_name:z.string().nullable(),occurred_at:z.string().nullable(),path:z.string()}).strict();
const section=z.object({kind:z.enum(['resources','works','events','highlights','services']),state:z.enum(['ready','unavailable']),items:z.array(card).max(3)}).strict();
const publicDiscoverySchema=z.object({sections:z.array(section).length(5)}).strict();

const wallState=z.enum(['ready','unavailable']);
const objectPath=(prefix:string)=>z.string().refine(path=>path.startsWith(prefix)&&z.uuid().safeParse(path.slice(prefix.length)).success);
const wallEvent=z.strictObject({path:objectPath('/events/'),title:z.string(),starts_at:z.iso.datetime()});
const wallBook=z.strictObject({
  path:z.string().regex(/^\/development\/skills\/[a-zA-Z0-9_-]+$/),title:z.string(),guild_name:z.string(),
  repository:z.string().regex(/^[\w.-]+\/[\w.-]+$/),
});
const count=z.int().nonnegative();
const listingTitleLimit=3;
const shareListingPromptSchema=z.strictObject({
  pending_count:count,pending_titles:z.array(z.string()).max(listingTitleLimit),snapshot:z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});

const wallShare=z.strictObject({
  path:objectPath('/s/'),title:z.string(),domain:z.string().nullable(),
  object_type:z.enum(['repository','link','event','game','product']),leader_name:z.string(),
  member_count:count,topic_count:count,reshare_count:count,created_at:z.iso.datetime({precision:6}),preview_image_url:z.null(),
});
const wallCursor=z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const publicObjectWallSchema=z.strictObject({
  events:z.strictObject({state:wallState,items:z.array(wallEvent).max(3)}).nullable(),
  repositories:z.strictObject({state:wallState,items:z.array(wallBook).max(6)}).nullable(),
  shares:z.strictObject({state:wallState,items:z.array(wallShare).max(24),next_cursor:wallCursor.nullable()}),
});

type Schema={safeParse(value:unknown):{success:boolean;data?:unknown}};

function compare(reference:Schema,current:Schema,value:unknown,label:string){
  const expected=reference.safeParse(value);
  const actual=current.safeParse(value);
  assert.equal(actual.success,expected.success,label);
  if(expected.success)assert.deepEqual(actual.data,expected.data,label);
}

// Walk one example per array. Each mutation changes just one value or shape.
function* mutations(value:unknown,path='root'):Generator<[string,unknown]>{
  if(Array.isArray(value)){
    const limit=path.endsWith('sections')?5:path.endsWith('repositories.items')?6:path.endsWith('shares.items')?24:3;
    yield [path+' above limit',Array(limit+1).fill(value[0])];
    yield [path+' empty',[]];
    if(value.length)for(const [label,item] of mutations(value[0],path+'[0]'))yield [label,[item,...value.slice(1)]];
  }else if(value&&typeof value==='object'){
    yield [path+' extra',{...value,extra:true}];
    for(const [key,field] of Object.entries(value)){
      const next=path+'.'+key;
      const rest={...value} as Record<string,unknown>;
      delete rest[key];
      yield [next+' missing',rest];
      const samples:unknown[]=[null,false];
      if(key.endsWith('_count'))samples.push(-1,0.5,Number.MAX_SAFE_INTEGER+1);
      if(key==='path')samples.push('/wrong/'+field.split('/').at(-1),field.slice(0,field.lastIndexOf('/')+1)+'bad id');
      if(key==='starts_at'||key==='created_at')samples.push('bad','2026-12-29T00:00:00.12345Z','2026-12-29T00:00:00.1234567Z');
      if(key==='next_cursor')samples.push('','!','a'.repeat(96),'b'.repeat(97));
      if(['snapshot','object_type','state','kind','repository'].includes(key))samples.push('invalid');
      for(const sample of samples)yield [next+' '+String(sample),{...value,[key]:sample}];
      for(const [label,child] of mutations(field,next))yield [label,{...value,[key]:child}];
    }
  }else yield [path+' wrong item',false];
}

const {app,member,events}=fixture();
test('wall, discovery and share prompt preserve decisions and parsed values',async()=>{
  await events(1);
  const {request,share}=await member();
  await share({...link('Public'),public_listed:true});
  await share(link('Pending'));
  const objects=publicObjectWallSchema.parse(await (await app.request(origin+wall)).json());
  const discovery=publicDiscoverySchema.parse(await (await app.request(origin+'/api/v1/public/community-discovery')).json());
  const prompt=shareListingPromptSchema.parse(await (await request('/me/share-listing')).json());
  assert.ok(objects.events?.items.length&&objects.repositories?.items.length&&objects.shares.items.length);
  assert.ok(discovery.sections.some(s=>s.items.length)&&prompt.pending_titles.length);
  for(const [reference,current,fixture] of [
    [publicObjectWallSchema,mini.publicObjectWallSchema,objects],
    [publicDiscoverySchema,mini.publicDiscoverySchema,discovery],
    [shareListingPromptSchema,mini.shareListingPromptSchema,prompt],
  ] as const){
    compare(reference,current,fixture,'real response');
    for(const [label,value] of mutations(fixture))compare(reference,current,value,label);
  }
});

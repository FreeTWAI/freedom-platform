import {z} from 'zod/mini';

const card=z.strictObject({id:z.string(),title:z.string(),summary:z.string(),author_name:z.nullable(z.string()),occurred_at:z.nullable(z.string()),path:z.string()});
const section=z.strictObject({kind:z.enum(['resources','works','events','highlights','services']),state:z.enum(['ready','unavailable']),items:z.array(card).check(z.maxLength(3))});
export const publicDiscoverySchema=z.strictObject({sections:z.array(section).check(z.length(5))});
export type PublicDiscoveryCard=z.infer<typeof card>;
export type PublicDiscoverySection=z.infer<typeof section>;
export type PublicDiscovery=z.infer<typeof publicDiscoverySchema>;

const wallState=z.enum(['ready','unavailable']);
const objectPath=(prefix:string)=>z.string().check(z.refine((path:string)=>path.startsWith(prefix)&&z.uuid().safeParse(path.slice(prefix.length)).success));
export const wallEvent=z.strictObject({path:objectPath('/events/'),title:z.string(),starts_at:z.iso.datetime()});
export const wallBook=z.strictObject({
  path:z.string().check(z.regex(/^\/development\/skills\/[a-zA-Z0-9_-]+$/)),title:z.string(),guild_name:z.string(),
  repository:z.string().check(z.regex(/^[\w.-]+\/[\w.-]+$/)),
});
const count=z.int().check(z.nonnegative());
export const listingTitleLimit=3;
export const shareListingPromptSchema=z.strictObject({
  pending_count:count,pending_titles:z.array(z.string()).check(z.maxLength(listingTitleLimit)),snapshot:z.nullable(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
});
export type ShareListingPromptData=z.infer<typeof shareListingPromptSchema>;

export const wallShare=z.strictObject({
  path:objectPath('/s/'),title:z.string(),domain:z.nullable(z.string()),
  object_type:z.enum(['repository','link','event','game','product']),leader_name:z.string(),
  member_count:count,topic_count:count,reshare_count:count,created_at:z.iso.datetime({precision:6}),preview_image_url:z.null(),
});
export const wallCursor=z.string().check(z.regex(/^[A-Za-z0-9_-]{1,96}$/));
export const publicObjectWallSchema=z.strictObject({
  events:z.nullable(z.strictObject({state:wallState,items:z.array(wallEvent).check(z.maxLength(3))})),
  repositories:z.nullable(z.strictObject({state:wallState,items:z.array(wallBook).check(z.maxLength(6))})),
  shares:z.strictObject({state:wallState,items:z.array(wallShare).check(z.maxLength(24)),next_cursor:z.nullable(wallCursor)}),
});
export type PublicObjectWall=z.infer<typeof publicObjectWallSchema>;

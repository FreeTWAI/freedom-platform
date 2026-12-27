import {z} from 'zod';

const card=z.object({id:z.string(),title:z.string(),summary:z.string(),author_name:z.string().nullable(),occurred_at:z.string().nullable(),path:z.string()}).strict();
const section=z.object({kind:z.enum(['resources','works','events','highlights','services']),state:z.enum(['ready','unavailable']),items:z.array(card).max(3)}).strict();
export const publicDiscoverySchema=z.object({sections:z.array(section).length(5)}).strict();
export type PublicDiscoveryCard=z.infer<typeof card>;
export type PublicDiscoverySection=z.infer<typeof section>;
export type PublicDiscovery=z.infer<typeof publicDiscoverySchema>;

const wallState=z.enum(['ready','unavailable']);
const objectPath=(prefix:string)=>z.string().refine(path=>path.startsWith(prefix)&&z.uuid().safeParse(path.slice(prefix.length)).success);
export const wallEvent=z.strictObject({path:objectPath('/events/'),title:z.string(),starts_at:z.iso.datetime()});
export const wallBook=z.strictObject({
  path:z.string().regex(/^\/development\/skills\/[a-zA-Z0-9_-]+$/),title:z.string(),guild_name:z.string(),
  repository:z.string().regex(/^[\w.-]+\/[\w.-]+$/),
});
const count=z.int().nonnegative();
export const listingTitleLimit=3;
export const shareListingPromptSchema=z.strictObject({
  pending_count:count,pending_titles:z.array(z.string()).max(listingTitleLimit),snapshot:z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});
export type ShareListingPromptData=z.infer<typeof shareListingPromptSchema>;

export const wallShare=z.strictObject({
  path:objectPath('/s/'),title:z.string(),domain:z.string().nullable(),
  object_type:z.enum(['repository','link','event','game','product']),leader_name:z.string(),
  member_count:count,topic_count:count,reshare_count:count,created_at:z.iso.datetime({precision:6}),preview_image_url:z.null(),
});
export const wallCursor=z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
export const publicObjectWallSchema=z.strictObject({
  events:z.strictObject({state:wallState,items:z.array(wallEvent).max(3)}).nullable(),
  repositories:z.strictObject({state:wallState,items:z.array(wallBook).max(6)}).nullable(),
  shares:z.strictObject({state:wallState,items:z.array(wallShare).max(24),next_cursor:wallCursor.nullable()}),
});
export type PublicObjectWall=z.infer<typeof publicObjectWallSchema>;

import {z} from 'zod';
import {details,eventSource,eventRsvpInput} from '../../../modules/community/events.js';
import {actionInput} from '../../../modules/community/event-waitlist.js';
import {socialMetadataInput} from '../../../modules/community/social-content.js';
import {projectInput} from '../../../modules/opensource-marketing/service.js';
import {showcaseInput} from '../../../modules/opportunity-project-work/business.js';
import {topicInput,replyInput} from '../../../modules/shares/object-forum.js';
import {shareInput} from '../../../modules/shares/service.js';
import {manualInput} from '../../../modules/skill-submissions/service.js';
import {skillSubmissionPayload} from '../../../modules/skill-submissions/payload.js';
import {snapshotSchema as journalSnapshotSchema} from '../../../modules/community-journal/payload.js';
import {proposalInput} from '../../../modules/development-access/service.js';
import {SERVICE_CATEGORIES,SERVICE_MODES} from '../../../packages/shared/member-service.js';
import {text} from '../../../packages/shared/validation.js';

// JSON input projections; cross-field business rules remain with the domain parser.
// parseNewEvent supplies these four defaults before validating the details schema.
const newEventInput=z.object({...details.shape,...eventSource.shape,
 description:details.shape.description.optional(),ends_at:details.shape.ends_at.optional(),
 mode:details.shape.mode.optional(),capacity:details.shape.capacity.optional(),
 visibility:details.shape.visibility.unwrap().optional(),event_kind:details.shape.event_kind.unwrap().optional(),
}).strict();
// Routes with no payload validator (reads and events.links), and inline strict
// empty-object validators, share this explicit no-input contract.
const empty=z.object({}).strict();
const serviceDraftInput=z.object({
 title:z.string().trim().min(1).max(80),
 category:z.enum(SERVICE_CATEGORIES),
 summary:z.string().trim().min(1).max(160),
 description:z.string().max(2000).nullable().optional(),
 price_text:z.string().max(60).nullable().optional(),
 area_text:z.string().max(60).nullable().optional(),
 service_mode:z.enum(SERVICE_MODES),
 contacts:z.array(z.object({label:z.string().trim().min(1).max(20),url:z.string().min(1).max(2048)}).strict()).min(1).max(3),
}).strict();
export const agentBodySchemas:Record<string,z.ZodType>={
 'guilds.list':empty,'tools.list':empty,
 'tools.identity':empty,'events.list':empty,'events.read':empty,'events.share':newEventInput,
 'events.update':details.safeExtend({source_cover_url:eventSource.shape.source_cover_url.optional()}),
 'events.announce':z.object({message:text(300)}).strict(),'events.cancel':empty,
 'events.links':empty,'events.interest':empty,'events.rsvp':eventRsvpInput,'events.waitlist':actionInput,
 'repositories.share':projectInput,'credit.records':empty,'credit.outcomes':empty,'credit.achievements':empty,
 'notifications.list':empty,'notifications.mark_read':empty,
 'notifications.mark_all_read':z.object({scope:z.literal('notifications')}).strict(),
 'agent.events':empty,'shares.preview':shareInput,'shares.create':shareInput,
 'shares.community':empty,'shares.forum.topics':empty,'shares.forum.read':empty,
 'shares.group.join':empty,'shares.group.leave':empty,'shares.forum.create':topicInput,'shares.forum.reply':replyInput,
 'shares.list':empty,'shares.read':empty,'shares.retract':empty,'shares.links':empty,'credit.read':empty,'credit.results':empty,
 'posts.list':empty,'posts.comments':empty,
 'posts.note':z.object({...socialMetadataInput,text:z.string().trim().min(1).max(2000)}).strict(),
 'posts.link':z.object({url:z.string().min(1).max(4096),title:z.string().max(200).optional(),note:z.string().max(500).optional()}).strict(),
 'posts.edit':z.union([
  z.object({text:z.string().trim().min(1).max(2000)}).strict(),
  z.object({title:z.string().trim().min(1).max(120),note:z.string().trim().max(500).nullable()}).strict(),
 ]),
 'posts.delete':empty,
 'posts.like':z.object({liked:z.boolean()}).strict(),
 'posts.comment':z.object({text:z.string().trim().max(1000).default(''),sticker_id:z.string().max(80).optional(),mention_ids:socialMetadataInput.mention_ids}).strict(),
 'services.mine':empty,
 'services.create':serviceDraftInput,
 'services.edit':serviceDraftInput,
 'services.pause':empty,
 'services.resume':empty,
 'services.delete':empty,
 'works.create':showcaseInput,
 'skills.drafts':empty,
 'skills.draft_read':empty,
 'skills.draft':manualInput,
 'skills.revise':manualInput,
 'skills.upload':skillSubmissionPayload,
 'skills.fill':skillSubmissionPayload,
 'development.status':empty,
 'development.propose':proposalInput,
 'journal.status':empty,
 'journal.read':empty,
 'journal.submit':journalSnapshotSchema,
 'retail.catalog':empty,
 'retail.stores':empty,
 'retail.listings':empty,
 'supplier.products':empty,
 'supplier.requests':empty,
 'profile.read':empty,
};

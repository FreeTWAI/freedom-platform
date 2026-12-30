import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../../packages/db/index.js';
import { lockMemberSession, assertCurrentSessionClock } from '../../packages/db/member-session.js';
import type { Actor } from '../identity-membership/service.js';
import { readOwnPostPreviews, type SocialPostView } from './social-posts.js';

export interface PersonalContentItem {
  kind: 'showcase' | 'skill_submission' | 'event' | 'social_post';
  id: string;
  title: string;
  status: string;
  version: string | null;
  path: string;
  manage_path?: string;
  visibility: string;
  actions: string[];
  preview?: Pick<SocialPostView, 'note' | 'created_at' | 'thumbnail_url'>;
}

const pageQuery = z.object({
  limit: z.string().regex(/^[1-9]\d?$/).default('20').transform(Number),
  offset: z.string().regex(/^(0|[1-9]\d{0,8})$/).default('0').transform(Number),
  kind: z.enum(['all', 'event', 'showcase', 'skill_submission', 'social_post']).default('all'),
  status: z.enum(['all', 'published', 'draft']).default('all'),
});
type Page = z.output<typeof pageQuery>;
type Inventory = { items: PersonalContentItem[]; total?: number };

export function contentPage(query: Record<string, string[]>): Page | undefined {
  const entries = Object.entries(query).filter(([key]) => Object.hasOwn(pageQuery.shape, key));
  if (!entries.length) return undefined;
  return pageQuery.parse(Object.fromEntries(entries.map(([key, values]) => [key, values.length === 1 ? values[0] : values])));
}

// Owner inventory reads the original aggregates, including closed records. It
// does not grant publication or bypass the source commands' authorization.
export async function listPersonalContent(pool: Pool, actor: Actor, page?: Page): Promise<Inventory> {
  return transaction(pool, async q => {
    await lockMemberSession(q, actor);
    const result = await readPersonalContent(q, actor, page);
    await assertCurrentSessionClock(q, actor);
    return result;
  });
}

async function readPersonalContent(pool: PoolClient, actor: Actor, page?: Page): Promise<Inventory> {
  // Sort only keys and lifecycle states. Fetch payloads for this page in the same
  // statement so a concurrent edit cannot change the owner, filter or count.
  const statuses = page?.status === 'published' ? ['published', 'active'] :
    page?.status === 'draft' ? ['draft', 'awaiting_upload', 'ready_for_review', 'pending', 'rejected'] : null;
  const result = await pool.query(`WITH inventory(kind,id,created,status) AS (
    SELECT 'showcase', showcase_id, created_at, status::text FROM showcases WHERE community_id=$1 AND owner_ref=$2
    UNION ALL SELECT 'skill_submission', submission_id, created_at, status::text FROM skill_submissions WHERE community_id=$1 AND owner_ref=$2
    UNION ALL SELECT 'event', event_id, created_at, state::text FROM community_events WHERE community_id=$1 AND organizer_ref=$2
    UNION ALL SELECT 'social_post', post_id, created_at, state::text FROM community_social_posts WHERE community_id=$1 AND author_user_id=$2
  ), filtered AS (
    SELECT kind,id,date_trunc('milliseconds',created) AS created FROM inventory
    WHERE ($3::text='all' OR kind=$3) AND ($4::text[] IS NULL OR status=ANY($4))
  ), selected AS (
    SELECT * FROM filtered ORDER BY created DESC,kind COLLATE "C",id LIMIT $5 OFFSET $6
  )
  SELECT counts.total,k.kind,k.created AS created_at,
    a.showcase_id,s.submission_id,s.project_id,e.event_id,e.starts_at,n.post_id,
    COALESCE(a.title,e.title,n.title,CASE WHEN p.public_metadata_revised THEN p.title END,
      s.payload->>'title',s.seed->>'title','技能投稿草稿') AS title,
    COALESCE(a.status::text,s.status::text) AS status,COALESCE(e.state::text,n.state::text) AS state,
    COALESCE(a.aggregate_version,s.aggregate_version,e.aggregate_version) AS aggregate_version,
    COALESCE(a.visibility::text,e.visibility::text) AS visibility,
    (s.grant_hash IS NULL AND s.seed IS NULL) AS manual,
    e.event_kind='guild_skill_exchange' AND EXISTS (SELECT 1 FROM positioning_profession_memberships m
      WHERE m.community_id=e.community_id AND m.user_id=$2 AND m.guild_key=e.guild_key
      AND m.state='active' AND m.member_tier='intern') AS writes_blocked
  FROM (SELECT count(*)::int AS total FROM filtered) counts
  LEFT JOIN selected k ON true
  LEFT JOIN showcases a ON k.kind='showcase' AND a.showcase_id=k.id AND a.community_id=$1 AND a.owner_ref=$2
  LEFT JOIN skill_submissions s ON k.kind='skill_submission' AND s.submission_id=k.id AND s.community_id=$1 AND s.owner_ref=$2
  LEFT JOIN oss_projects p ON p.project_id=s.project_id AND p.community_id=s.community_id AND p.owner_ref=s.owner_ref
  LEFT JOIN community_events e ON k.kind='event' AND e.event_id=k.id AND e.community_id=$1 AND e.organizer_ref=$2
  LEFT JOIN community_social_posts n ON k.kind='social_post' AND n.post_id=k.id AND n.community_id=$1 AND n.author_user_id=$2`,
  [actor.community_id, actor.user_id, page?.kind ?? 'all', statuses, page?.limit ?? null, page?.offset ?? 0]);
  const rows = (kind: PersonalContentItem['kind']) => result.rows.filter(row => row.kind === kind);
  const ready = !actor.onboarding_required || Boolean(actor.onboarding_completed_at);
  const entries: { item: PersonalContentItem; created: number }[] = [];
  for (const row of rows('showcase')) entries.push({ created: new Date(row.created_at).getTime(), item: {
    kind: 'showcase', id: row.showcase_id, title: row.title, status: row.status, version: String(row.aggregate_version),
    path: `#my-content/showcases/${row.showcase_id}`, visibility: row.visibility,
    actions: row.status === 'published' ? ['view', 'withdraw'] : row.status === 'draft' ? ['edit', 'publish', 'withdraw'] : ['edit', 'publish'],
  } });
  for (const row of rows('skill_submission')) {
    const actions = row.status === 'published' ? ['view', 'manage'] : row.status === 'revoked' ? (row.project_id ? ['manage'] : []) : ['continue', 'withdraw'];
    if (row.status === 'ready_for_review' && ready) {
      if (row.manual) actions.push('edit');
      actions.push('publish');
    }
    entries.push({ created: new Date(row.created_at).getTime(), item: {
      kind: 'skill_submission', id: row.submission_id, title: row.title, status: row.status, version: String(row.aggregate_version),
      ...(row.project_id ? {manage_path: `#opensource?project=${row.project_id}`} : {}),
      path: row.status === 'published' ? `/development/submissions/${row.submission_id}` : `#opensource?submission=${row.submission_id}`,
      visibility: row.status === 'published' ? 'public' : 'private', actions,
    } });
  }
  for (const row of rows('event')) {
    const actions = ['view'];
    if (!row.writes_blocked) {
      if (row.state === 'pending' && new Date(row.starts_at).getTime() > Date.now()) actions.push('edit');
      if (row.state === 'pending' || row.state === 'published') actions.push('cancel');
    }
    entries.push({ created: new Date(row.created_at).getTime(), item: {
      kind: 'event', id: row.event_id, title: row.title, status: row.state, version: String(row.aggregate_version),
      path: `#events/${row.event_id}`, visibility: row.state === 'published' ? row.visibility : 'private', actions,
    } });
  }
  const posts = rows('social_post');
  // Only the paged profile read shows previews; the unpaged list keeps its shape and its cost.
  const previews = await readOwnPostPreviews(pool, actor, page ? posts.filter(row => row.state === 'active').map(row => row.post_id) : []);
  for (const row of posts) entries.push({ created: new Date(row.created_at).getTime(), item: {
    kind: 'social_post', id: row.post_id, title: row.title, status: row.state,
    ...(previews.has(row.post_id) ? { preview: previews.get(row.post_id) } : {}),
    // Social removal has no lifecycle version; media_version is not that version.
    version: null, path: `/?social-post=${row.post_id}#social`, visibility: row.state === 'active' ? 'community' : 'private',
    actions: row.state === 'active' ? ['view', 'withdraw'] : row.state === 'hidden' ? ['withdraw'] : [],
  } });
  entries.sort((a, b) => b.created - a.created || a.item.kind.localeCompare(b.item.kind) || a.item.id.localeCompare(b.item.id));
  return { items: entries.map(entry => entry.item), ...(page ? {total: result.rows[0].total} : {}) };
}

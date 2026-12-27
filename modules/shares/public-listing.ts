import { publicMemberSql } from '../community/discovery-visibility.js';
import { PUBLISHED } from '../skill-submissions/public.js';
import { feedShareSql } from './adapters/existing.js';

// A canonical repository can retain several merged legacy sources. All must still be public.
const legacySourcesStillPublicSql=`NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(x.legacy_ref) AS j(item)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN j.item->>'id' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
                THEN (j.item->>'id')::uuid END AS id
  ) k
  WHERE CASE j.item->>'kind'
    WHEN 'oss_project' THEN NOT EXISTS (
      SELECT 1 FROM oss_projects o WHERE o.project_id=k.id AND o.share_id=x.share_id
        AND o.community_id=x.community_id AND o.sharing_withdrawn_at IS NULL)
    WHEN 'skill_submission' THEN NOT EXISTS (
      SELECT 1 ${PUBLISHED} AND s.submission_id=k.id AND s.share_id=x.share_id AND s.community_id=x.community_id)
    WHEN 'book' THEN false ELSE true END
)`;

const host=`rtrim(lower(split_part(split_part(x.canonical_url,'/',3),':',1)),'.')`;
const sourceVisibleSql=`CASE x.kind
  WHEN 'link' THEN x.canonical_key ~ '^url:[a-f0-9]{64}$'
    AND x.canonical_url LIKE 'https://%' AND ${host} NOT IN ('freetwai.com',$2)
    AND ${host} NOT LIKE '%.freetwai.com'
  WHEN 'repository' THEN EXISTS (
    SELECT 1 FROM canonical_repositories r WHERE r.repo_id=x.repo_id
      AND r.provider='github' AND x.canonical_key='github:'||r.provider_repo_id
      AND r.source_repo_id IS NULL AND r.fetch_state<>'unavailable'
      AND r.current_url LIKE 'https://github.com/%'
      AND COALESCE(r.facts->>'archived','false')='false'
      AND COALESCE(r.facts->>'fork','false')='false')
    AND ${legacySourcesStillPublicSql}
  ELSE false END`;

// All readers bind $1 to the resolved public community and $2 to the configured origin hostname.
export const eligibleSql=`x.community_id=$1 AND x.state='published' AND x.reports_confirmed_at IS NULL
  AND ${feedShareSql('x')} AND ${publicMemberSql('leader','x.community_id')}
  AND EXISTS (SELECT 1 FROM share_endorsements a WHERE a.share_id=x.share_id
    AND a.user_id=leader.user_id AND a.withdrawn_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM share_group_members g WHERE g.share_id=x.share_id
    AND g.user_id=leader.user_id AND g.state='left')
  AND (${sourceVisibleSql})`;
export const listedSql=`x.public_listed_at IS NOT NULL AND (${eligibleSql})`;

export function publicGroupCountsSql(share:'c'|'x') {
  const member=publicMemberSql('u',`${share}.community_id`);
  return `1+(SELECT count(*)::int FROM share_group_members g JOIN users u ON u.user_id=g.user_id
       WHERE g.share_id=${share}.share_id AND g.community_id=${share}.community_id AND g.state='active'
         AND g.user_id<>${share}.first_sharer_user_id AND ${member}) AS member_count,
    (SELECT count(*)::int FROM share_forum_posts f JOIN users u ON u.user_id=f.author_user_id
       WHERE f.share_id=${share}.share_id AND f.community_id=${share}.community_id AND f.parent_post_id IS NULL
         AND f.removed_at IS NULL AND ${member}) AS topic_count`;
}

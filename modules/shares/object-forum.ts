import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { command, type Command } from '../../packages/db/index.js';
import { requireCondition } from '../../packages/shared/problem.js';
import type { Actor } from '../identity-membership/service.js';
import { communityPageInput, communityShare } from './object-community.js';

const text = z.string().trim().min(1).max(6000);
const topicInput = z.object({ title: z.string().trim().min(1).max(120), body: text }).strict();
const replyInput = z.object({ body: text }).strict();
const emptyBody = z.object({}).strict();
type Post = { post_id: string; parent_post_id: string | null; author_user_id: string; title: string | null; body: string; created_at: Date };
const authorSql = "json_build_object('user_id',u.user_id,'display_name',u.display_name) AS author";
async function forumPost(q: PoolClient, id: string, post: string, topicOnly = false) {
  const row = (await q.query<Post>(`SELECT p.* FROM share_forum_posts p WHERE p.share_id=$1 AND p.post_id=$2
    ${topicOnly ? 'AND p.parent_post_id IS NULL AND p.removed_at IS NULL' : `AND (p.parent_post_id IS NULL OR EXISTS(
      SELECT 1 FROM share_forum_posts t WHERE t.post_id=p.parent_post_id AND t.share_id=p.share_id AND t.parent_post_id IS NULL AND t.removed_at IS NULL))`}`, [id, post])).rows[0];
  requireCondition(row, 404, 'forum_post_not_found', '找不到這則討論。');
  return row;
}
async function requireForumQuota(q: PoolClient, user: string) {
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`share-forum/member/${user}`]);
  const n = (await q.query(`SELECT count(*)::int AS n FROM share_forum_posts WHERE author_user_id=$1
    AND created_at>=(date_trunc('day',now() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei')`, [user])).rows[0].n;
  requireCondition(n < 100, 429, 'forum_daily_limit', '今天的討論已達上限。');
}
export async function objectForumTopics(q: PoolClient, actor: Actor, id: string, raw: unknown) {
  const page = communityPageInput.parse(raw); await communityShare(q, actor, id);
  const items = (await q.query(`SELECT p.post_id,p.title,${authorSql},p.created_at,
    (SELECT count(*)::int FROM share_forum_posts r WHERE r.parent_post_id=p.post_id AND r.share_id=p.share_id
      AND r.removed_at IS NULL AND NOT is_verification_test_account(r.author_user_id)) AS reply_count
    FROM share_forum_posts p JOIN users u ON u.user_id=p.author_user_id WHERE p.share_id=$1 AND p.parent_post_id IS NULL
      AND p.removed_at IS NULL AND NOT is_verification_test_account(p.author_user_id)
    ORDER BY p.created_at DESC,p.post_id LIMIT $2 OFFSET $3`, [id, page.limit, page.offset])).rows;
  return { items, next_offset: items.length === page.limit ? page.offset + page.limit : null };
}
export async function createObjectTopic(pool: Pool, input: Command, id: string) {
  const body = topicInput.parse(input.body);
  return command(pool, input, q => communityShare(q, input.actor, id, true), async q => {
    await requireForumQuota(q, input.actor.user_id);
    const post = (await q.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,author_user_id,title,body)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING post_id,title,body,created_at`, [randomUUID(), id, input.actor.community_id, input.actor.user_id, body.title, body.body])).rows[0];
    const author = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [input.actor.user_id])).rows[0];
    return { ...post, author };
  });
}
export async function objectForumTopic(q: PoolClient, actor: Actor, id: string, topic: string, raw: unknown) {
  const page = communityPageInput.parse(raw), share = await communityShare(q, actor, id);
  const post = await forumPost(q, id, topic, true);
  const author = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [post.author_user_id])).rows[0];
  const items = (await q.query(`SELECT p.post_id,p.body,${authorSql},p.created_at,(p.author_user_id=$4 OR $5::uuid=$4) AS can_remove
    FROM share_forum_posts p JOIN users u ON u.user_id=p.author_user_id WHERE p.share_id=$1 AND p.parent_post_id=$2
      AND p.removed_at IS NULL AND NOT is_verification_test_account(p.author_user_id)
    ORDER BY p.created_at,p.post_id LIMIT $3 OFFSET $6`, [id, topic, page.limit, actor.user_id, share.first_sharer_user_id, page.offset])).rows;
  return { post_id: post.post_id, title: post.title, body: post.body, author, created_at: post.created_at,
    can_remove: post.author_user_id === actor.user_id || share.first_sharer_user_id === actor.user_id,
    replies: { items, next_offset: items.length === page.limit ? page.offset + page.limit : null } };
}
export async function replyObjectTopic(pool: Pool, input: Command, id: string, topic: string) {
  const body = replyInput.parse(input.body);
  return command(pool, input, async q => {
    await communityShare(q, input.actor, id, true); await forumPost(q, id, topic, true);
  }, async q => {
    await requireForumQuota(q, input.actor.user_id);
    const post = (await q.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,parent_post_id,author_user_id,body)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING post_id,body,created_at`, [randomUUID(), id, input.actor.community_id, topic, input.actor.user_id, body.body])).rows[0];
    const author = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [input.actor.user_id])).rows[0];
    return { ...post, author };
  });
}
export async function removeObjectPost(pool: Pool, input: Command, id: string, post: string) {
  emptyBody.parse(input.body);
  return command(pool, input, async q => {
    const share = await communityShare(q, input.actor, id, true), row = await forumPost(q, id, post);
    requireCondition(row.author_user_id === input.actor.user_id || share.first_sharer_user_id === input.actor.user_id,
      403, 'forum_remove_forbidden', '只能移除自己的討論或公會長管理的討論。');
  }, async q => {
    await q.query('UPDATE share_forum_posts SET removed_at=now(),removed_by_user_id=$3 WHERE share_id=$1 AND post_id=$2 AND removed_at IS NULL', [id, post, input.actor.user_id]);
    return { removed: true };
  });
}

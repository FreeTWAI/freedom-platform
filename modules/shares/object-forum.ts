import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { command, type Command } from '../../packages/db/index.js';
import { requireCondition } from '../../packages/shared/problem.js';
import type { Actor } from '../identity-membership/service.js';
import { notifyForumPost, redactForumNotifications } from '../member-communications/events.js';
import type { ShareRow } from './types.js';
import { lockMemberPair } from '../identity-membership/blocks.js';
import { communityPageInput, communityShare, visibleForumPost } from './object-community.js';

const text = z.string().trim().min(1).max(6000);
export const topicInput = z.object({ title: z.string().trim().min(1).max(120), body: text }).strict();
export const replyInput = z.object({ body: text }).strict();
const emptyBody = z.object({}).strict();
type Post = { post_id: string; parent_post_id: string | null; author_user_id: string; title: string | null; body: string; created_at: Date };
const authorSql = "json_build_object('user_id',u.user_id,'display_name',u.display_name) AS author";
async function visibleTopic(q: PoolClient, actor: Actor, id: string, topic: string) {
  const row = (await q.query<Post>(`SELECT p.* FROM share_forum_posts p WHERE p.share_id=$1 AND p.post_id=$4
    AND p.parent_post_id IS NULL AND ${visibleForumPost('p')}`, [id, actor.community_id, actor.user_id, topic])).rows[0];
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
      AND ${visibleForumPost('r')}) AS reply_count
    FROM share_forum_posts p JOIN users u ON u.user_id=p.author_user_id WHERE p.share_id=$1 AND p.parent_post_id IS NULL
      AND ${visibleForumPost('p')}
    ORDER BY p.created_at DESC,p.post_id LIMIT $4 OFFSET $5`, [id, actor.community_id, actor.user_id, page.limit, page.offset])).rows;
  return { items, next_offset: items.length === page.limit ? page.offset + page.limit : null };
}
export async function createObjectTopic(pool: Pool, input: Command, id: string) {
  const body = topicInput.parse(input.body);
  let share: ShareRow;
  return command(pool, input, async q => {
    share = await communityShare(q, input.actor, id, true);
    // Serialize with block changes for the notification; a member may discuss before choosing a guild.
    if (share.first_sharer_user_id && share.first_sharer_user_id !== input.actor.user_id) {
      await lockMemberPair(q, input.actor, share.first_sharer_user_id);
    }
  }, async q => {
    await requireForumQuota(q, input.actor.user_id);
    const post = (await q.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,author_user_id,title,body)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING post_id,title,body,created_at`, [randomUUID(), id, input.actor.community_id, input.actor.user_id, body.title, body.body])).rows[0];
    const author = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [input.actor.user_id])).rows[0];
    await notifyForumPost(q, input.actor, id, post, author.display_name, share);
    return { ...post, author };
  });
}
export async function objectForumTopic(q: PoolClient, actor: Actor, id: string, topic: string, raw: unknown) {
  const page = communityPageInput.parse(raw), share = await communityShare(q, actor, id);
  const post = await visibleTopic(q, actor, id, topic);
  const author = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [post.author_user_id])).rows[0];
  const items = (await q.query(`SELECT p.post_id,p.body,${authorSql},p.created_at,(p.author_user_id=$3 OR $5::uuid=$3) AS can_remove
    FROM share_forum_posts p JOIN users u ON u.user_id=p.author_user_id WHERE p.share_id=$1 AND p.parent_post_id=$4
      AND ${visibleForumPost('p')}
    ORDER BY p.created_at,p.post_id LIMIT $6 OFFSET $7`,
    [id, actor.community_id, actor.user_id, topic, share.first_sharer_user_id, page.limit, page.offset])).rows;
  return { post_id: post.post_id, title: post.title, body: post.body, author, created_at: post.created_at,
    can_remove: post.author_user_id === actor.user_id || share.first_sharer_user_id === actor.user_id,
    replies: { items, next_offset: items.length === page.limit ? page.offset + page.limit : null } };
}
export async function replyObjectTopic(pool: Pool, input: Command, id: string, topic: string) {
  const body = replyInput.parse(input.body);
  let root: Post;
  return command(pool, input, async q => {
    await communityShare(q, input.actor, id, true);
    root = await visibleTopic(q, input.actor, id, topic);
    if (root.author_user_id !== input.actor.user_id) {
      await lockMemberPair(q, input.actor, root.author_user_id);
      root = await visibleTopic(q, input.actor, id, topic);
    }
  }, async q => {
    await requireForumQuota(q, input.actor.user_id);
    const post = (await q.query(`INSERT INTO share_forum_posts(post_id,share_id,community_id,parent_post_id,author_user_id,body)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING post_id,body,created_at`, [randomUUID(), id, input.actor.community_id, topic, input.actor.user_id, body.body])).rows[0];
    const author = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [input.actor.user_id])).rows[0];
    await notifyForumPost(q, input.actor, id, post, author.display_name, root);
    return { ...post, author };
  });
}
export async function removeObjectPost(pool: Pool, input: Command, id: string, post: string) {
  emptyBody.parse(input.body);
  return command(pool, input, async q => {
    const share = await communityShare(q, input.actor, id, true);
    const row = (await q.query<Post>(`SELECT p.author_user_id FROM share_forum_posts p WHERE p.share_id=$1 AND p.post_id=$2
      AND (p.parent_post_id IS NULL OR EXISTS(SELECT 1 FROM share_forum_posts t
        WHERE t.post_id=p.parent_post_id AND t.share_id=p.share_id AND t.parent_post_id IS NULL AND t.removed_at IS NULL))`, [id, post])).rows[0];
    requireCondition(row, 404, 'forum_post_not_found', '找不到這則討論。');
    requireCondition(row.author_user_id === input.actor.user_id || share.first_sharer_user_id === input.actor.user_id,
      403, 'forum_remove_forbidden', '只能移除自己的討論或公會長管理的討論。');
  }, async q => {
    await q.query('UPDATE share_forum_posts SET removed_at=now(),removed_by_user_id=$3 WHERE share_id=$1 AND post_id=$2 AND removed_at IS NULL', [id, post, input.actor.user_id]);
    await redactForumNotifications(q, id, post);
    return { removed: true };
  });
}

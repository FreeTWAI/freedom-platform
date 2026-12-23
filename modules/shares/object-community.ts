import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { command, type Command } from '../../packages/db/index.js';
import { requireCondition } from '../../packages/shared/problem.js';
import type { Actor } from '../identity-membership/service.js';
import { visibleShare } from './service.js';

export const communityPageInput = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
}).strict();
const emptyBody = z.object({}).strict();

export async function communityShare(q: PoolClient, actor: Actor, id: string, lock = false) {
  const share = await visibleShare(q, actor, id, lock);
  requireCondition(share.first_sharer_user_id, 404, 'not_found', '找不到分享。');
  return share;
}
async function memberCount(q: PoolClient, id: string, leader: string) {
  return 1 + (await q.query(`SELECT count(*)::int AS n FROM share_group_members
    WHERE share_id=$1 AND user_id<>$2 AND state='active' AND NOT is_verification_test_account(user_id)`, [id, leader])).rows[0].n;
}
export async function objectCommunity(q: PoolClient, actor: Actor, id: string, raw: unknown) {
  communityPageInput.parse(raw);
  const share = await communityShare(q, actor, id);
  const leader = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [share.first_sharer_user_id])).rows[0];
  const isLeader = leader.user_id === actor.user_id;
  const joined = isLeader || Boolean((await q.query("SELECT 1 FROM share_group_members WHERE share_id=$1 AND user_id=$2 AND state='active'", [id, actor.user_id])).rowCount);
  const topics = (await q.query(`SELECT count(*)::int AS n FROM share_forum_posts WHERE share_id=$1 AND parent_post_id IS NULL
    AND removed_at IS NULL AND NOT is_verification_test_account(author_user_id)`, [id])).rows[0].n;
  return { share_id: id, object_type: share.link_type??share.kind, leader, guild_key: share.guild_key, group: { member_count: await memberCount(q, id, leader.user_id), joined, is_leader: isLeader }, forum: { topic_count: topics } };
}
export async function joinObjectGroup(pool: Pool, input: Command, id: string) {
  emptyBody.parse(input.body);
  return command(pool, input, q => communityShare(q, input.actor, id, true), async q => {
    const share = await communityShare(q, input.actor, id);
    if (share.first_sharer_user_id !== input.actor.user_id) await q.query(`INSERT INTO share_group_members(share_id,community_id,user_id)
      VALUES($1,$2,$3) ON CONFLICT(share_id,user_id) DO UPDATE SET state='active',joined_at=now(),updated_at=now()
      WHERE share_group_members.state='left'`, [id, share.community_id, input.actor.user_id]);
    return { joined: true, member_count: await memberCount(q, id, share.first_sharer_user_id!) };
  });
}
export async function leaveObjectGroup(pool: Pool, input: Command, id: string) {
  emptyBody.parse(input.body);
  return command(pool, input, async q => {
    const share = await communityShare(q, input.actor, id, true);
    requireCondition(share.first_sharer_user_id !== input.actor.user_id, 409, 'object_leader_cannot_leave', '公會長不能退出。');
  }, async q => {
    const share = await communityShare(q, input.actor, id);
    await q.query("UPDATE share_group_members SET state='left',updated_at=now() WHERE share_id=$1 AND user_id=$2 AND state='active'", [id, input.actor.user_id]);
    return { joined: false, member_count: await memberCount(q, id, share.first_sharer_user_id!) };
  });
}
export async function objectGroupMembers(q: PoolClient, actor: Actor, id: string, raw: unknown) {
  const page = communityPageInput.parse(raw), share = await communityShare(q, actor, id);
  const items = (await q.query(`SELECT user_id,display_name,role,joined_at FROM (
    SELECT u.user_id,u.display_name,'leader' AS role,$3::timestamptz AS joined_at,0 AS ordering FROM users u
      WHERE u.user_id=$2 AND NOT is_verification_test_account(u.user_id)
    UNION ALL SELECT u.user_id,u.display_name,'member',m.joined_at,1 FROM share_group_members m JOIN users u USING(user_id)
      WHERE m.share_id=$1 AND m.user_id<>$2 AND m.state='active' AND NOT is_verification_test_account(m.user_id)
    ) members ORDER BY ordering,joined_at,user_id LIMIT $4 OFFSET $5`, [id, share.first_sharer_user_id, share.created_at, page.limit, page.offset])).rows;
  return { items, next_offset: items.length === page.limit ? page.offset + page.limit : null };
}

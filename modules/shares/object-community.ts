import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import { command, type Command } from '../../packages/db/index.js';
import { legacyMemberReceiptPorts, memberReceiptOperation } from '../../packages/db/member-command.js';
import { requireCondition } from '../../packages/shared/problem.js';
import type { Actor } from '../identity-membership/service.js';
import { visibleShare } from './service.js';

export const communityPageInput = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
}).strict();
const emptyBody = z.object({}).strict();

export async function communityShare(q: PoolClient, actor: Actor, id: string, lock = false) {
  const share = await visibleShare(q, actor, id, lock, 'object-community');
  requireCondition(share.first_sharer_user_id, 404, 'not_found', '找不到分享。');
  return share;
}
// Members can join before choosing a guild. The public wall and link preview still require onboarding.
const groupMembersSql = `FROM share_group_members m JOIN users u USING(user_id,community_id)
  WHERE m.share_id=$1 AND m.state='active' AND u.active AND NOT is_verification_test_account(m.user_id)`;

async function memberCount(q: PoolClient, id: string, leader: string) {
  return (await q.query(`SELECT (NOT is_verification_test_account($2))::int + count(*)::int AS n
    ${groupMembersSql} AND m.user_id<>$2`, [id, leader])).rows[0].n;
}
async function currentGuildOfficer(q: PoolClient, actor: Actor, guild: string | null, lock = false) {
  if (guild === null) return false;
  return Boolean((await q.query(`SELECT 1 FROM positioning_guild_officers o
    JOIN positioning_profession_memberships m ON m.community_id=o.community_id AND m.guild_key=o.guild_key AND m.user_id=o.user_id AND m.state='active'
    WHERE o.community_id=$1 AND o.guild_key=$2 AND o.user_id=$3${lock ? ' FOR SHARE OF m,o' : ''}`, [actor.community_id, guild, actor.user_id])).rowCount);
}
export async function categorizeObject(pool: Pool, input: Command, id: string) {
  const body = z.object({ guild_key: z.string().max(100).nullable() }).strict().parse(input.body);
  let canWrite = false;
  return command(pool, input, async q => {
    const share = await communityShare(q, input.actor, id, true);
    const isLeader = share.first_sharer_user_id === input.actor.user_id;
    canWrite = isLeader || (body.guild_key === null && await currentGuildOfficer(q, input.actor, share.guild_key, true));
    if (!canWrite) {
      // Clearing the guild can revoke the officer's own authority. Admit only a prior clear
      // to the command core's normal digest check and replay, never a new write.
      const receipts = legacyMemberReceiptPorts<{ share_id: string; guild_key: string | null }>({ ...input, operation: memberReceiptOperation(input) });
      const prior = await receipts.readReceipt(q);
      requireCondition(prior?.response?.share_id === id && prior.response.guild_key === null, 403, 'object_leader_required', '只有這個分享的公會長可以調整分類。');
      return;
    }
    if (body.guild_key !== null) requireCondition((await q.query('SELECT 1 FROM positioning_guild_catalog WHERE guild_key=$1', [body.guild_key])).rowCount, 422, 'guild_not_found', '找不到公會。');
  }, async q => {
    requireCondition(canWrite, 403, 'object_leader_required', '只有這個分享的公會長可以調整分類。');
    await q.query('UPDATE shares SET guild_key=$2 WHERE share_id=$1 AND community_id=$3 AND guild_key IS DISTINCT FROM $2', [id, body.guild_key, input.actor.community_id]);
    return { share_id: id, guild_key: body.guild_key };
  });
}
// Forum and roster queries bind $1 share, $2 community, $3 viewer before paging.
function notBlocked(member: 'p.author_user_id' | 'r.author_user_id' | 'members.user_id') {
  return `NOT EXISTS (SELECT 1 FROM member_interaction_blocks b WHERE b.community_id=$2 AND b.state='active'
    AND ((b.owner_ref=$3 AND b.target_ref=${member}) OR (b.target_ref=$3 AND b.owner_ref=${member})))`;
}
export function visibleForumPost(alias: 'p' | 'r') {
  return `${alias}.removed_at IS NULL AND NOT is_verification_test_account(${alias}.author_user_id)
    AND ${notBlocked(`${alias}.author_user_id`)}`;
}

export async function objectCommunity(q: PoolClient, actor: Actor, id: string, raw: unknown) {
  communityPageInput.parse(raw);
  const share = await communityShare(q, actor, id);
  const leader = (await q.query('SELECT user_id,display_name FROM users WHERE user_id=$1', [share.first_sharer_user_id])).rows[0];
  const isLeader = leader.user_id === actor.user_id;
  const joined = isLeader || Boolean((await q.query("SELECT 1 FROM share_group_members WHERE share_id=$1 AND user_id=$2 AND state='active'", [id, actor.user_id])).rowCount);
  const topics = (await q.query(`SELECT count(*)::int AS n FROM share_forum_posts p WHERE p.share_id=$1 AND p.parent_post_id IS NULL
    AND ${visibleForumPost('p')}`, [id, actor.community_id, actor.user_id])).rows[0].n;
  return { share_id: id, object_type: share.link_type??share.kind, leader, guild_key: share.guild_key, can_categorize: isLeader, can_uncategorize: isLeader || await currentGuildOfficer(q, actor, share.guild_key), group: { member_count: await memberCount(q, id, leader.user_id), joined, is_leader: isLeader }, forum: { topic_count: topics } };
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
    SELECT u.user_id,u.display_name,'leader' AS role,$5::timestamptz AS joined_at,0 AS ordering FROM users u
      WHERE u.user_id=$4 AND NOT is_verification_test_account(u.user_id)
    UNION ALL SELECT u.user_id,u.display_name,'member',m.joined_at,1
      ${groupMembersSql} AND m.user_id<>$4
    ) members WHERE ${notBlocked('members.user_id')} ORDER BY ordering,joined_at,user_id LIMIT $6 OFFSET $7`,
    [id, actor.community_id, actor.user_id, share.first_sharer_user_id, share.created_at, page.limit, page.offset])).rows;
  return { items, next_offset: items.length === page.limit ? page.offset + page.limit : null };
}

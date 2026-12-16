// SQL queries used by more than one route file.
import { query } from './db.js';
import { AVATAR_STACK_LIMIT } from './lib/constants.js';
import { USER_FIELDS } from './middleware.js';

/**
 * The user's groups with their role, member count, active hangouts and a few member
 * avatars (for the group cards), newest group first.
 */
export async function listUserGroups(userId) {
  const groups = await query(
    `SELECT g.id, g.name, g.icon, g.color, g.description, my.role,
       (SELECT COUNT(*)::int FROM group_members m WHERE m.group_id = g.id) AS "memberCount",
       (SELECT COUNT(*)::int FROM hangouts h
         WHERE h.group_id = g.id AND h.status IN ('voting', 'confirmed')) AS "activeHangoutCount"
     FROM groups g
     JOIN group_members my ON my.group_id = g.id AND my.user_id = $1
     ORDER BY g.created_at DESC`,
    [userId],
  );
  for (const group of groups) {
    group.previewMembers = (await listMembers(group.id)).slice(0, AVATAR_STACK_LIMIT).map((m) => m.user);
  }
  return groups;
}

/** Members of a group, admins first, then by who joined first. Each is { userId, role, user }. */
export async function listMembers(groupId) {
  const rows = await query(
    `SELECT m.user_id AS "userId", m.role, m.joined_at AS "joinedAt", ${USER_FIELDS}
     FROM group_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = $1
     ORDER BY m.role = 'admin' DESC, m.joined_at, u.id`,
    [groupId],
  );
  return rows.map(({ userId, role, joinedAt, ...user }) => ({ userId, role, joinedAt, user }));
}

/**
 * Takes a user out of a group (leaving, being removed, deleting the account). A group must
 * keep an admin: when its last admin goes, the longest-standing member becomes admin, and
 * a group with nobody left is deleted. Their answers and votes there are removed too.
 * @param {object} client a transaction client (see transaction() in db.js)
 */
export async function removeFromGroup(client, groupId, userId) {
  await client.query(
    `DELETE FROM time_responses r USING time_options t, hangouts h
     WHERE r.time_option_id = t.id AND t.hangout_id = h.id AND h.group_id = $1 AND r.user_id = $2`,
    [groupId, userId],
  );
  await client.query(
    `DELETE FROM place_votes v USING place_options p, hangouts h
     WHERE v.place_option_id = p.id AND p.hangout_id = h.id AND h.group_id = $1 AND v.user_id = $2`,
    [groupId, userId],
  );
  await client.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId]);

  const { rows: left } = await client.query(
    'SELECT user_id, role FROM group_members WHERE group_id = $1 ORDER BY joined_at, user_id',
    [groupId],
  );
  if (left.length === 0) {
    await client.query('DELETE FROM groups WHERE id = $1', [groupId]);
  } else if (!left.some((member) => member.role === 'admin')) {
    await client.query(
      "UPDATE group_members SET role = 'admin' WHERE group_id = $1 AND user_id = $2",
      [groupId, left[0].user_id],
    );
  }
}

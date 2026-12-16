import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { query, queryOne, transaction } from '../db.js';
import {
  CATEGORIES,
  COLORS,
  GROUP_DESCRIPTION_MAX_LENGTH,
  GROUP_ICONS,
  GROUP_NAME_MAX_LENGTH,
  STATUS_CHIPS,
} from '../lib/constants.js';
import { formatDate, formatDateTime, formatDaysAgo } from '../lib/dates.js';
import { text } from '../lib/forms.js';
import { computeCrewStats } from '../lib/voting.js';
import { HttpError, requireAuth, requireGroupAdmin, requireGroupMember } from '../middleware.js';
import { listMembers, listUserGroups, removeFromGroup } from '../queries.js';

const router = Router();
// Everything under /groups needs a signed-in user; /join/:code is also open to guests.
router.use('/groups', requireAuth);

/** A random, unguessable invite code (F3.2): 16 random bytes, URL-safe characters. */
function newInviteCode() {
  return randomBytes(16).toString('base64url');
}

function inviteUrl(group) {
  return `${process.env.APP_URL ?? 'http://localhost:3000'}/join/${group.invite_code}`;
}

/** Reads and checks the group form (F3.1). Returns { values, errors }. */
function readGroupForm(body) {
  const values = {
    name: text(body.name),
    icon: body.icon,
    color: body.color,
    description: text(body.description),
  };
  const errors = {};
  if (!values.name) errors.name = 'Give the group a name.';
  else if (values.name.length > GROUP_NAME_MAX_LENGTH) errors.name = `Use at most ${GROUP_NAME_MAX_LENGTH} characters.`;
  if (!GROUP_ICONS.includes(values.icon)) errors.icon = 'Pick an icon.';
  if (!COLORS.includes(values.color)) errors.color = 'Pick a colour.';
  if (values.description.length > GROUP_DESCRIPTION_MAX_LENGTH) {
    errors.description = `Use at most ${GROUP_DESCRIPTION_MAX_LENGTH} characters.`;
  }
  return { values, errors };
}

// ---------- My groups and new group (F3.1) ----------

router.get('/groups', async (req, res) => {
  res.render('pages/groups/index', { title: 'My groups', groups: await listUserGroups(req.user.id) });
});

function renderNewGroup(res, { values = { icon: GROUP_ICONS[0], color: COLORS[0] }, errors = {}, status = 200 } = {}) {
  res.status(status).render('pages/groups/new', {
    title: 'New group',
    values,
    errors,
    icons: GROUP_ICONS,
    colors: COLORS,
  });
}

router.get('/groups/new', (req, res) => renderNewGroup(res));

router.post('/groups/new', async (req, res) => {
  const { values, errors } = readGroupForm(req.body);
  if (Object.keys(errors).length > 0) return renderNewGroup(res, { values, errors, status: 422 });

  // The group and its first member (the author, as admin) are saved together.
  const group = await transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO groups (name, icon, color, description, invite_code, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [values.name, values.icon, values.color, values.description || null, newInviteCode(), req.user.id],
    );
    await client.query(
      "INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'admin')",
      [rows[0].id, req.user.id],
    );
    return rows[0];
  });

  req.flash('success', 'Group created. Share the invite link with your friends.');
  res.redirect(`/groups/${group.id}`);
});

// ---------- Group page (F3.3, F10) ----------

/** The one line under a hangout's title on the group page. */
function describeHangout(hangout) {
  if (hangout.status === 'voting') {
    return `Voting · ${hangout.timeCount} time options · closes ${formatDateTime(hangout.votingDeadline)}`;
  }
  if (hangout.status === 'confirmed') {
    const when = formatDateTime(hangout.finalStart);
    return hangout.placeName ? `${when} · ${hangout.placeName}` : when;
  }
  const date = hangout.finalStart ?? hangout.firstStart;
  return date ? formatDate(date) : '';
}

/** Names for a stat, e.g. "Ana" or "Ana & Iva". */
function leaderNames(leaders, members) {
  const names = leaders.userIds.map(
    (id) => members.find((member) => member.userId === id).user.name.split(' ')[0],
  );
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names.at(-1)}` : names[0];
}

const times = (count) => `${count} ${count === 1 ? 'time' : 'times'}`;

/** Crew stats (F10.1) for the card, from the group's done hangouts. */
async function loadCrewStats(groupId, members) {
  const done = await query(
    `SELECT h.organizer_id AS "organizerId", p.name AS "placeName",
       t.starts_at AS "startsAt", t.duration_minutes AS "durationMinutes",
       ARRAY(SELECT r.user_id FROM time_responses r
             WHERE r.time_option_id = t.id AND r.answer = 'yes') AS "yesUserIds"
     FROM hangouts h
     JOIN time_options t ON t.id = h.final_time_id
     LEFT JOIN place_options p ON p.id = h.final_place_id
     WHERE h.group_id = $1 AND h.status = 'done'`,
    [groupId],
  );
  const stats = computeCrewStats(done, members.map((member) => member.userId));
  if (!stats) return null;

  return {
    hangoutCount: stats.hangoutCount,
    mostReliable: stats.mostReliable && {
      names: leaderNames(stats.mostReliable, members),
      detail: `could go ${times(stats.mostReliable.count)}`,
    },
    topOrganiser: stats.topOrganiser && {
      names: leaderNames(stats.topOrganiser, members),
      detail: `organised ${times(stats.topOrganiser.count)}`,
    },
    favouritePlace: stats.favouritePlace && {
      name: stats.favouritePlace.name,
      detail: times(stats.favouritePlace.count),
    },
    lastHangout: formatDaysAgo(stats.lastHangoutEnd, new Date()),
  };
}

router.get('/groups/:groupId', requireGroupMember, async (req, res) => {
  const group = req.group;
  const members = await listMembers(group.id);
  const hangouts = await query(
    `SELECT h.id, h.title, h.category, h.status, h.voting_deadline AS "votingDeadline",
       ft.starts_at AS "finalStart", p.name AS "placeName",
       (SELECT MIN(t.starts_at) FROM time_options t WHERE t.hangout_id = h.id) AS "firstStart",
       (SELECT COUNT(*)::int FROM time_options t WHERE t.hangout_id = h.id) AS "timeCount"
     FROM hangouts h
     LEFT JOIN time_options ft ON ft.id = h.final_time_id
     LEFT JOIN place_options p ON p.id = h.final_place_id
     WHERE h.group_id = $1
     ORDER BY h.created_at DESC`,
    [group.id],
  );
  const toCard = (hangout) => ({
    id: hangout.id,
    title: hangout.title,
    icon: CATEGORIES[hangout.category].icon,
    detail: describeHangout(hangout),
    chip: STATUS_CHIPS[hangout.status],
  });

  res.render('pages/groups/show', {
    title: group.name,
    group,
    isAdmin: req.membership.role === 'admin',
    members,
    activeHangouts: hangouts.filter((h) => ['voting', 'confirmed'].includes(h.status)).map(toCard),
    pastHangouts: hangouts.filter((h) => ['done', 'cancelled'].includes(h.status)).map(toCard),
    inviteUrl: inviteUrl(group),
    stats: await loadCrewStats(group.id, members),
  });
});

router.post('/groups/:groupId/leave', requireGroupMember, async (req, res) => {
  await transaction((client) => removeFromGroup(client, req.group.id, req.user.id));
  req.flash('success', `You left ${req.group.name}.`);
  res.redirect('/groups');
});

// ---------- Settings (admin only, F3.2, F3.3) ----------

async function renderSettings(req, res, { values = req.group, errors = {}, status = 200 } = {}) {
  res.status(status).render('pages/groups/settings', {
    title: `${req.group.name} settings`,
    group: req.group,
    values,
    errors,
    members: await listMembers(req.group.id),
    icons: GROUP_ICONS,
    colors: COLORS,
    inviteUrl: inviteUrl(req.group),
  });
}

const admin = [requireGroupMember, requireGroupAdmin];

router.get('/groups/:groupId/settings', admin, (req, res) => renderSettings(req, res));

router.post('/groups/:groupId/settings', admin, async (req, res) => {
  const { values, errors } = readGroupForm(req.body);
  if (Object.keys(errors).length > 0) return renderSettings(req, res, { values, errors, status: 422 });

  await query('UPDATE groups SET name = $1, icon = $2, color = $3, description = $4 WHERE id = $5', [
    values.name,
    values.icon,
    values.color,
    values.description || null,
    req.group.id,
  ]);
  req.flash('success', 'Group saved.');
  res.redirect(`/groups/${req.group.id}/settings`);
});

// A new code makes the old link stop working (F3.2).
router.post('/groups/:groupId/invite/regenerate', admin, async (req, res) => {
  await query('UPDATE groups SET invite_code = $1 WHERE id = $2', [newInviteCode(), req.group.id]);
  req.flash('success', 'New invite link created. The old one no longer works.');
  res.redirect(`/groups/${req.group.id}/settings`);
});

/** The member from the URL, who must be in this group and not an admin. */
async function findOtherMember(req) {
  const userId = Number(req.params.userId);
  const member = await queryOne(
    'SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2',
    [req.group.id, userId],
  );
  if (!member) throw new HttpError(404, 'Member not found');
  if (member.role === 'admin') throw new HttpError(400, 'Admins cannot be changed here.');
  return userId;
}

router.post('/groups/:groupId/members/:userId/promote', admin, async (req, res) => {
  const userId = await findOtherMember(req);
  await query("UPDATE group_members SET role = 'admin' WHERE group_id = $1 AND user_id = $2", [
    req.group.id,
    userId,
  ]);
  req.flash('success', 'Member is now an admin.');
  res.redirect(`/groups/${req.group.id}/settings`);
});

router.post('/groups/:groupId/members/:userId/remove', admin, async (req, res) => {
  const userId = await findOtherMember(req);
  await transaction((client) => removeFromGroup(client, req.group.id, userId));
  req.flash('success', 'Member removed from the group.');
  res.redirect(`/groups/${req.group.id}/settings`);
});

router.post('/groups/:groupId/delete', admin, async (req, res) => {
  if (req.body.confirm !== 'on') {
    return renderSettings(req, res, {
      errors: { delete: 'Tick the box to confirm.' },
      status: 422,
    });
  }
  // ON DELETE CASCADE removes members, hangouts, answers and votes with it.
  await query('DELETE FROM groups WHERE id = $1', [req.group.id]);
  req.flash('success', `${req.group.name} was deleted.`);
  res.redirect('/groups');
});

// ---------- Invites (F3.2) ----------

/** The group behind an invite code, with what the invite page shows. */
async function findInvite(code) {
  const group = await queryOne(
    `SELECT g.*, (SELECT COUNT(*)::int FROM hangouts h
       WHERE h.group_id = g.id AND h.status IN ('voting', 'confirmed')) AS "activeHangoutCount"
     FROM groups g WHERE g.invite_code = $1`,
    [code],
  );
  if (!group) throw new HttpError(404, 'This invite link is not valid any more.');

  const members = await listMembers(group.id);
  group.memberCount = members.length;
  group.previewMembers = members.slice(0, 5).map((member) => member.user);
  group.createdBy = members.find((member) => member.userId === group.created_by)?.user ?? null;
  return group;
}

// Guests may open the link: they see the group and are asked to register first.
router.get('/join/:code', async (req, res) => {
  const group = await findInvite(req.params.code);
  const joinPath = `/join/${req.params.code}`;

  if (!req.user) {
    const returnTo = encodeURIComponent(joinPath);
    return res.render('pages/invite/guest', {
      layout: 'layouts/auth',
      title: `Join ${group.name}`,
      group,
      registerUrl: `/register?returnTo=${returnTo}`,
      loginUrl: `/login?returnTo=${returnTo}`,
    });
  }

  const isMember = await queryOne('SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2', [
    group.id,
    req.user.id,
  ]);
  if (isMember) return res.redirect(`/groups/${group.id}`);

  res.render('pages/invite/show', { title: `Join ${group.name}`, group, joinPath });
});

router.post('/join/:code', requireAuth, async (req, res) => {
  const group = await findInvite(req.params.code);
  // ON CONFLICT: clicking "Join" twice does not fail.
  await query(
    'INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [group.id, req.user.id],
  );
  req.flash('success', `Welcome to ${group.name}!`);
  res.redirect(`/groups/${group.id}`);
});

export default router;

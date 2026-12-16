import { Router } from 'express';
import { query } from '../db.js';
import { CATEGORIES, STATUS_CHIPS, URGENT_DEADLINE_MS } from '../lib/constants.js';
import {
  formatDateTime,
  formatDayParts,
  formatLongDate,
  formatMonthShort,
  formatMonthYear,
  formatTimeLeft,
} from '../lib/dates.js';
import { text } from '../lib/forms.js';
import { requireAuth } from '../middleware.js';
import { listUserGroups } from '../queries.js';

const router = Router();

// ---------- Public pages ----------

router.get('/', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('pages/home/landing', { layout: 'layouts/public' });
});

router.get('/about', (req, res) => {
  res.render('pages/home/about', { layout: 'layouts/public', title: 'About' });
});

// ---------- Dashboard (F9) ----------

function describeGroup(group) {
  const members = `${group.memberCount} ${group.memberCount === 1 ? 'member' : 'members'}`;
  const active = group.activeHangoutCount === 0 ? 'nothing planned' : `${group.activeHangoutCount} active`;
  return `${members} · ${active}`;
}

router.get('/dashboard', requireAuth, async (req, res) => {
  const userId = req.user.id;
  const now = new Date();

  // "Waiting for you": open votes in my groups where I have not answered any time yet.
  const waiting = await query(
    `SELECT h.id, h.title, h.voting_deadline AS "votingDeadline", g.name AS "groupName",
       (SELECT COUNT(*)::int FROM time_options t WHERE t.hangout_id = h.id) AS "timeCount",
       (SELECT COUNT(*)::int FROM group_members m WHERE m.group_id = g.id) AS "memberCount",
       (SELECT COUNT(DISTINCT r.user_id)::int FROM time_responses r
          JOIN time_options t ON t.id = r.time_option_id
          JOIN group_members m ON m.user_id = r.user_id AND m.group_id = g.id
          WHERE t.hangout_id = h.id) AS "answeredCount"
     FROM hangouts h
     JOIN groups g ON g.id = h.group_id
     JOIN group_members me ON me.group_id = g.id AND me.user_id = $1
     WHERE h.status = 'voting' AND h.voting_deadline > now()
       AND NOT EXISTS (
         SELECT 1 FROM time_responses r JOIN time_options t ON t.id = r.time_option_id
         WHERE t.hangout_id = h.id AND r.user_id = $1)
     ORDER BY h.voting_deadline`,
    [userId],
  );

  // "Next hangouts": confirmed hangouts in my groups, soonest first.
  const upcoming = await query(
    `SELECT h.id, h.title, h.category, g.name AS "groupName",
       t.starts_at AS "startsAt", p.name AS "placeName"
     FROM hangouts h
     JOIN groups g ON g.id = h.group_id
     JOIN group_members me ON me.group_id = g.id AND me.user_id = $1
     JOIN time_options t ON t.id = h.final_time_id
     LEFT JOIN place_options p ON p.id = h.final_place_id
     WHERE h.status = 'confirmed'
     ORDER BY t.starts_at`,
    [userId],
  );

  const groups = await listUserGroups(userId);

  res.render('pages/dashboard/index', {
    title: 'Dashboard',
    today: formatLongDate(now),
    greetingName: req.user.nickname || req.user.name.split(' ')[0],
    groups: groups.map((group) => ({ ...group, detail: describeGroup(group) })),
    waiting: waiting.map((hangout) => ({
      id: hangout.id,
      title: hangout.title,
      detail: `${hangout.groupName} · ${hangout.timeCount} time options · ${hangout.answeredCount} of ${hangout.memberCount} voted`,
      timeLeft: formatTimeLeft(hangout.votingDeadline, now),
      isUrgent: hangout.votingDeadline - now < URGENT_DEADLINE_MS,
    })),
    upcoming: upcoming.map((hangout) => ({
      id: hangout.id,
      title: hangout.title,
      icon: CATEGORIES[hangout.category].icon,
      month: formatMonthShort(hangout.startsAt),
      day: formatDayParts(hangout.startsAt).day,
      detail: [hangout.groupName, formatDateTime(hangout.startsAt), hangout.placeName]
        .filter(Boolean)
        .join(' · '),
    })),
  });
});

// ---------- Archive (F8.4) ----------

const ARCHIVE_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'done', label: 'Done' },
  { value: 'cancelled', label: 'Cancelled' },
];

router.get('/archive', requireAuth, async (req, res) => {
  const search = text(req.query.q);
  const status = ARCHIVE_FILTERS.some((f) => f.value === req.query.status) ? req.query.status : 'all';
  const statuses = status === 'all' ? ['done', 'cancelled'] : [status];

  // Done hangouts are dated by the chosen time, cancelled ones by their first time option.
  const hangouts = await query(
    `SELECT h.id, h.title, h.category, h.status, g.name AS "groupName", p.name AS "placeName",
       COALESCE(ft.starts_at, (SELECT MIN(t.starts_at) FROM time_options t WHERE t.hangout_id = h.id),
         h.created_at) AS "date"
     FROM hangouts h
     JOIN groups g ON g.id = h.group_id
     JOIN group_members me ON me.group_id = g.id AND me.user_id = $1
     LEFT JOIN time_options ft ON ft.id = h.final_time_id
     LEFT JOIN place_options p ON p.id = h.final_place_id
     WHERE h.status = ANY($2) AND ($3 = '' OR h.title ILIKE '%' || $3 || '%')
     ORDER BY "date" DESC`,
    [req.user.id, statuses, search],
  );

  // One block per month: "December 2026", then its hangouts.
  const months = [];
  for (const hangout of hangouts) {
    const month = formatMonthYear(hangout.date);
    if (months.at(-1)?.month !== month) months.push({ month, hangouts: [] });
    const day = formatDayParts(hangout.date);
    months.at(-1).hangouts.push({
      ...hangout,
      weekday: day.weekday.slice(0, 3).toUpperCase(),
      day: day.day,
      icon: CATEGORIES[hangout.category].icon,
      chip: STATUS_CHIPS[hangout.status],
      isCancelled: hangout.status === 'cancelled',
    });
  }

  res.render('pages/archive/index', {
    title: 'Archive',
    search,
    status,
    filters: ARCHIVE_FILTERS,
    months,
  });
});

export default router;

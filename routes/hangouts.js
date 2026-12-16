import { Router } from 'express';
import { query, queryOne, transaction } from '../db.js';
import {
  ANSWERS,
  CANCEL_REASON_MAX_LENGTH,
  CATEGORIES,
  DESCRIPTION_MAX_LENGTH,
  LENGTH_CHOICES,
  MAX_PLACE_OPTIONS,
  MAX_TIME_OPTIONS,
  MIN_TIME_OPTIONS,
  PLACE_ADDRESS_MAX_LENGTH,
  PLACE_NAME_MAX_LENGTH,
  PLACE_NOTE_MAX_LENGTH,
  STATUS_CHIPS,
  TITLE_MAX_LENGTH,
  URL_MAX_LENGTH,
} from '../lib/constants.js';
import {
  formatDate,
  formatDateTime,
  formatDayParts,
  formatTimeRange,
  formatWeekdayDate,
  getEndTime,
  toDateTimeLocal,
  toZonedParts,
  zonedTimeToUtc,
} from '../lib/dates.js';
import { isWebUrl, list, text } from '../lib/forms.js';
import { buildCalendarLink, pickBestPlace, pickBestTimes, rankTimes, summarizeTimes } from '../lib/voting.js';
import {
  HttpError,
  requireAuth,
  requireGroupMember,
  requireHangoutMember,
  requireOpenVoting,
  requireOrganizer,
  requireStatus,
} from '../middleware.js';
import { listMembers, listUserGroups } from '../queries.js';

const router = Router();
router.use(['/hangouts', '/groups'], requireAuth);

const ANSWER_FIELD = 'answer-';
const hangoutUrl = (id) => `/hangouts/${id}`;

// ---------- Reading the hangout form (F4.1–F4.4) ----------

/**
 * Reads the new/edit form and checks it. Times and places arrive as repeated fields
 * (timeDate, timeDate, ...); row i is made of the i-th value of each field.
 * Empty rows are ignored, so hidden spare rows on the page do not count.
 * @returns {{ values: object, errors: object, data: object }} values to show the form
 *   again, errors per section, and data ready for the database
 */
function readHangoutForm(body, now = new Date()) {
  const errors = {};
  const title = text(body.title);
  const description = text(body.description);
  const category = body.category;

  if (!title) errors.title = 'Give the hangout a title.';
  else if (title.length > TITLE_MAX_LENGTH) errors.title = `Use at most ${TITLE_MAX_LENGTH} characters.`;
  if (!CATEGORIES[category]) errors.category = 'Pick a category.';
  if (description.length > DESCRIPTION_MAX_LENGTH) {
    errors.description = `Use at most ${DESCRIPTION_MAX_LENGTH} characters.`;
  }

  // Time options (F4.2): 2–10, each with a date and a start, none in the past.
  const dates = list(body.timeDate);
  const times = dates
    .map((date, i) => ({
      date: text(date),
      start: text(list(body.timeStart)[i]),
      length: text(list(body.timeLength)[i]),
    }))
    .filter((time) => time.date || time.start);
  const timeData = [];
  for (const time of times) {
    const startsAt = zonedTimeToUtc(time.date, time.start);
    const durationMinutes = time.length ? Number(time.length) : null;
    if (!startsAt) errors.times = 'Every time option needs a valid date and start time.';
    else if (startsAt <= now) errors.times = 'Time options cannot be in the past.';
    else if (durationMinutes !== null && !LENGTH_CHOICES.includes(durationMinutes)) errors.times = 'Pick a length from the list.';
    else timeData.push({ startsAt, durationMinutes });
  }
  const uniqueStarts = new Set(timeData.map((time) => time.startsAt.getTime()));
  if (!errors.times && uniqueStarts.size !== timeData.length) errors.times = 'Two time options start at the same time.';
  if (!errors.times && (times.length < MIN_TIME_OPTIONS || times.length > MAX_TIME_OPTIONS)) {
    errors.times = `Suggest ${MIN_TIME_OPTIONS} to ${MAX_TIME_OPTIONS} time options.`;
  }

  // Places (F4.3) are optional; a filled row needs at least a name.
  const field = (name, i) => text(list(body[name])[i]);
  const places = list(body.placeName)
    .map((name, i) => ({
      id: field('placeId', i),
      name: text(name),
      address: field('placeAddress', i),
      mapsUrl: field('placeMapsUrl', i),
      note: field('placeNote', i),
    }))
    .filter((place) => place.name || place.address || place.mapsUrl || place.note);
  for (const place of places) {
    if (!place.name) errors.places = 'Every place needs a name.';
    else if (place.name.length > PLACE_NAME_MAX_LENGTH || place.address.length > PLACE_ADDRESS_MAX_LENGTH || place.note.length > PLACE_NOTE_MAX_LENGTH || place.mapsUrl.length > URL_MAX_LENGTH) {
      errors.places = 'One of the place fields is too long.';
    } else if (place.mapsUrl && !isWebUrl(place.mapsUrl)) errors.places = 'The map link must start with http:// or https://.';
  }
  if (places.length > MAX_PLACE_OPTIONS) errors.places = `Suggest at most ${MAX_PLACE_OPTIONS} places.`;

  // Voting deadline (F4.4): in the future and before the first time option.
  const deadlineText = text(body.votingDeadline);
  const [deadlineDay, deadlineTime] = deadlineText.split('T');
  const deadline = zonedTimeToUtc(deadlineDay ?? '', deadlineTime ?? '');
  const firstStart = timeData.length > 0 ? new Date(Math.min(...timeData.map((t) => t.startsAt))) : null;
  if (!deadline) errors.votingDeadline = 'Pick when voting closes.';
  else if (deadline <= now) errors.votingDeadline = 'The deadline must be in the future.';
  else if (firstStart && deadline >= firstStart) errors.votingDeadline = 'Voting must close before the first time option.';

  return {
    values: { title, description, category, times, places, votingDeadline: deadlineText },
    errors,
    data: {
      title,
      description: description || null,
      category,
      deadline,
      times: timeData,
      places: places.map((place) => ({
        ...place,
        address: place.address || null,
        mapsUrl: place.mapsUrl || null,
        note: place.note || null,
      })),
    },
  };
}

async function renderHangoutForm(res, { group, isEdit = false, hangout = null, values, errors = {}, status = 200 }) {
  const members = await listMembers(group.id);
  res.status(status).render('pages/hangouts/form', {
    title: isEdit ? 'Edit hangout' : 'New hangout',
    isEdit,
    action: isEdit ? `${hangoutUrl(hangout.id)}/edit` : `/groups/${group.id}/hangouts/new`,
    backLink: isEdit
      ? { href: hangoutUrl(hangout.id), label: hangout.title }
      : { href: `/groups/${group.id}`, label: group.name },
    values,
    errors,
    categories: Object.entries(CATEGORIES).map(([key, category]) => ({ key, ...category })),
    minTimes: MIN_TIME_OPTIONS,
    lengthChoices: LENGTH_CHOICES,
    rows: {
      maxTimes: MAX_TIME_OPTIONS,
      visibleTimes: Math.max(values.times.length, MIN_TIME_OPTIONS),
      maxPlaces: MAX_PLACE_OPTIONS,
      visiblePlaces: Math.max(values.places.length, 1),
    },
    group,
    memberCount: members.length,
  });
}

// ---------- New hangout (F4) ----------

// A hangout belongs to a group, so the user picks one first.
router.get('/hangouts/new', async (req, res) => {
  res.render('pages/hangouts/pick-group', { title: 'New hangout', groups: await listUserGroups(req.user.id) });
});

const EMPTY_FORM = { title: '', description: '', category: 'coffee', times: [], places: [], votingDeadline: '' };

router.get('/groups/:groupId/hangouts/new', requireGroupMember, (req, res) =>
  renderHangoutForm(res, { group: req.group, values: EMPTY_FORM }),
);

router.post('/groups/:groupId/hangouts/new', requireGroupMember, async (req, res) => {
  const { values, errors, data } = readHangoutForm(req.body);
  if (Object.keys(errors).length > 0) {
    return renderHangoutForm(res, { group: req.group, values, errors, status: 422 });
  }

  // The hangout, its times and its places are saved together, or not at all.
  const hangoutId = await transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO hangouts (group_id, organizer_id, title, description, category, voting_deadline)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [req.group.id, req.user.id, data.title, data.description, data.category, data.deadline],
    );
    const id = rows[0].id;
    for (const time of data.times) {
      await client.query('INSERT INTO time_options (hangout_id, starts_at, duration_minutes) VALUES ($1, $2, $3)', [id, time.startsAt, time.durationMinutes]);
    }
    for (const place of data.places) {
      await client.query('INSERT INTO place_options (hangout_id, name, address, maps_url, note) VALUES ($1, $2, $3, $4, $5)', [id, place.name, place.address, place.mapsUrl, place.note]);
    }
    return id;
  });

  req.flash('success', 'Hangout published. Your group can vote now.');
  res.redirect(hangoutUrl(hangoutId));
});

// ---------- Loading one hangout ----------

/** Time options, places, answers and votes of a hangout, plus the group's members. */
async function loadHangoutDetails(hangout) {
  const [times, places, responses, votes, members] = await Promise.all([
    query(
      `SELECT id, starts_at AS "startsAt", duration_minutes AS "durationMinutes"
       FROM time_options WHERE hangout_id = $1 ORDER BY starts_at`,
      [hangout.id],
    ),
    query(
      `SELECT id, name, address, maps_url AS "mapsUrl", note
       FROM place_options WHERE hangout_id = $1 ORDER BY id`,
      [hangout.id],
    ),
    query(
      `SELECT r.time_option_id AS "timeOptionId", r.user_id AS "userId", r.answer
       FROM time_responses r JOIN time_options t ON t.id = r.time_option_id
       WHERE t.hangout_id = $1`,
      [hangout.id],
    ),
    query(
      `SELECT v.place_option_id AS "placeOptionId", v.user_id AS "userId"
       FROM place_votes v JOIN place_options p ON p.id = v.place_option_id
       WHERE p.hangout_id = $1`,
      [hangout.id],
    ),
    listMembers(hangout.groupId),
  ]);
  return { times, places, responses, votes, members };
}

const percentOf = (count, total) => (total === 0 ? 0 : Math.round((count / total) * 100));
const endOf = (time) => (time.durationMinutes ? getEndTime(time) : null);
const shortLabel = (time) => `${formatDate(time.startsAt)}, ${formatTimeRange(time.startsAt)}`;

/**
 * Everything the voting part of the hangout page shows (F5–F7): each time option with its
 * counts and my answer, the table of answers, places with votes, the best time and who
 * has not answered yet.
 */
function buildVotingView(hangout, { times, places, responses, votes, members }, userId) {
  const memberIds = members.map((member) => member.userId);
  const usersById = new Map(members.map((member) => [member.userId, member.user]));
  const memberCount = memberIds.length;

  const summaries = summarizeTimes(times, responses, memberIds);
  const { best, runnersUp } = pickBestTimes(summaries);

  const timeViews = summaries.map((time) => ({
    id: time.id,
    fieldName: `${ANSWER_FIELD}${time.id}`,
    date: formatWeekdayDate(time.startsAt),
    shortDate: formatDate(time.startsAt),
    startTime: formatTimeRange(time.startsAt),
    time: formatTimeRange(time.startsAt, endOf(time)),
    isFinal: time.id === hangout.finalTimeId,
    isBest: time.id === best?.id,
    myAnswer: time.answers[userId] ?? null,
    counts: time.counts,
    noAnswer: time.noAnswer,
    score: time.score,
    bar: {
      yes: percentOf(time.counts.yes, memberCount),
      maybe: percentOf(time.counts.maybe, memberCount),
      no: percentOf(time.counts.no, memberCount),
    },
  }));

  // Place votes from current members only (F6.2).
  const placeSummaries = places.map((place) => {
    const voterIds = votes
      .filter((vote) => vote.placeOptionId === place.id && memberIds.includes(vote.userId))
      .map((vote) => vote.userId);
    return { ...place, voterIds, voteCount: voterIds.length };
  });
  const bestPlace = pickBestPlace(placeSummaries);
  const preselectedPlace = bestPlace ?? placeSummaries[0];

  const answeredIds = new Set(
    responses.filter((r) => memberIds.includes(r.userId)).map((r) => r.userId),
  );
  const finalTime = summaries.find((time) => time.id === hangout.finalTimeId);
  const attendees = finalTime
    ? memberIds
        .filter((id) => ['yes', 'maybe'].includes(finalTime.answers[id]))
        .map((id) => ({ user: usersById.get(id), answer: finalTime.answers[id] }))
    : [];

  // Confirm form (F8.1): best time first and preselected.
  const ranked = best ? rankTimes(summaries) : summaries;

  return {
    times: timeViews,
    table: members.map((member) => ({
      user: member.user,
      isMe: member.userId === userId,
      cells: summaries.map((time) => time.answers[member.userId] ?? null),
    })),
    places: placeSummaries.map((place) => ({
      ...place,
      checked: place.id === preselectedPlace?.id,
      voters: place.voterIds.map((id) => usersById.get(id)),
      isMine: place.voterIds.includes(userId),
      isBest: place.id === bestPlace?.id,
      isFinal: place.id === hangout.finalPlaceId,
      percent: percentOf(place.voteCount, memberCount),
    })),
    best: best && { label: shortLabel(best), counts: best.counts, score: best.score },
    runnersUp: runnersUp.map((time) => ({ label: shortLabel(time), score: time.score })),
    bestPlaceName: bestPlace?.name ?? null,
    confirmTimes: ranked.map((time, i) => ({
      id: time.id,
      label: `${formatWeekdayDate(time.startsAt)} at ${formatTimeRange(time.startsAt)}`,
      counts: time.counts,
      isBest: time.id === best?.id,
      checked: i === 0,
    })),
    attendees,
    notAnswered: members.filter((m) => !answeredIds.has(m.userId)).map((m) => m.user),
    answeredCount: answeredIds.size,
    memberCount,
  };
}

// ---------- Hangout page ----------

router.get('/hangouts/:hangoutId', requireHangoutMember, async (req, res) => {
  const { hangout } = req;
  const details = await loadHangoutDetails(hangout);
  const isOrganizer = hangout.organizerId === req.user.id;
  const organizer = details.members.find((m) => m.userId === hangout.organizerId)?.user ??
    (hangout.organizerId ? await queryOne('SELECT name FROM users WHERE id = $1', [hangout.organizerId]) : null);

  const finalTime = details.times.find((time) => time.id === hangout.finalTimeId);
  const finalPlace = details.places.find((place) => place.id === hangout.finalPlaceId) ?? null;

  res.render('pages/hangouts/show', {
    title: hangout.title,
    hangout,
    group: req.group,
    organizerName: organizer?.name ?? 'someone who left',
    chip: STATUS_CHIPS[hangout.status],
    icon: CATEGORIES[hangout.category].icon,
    categoryLabel: CATEGORIES[hangout.category].label,
    voting: buildVotingView(hangout, details, req.user.id),
    final: finalTime && {
      day: formatDayParts(finalTime.startsAt),
      time: formatTimeRange(finalTime.startsAt, endOf(finalTime)),
      place: finalPlace,
    },
    calendarLink: finalTime && buildCalendarLink({ hangout, time: finalTime, place: finalPlace, appUrl: process.env.APP_URL }),
    votingOpen: hangout.status === 'voting' && hangout.votingDeadline > new Date(),
    deadline: formatDateTime(hangout.votingDeadline),
    cancelledOn: formatWeekdayDate(hangout.updatedAt),
    isOrganizer,
    canConfirm: isOrganizer && hangout.status === 'voting',
    canEdit: isOrganizer && hangout.status === 'voting',
    canCancel: isOrganizer && ['voting', 'confirmed'].includes(hangout.status),
    cancelReasonMax: CANCEL_REASON_MAX_LENGTH,
  });
});

// ---------- Answers and place votes (F5.1, F6.1) ----------

router.post('/hangouts/:hangoutId/respond', requireHangoutMember, requireOpenVoting, async (req, res) => {
  const { hangout } = req;
  const { times, places } = await loadHangoutDetails(hangout);
  const timeIds = times.map((time) => time.id);
  const placeIds = places.map((place) => place.id);

  // answer-12=yes → { timeOptionId: 12, answer: 'yes' }
  const answers = Object.entries(req.body)
    .filter(([name]) => name.startsWith(ANSWER_FIELD))
    .map(([name, answer]) => ({ timeOptionId: Number(name.slice(ANSWER_FIELD.length)), answer }));
  const chosenPlaces = list(req.body.placeVote).map(Number);

  // Only ids of this hangout and known answers; anything else means a changed form.
  const valid =
    answers.every((a) => timeIds.includes(a.timeOptionId) && ANSWERS.includes(a.answer)) &&
    chosenPlaces.every((id) => placeIds.includes(id));
  if (!valid) throw new HttpError(400, 'Your answers could not be saved. Refresh the page and try again.');

  await transaction(async (client) => {
    for (const { timeOptionId, answer } of answers) {
      // Insert, or change the answer if this member already answered.
      await client.query(
        `INSERT INTO time_responses (time_option_id, user_id, answer) VALUES ($1, $2, $3)
         ON CONFLICT (time_option_id, user_id) DO UPDATE SET answer = EXCLUDED.answer`,
        [timeOptionId, req.user.id, answer],
      );
    }
    // Place votes become exactly the ticked boxes.
    await client.query('DELETE FROM place_votes WHERE user_id = $1 AND place_option_id = ANY($2)', [req.user.id, placeIds]);
    for (const placeId of chosenPlaces) {
      await client.query('INSERT INTO place_votes (place_option_id, user_id) VALUES ($1, $2)', [placeId, req.user.id]);
    }
  });

  req.flash('success', 'Your answers are saved. You can change them until voting closes.');
  res.redirect(hangoutUrl(hangout.id));
});

// ---------- Edit (F4.6) ----------

const organizerWhileVoting = [requireHangoutMember, requireOrganizer, requireStatus('voting')];

router.get('/hangouts/:hangoutId/edit', organizerWhileVoting, async (req, res) => {
  const { hangout } = req;
  const { times, places } = await loadHangoutDetails(hangout);
  const values = {
    title: hangout.title,
    description: hangout.description ?? '',
    category: hangout.category,
    votingDeadline: toDateTimeLocal(hangout.votingDeadline),
    times: times.map((time) => {
      const { date, time: start } = toZonedParts(time.startsAt);
      return { date, start, length: time.durationMinutes ?? '' };
    }),
    places: places.map((place) => ({
      id: place.id,
      name: place.name,
      address: place.address ?? '',
      mapsUrl: place.mapsUrl ?? '',
      note: place.note ?? '',
    })),
  };
  await renderHangoutForm(res, { group: req.group, isEdit: true, hangout, values });
});

router.post('/hangouts/:hangoutId/edit', organizerWhileVoting, async (req, res) => {
  const { hangout } = req;
  const { values, errors, data } = readHangoutForm(req.body);
  if (Object.keys(errors).length > 0) {
    return renderHangoutForm(res, { group: req.group, isEdit: true, hangout, values, errors, status: 422 });
  }

  const { times: oldTimes, places: oldPlaces } = await loadHangoutDetails(hangout);

  await transaction(async (client) => {
    await client.query(
      `UPDATE hangouts SET title = $1, description = $2, category = $3, voting_deadline = $4,
         updated_at = now() WHERE id = $5`,
      [data.title, data.description, data.category, data.deadline, hangout.id],
    );

    // A time with the same start is kept (with its answers); removed ones are deleted,
    // and ON DELETE CASCADE removes their answers too.
    const keptTimeIds = [];
    for (const time of data.times) {
      const same = oldTimes.find((old) => old.startsAt.getTime() === time.startsAt.getTime());
      if (same) {
        keptTimeIds.push(same.id);
        await client.query('UPDATE time_options SET duration_minutes = $1 WHERE id = $2', [time.durationMinutes, same.id]);
      } else {
        const { rows } = await client.query('INSERT INTO time_options (hangout_id, starts_at, duration_minutes) VALUES ($1, $2, $3) RETURNING id', [hangout.id, time.startsAt, time.durationMinutes]);
        keptTimeIds.push(rows[0].id);
      }
    }
    await client.query('DELETE FROM time_options WHERE hangout_id = $1 AND NOT (id = ANY($2))', [hangout.id, keptTimeIds]);

    // Places are matched by their hidden id field; rows without one are new.
    const keptPlaceIds = [];
    for (const place of data.places) {
      const existing = oldPlaces.find((old) => String(old.id) === place.id);
      if (existing) {
        keptPlaceIds.push(existing.id);
        await client.query('UPDATE place_options SET name = $1, address = $2, maps_url = $3, note = $4 WHERE id = $5', [place.name, place.address, place.mapsUrl, place.note, existing.id]);
      } else {
        const { rows } = await client.query('INSERT INTO place_options (hangout_id, name, address, maps_url, note) VALUES ($1, $2, $3, $4, $5) RETURNING id', [hangout.id, place.name, place.address, place.mapsUrl, place.note]);
        keptPlaceIds.push(rows[0].id);
      }
    }
    await client.query('DELETE FROM place_options WHERE hangout_id = $1 AND NOT (id = ANY($2))', [hangout.id, keptPlaceIds]);
  });

  req.flash('success', 'Hangout saved.');
  res.redirect(hangoutUrl(hangout.id));
});

// ---------- Close voting, confirm, cancel (F8.1, F4.6) ----------

// The organiser can close voting before the deadline: the deadline simply becomes "now".
router.post('/hangouts/:hangoutId/close', organizerWhileVoting, requireOpenVoting, async (req, res) => {
  await query('UPDATE hangouts SET voting_deadline = now(), updated_at = now() WHERE id = $1', [req.hangout.id]);
  req.flash('success', 'Voting is closed. Pick the final time and place.');
  res.redirect(hangoutUrl(req.hangout.id));
});

router.post('/hangouts/:hangoutId/confirm', organizerWhileVoting, async (req, res) => {
  const { hangout } = req;
  const { times, places } = await loadHangoutDetails(hangout);
  const timeId = Number(req.body.timeOptionId);
  const placeId = req.body.placeOptionId ? Number(req.body.placeOptionId) : null;

  // The time must be one of this hangout's; a place is needed only if there are places.
  const timeOk = times.some((time) => time.id === timeId);
  const placeOk = places.length === 0 ? placeId === null : places.some((place) => place.id === placeId);
  if (!timeOk || !placeOk) {
    req.flash('error', places.length > 0 ? 'Pick a time and a place.' : 'Pick a time.');
    return res.redirect(hangoutUrl(hangout.id));
  }

  await query(
    `UPDATE hangouts SET status = 'confirmed', final_time_id = $1, final_place_id = $2,
       updated_at = now() WHERE id = $3`,
    [timeId, placeId, hangout.id],
  );
  req.flash('success', 'Hangout confirmed. Add it to your calendar!');
  res.redirect(hangoutUrl(hangout.id));
});

router.post(
  '/hangouts/:hangoutId/cancel',
  requireHangoutMember,
  requireOrganizer,
  requireStatus('voting', 'confirmed'),
  async (req, res) => {
    const reason = text(req.body.reason).slice(0, CANCEL_REASON_MAX_LENGTH);
    await query(
      "UPDATE hangouts SET status = 'cancelled', cancel_reason = $1, updated_at = now() WHERE id = $2",
      [reason || null, req.hangout.id],
    );
    req.flash('success', 'Hangout cancelled.');
    res.redirect(hangoutUrl(req.hangout.id));
  },
);

export default router;

// Pure functions for voting, ranking and stats: they get plain data and return results,
// without touching the database, so they are easy to read and to check by hand.
import { RUNNER_UP_COUNT, SCORE } from './constants.js';
import { getEndTime } from './dates.js';

/** Points for one time option (F7.1): 2 × yes + 1 × maybe + 0 × no. */
export function scoreTime(counts) {
  return counts.yes * SCORE.yes + counts.maybe * SCORE.maybe + counts.no * SCORE.no;
}

/**
 * Best time first (F7.1): more points, then more "yes", then the earlier start.
 * Returns a sorted copy; the original order stays as it was.
 */
export function rankTimes(times) {
  return [...times].sort(
    (a, b) => b.score - a.score || b.counts.yes - a.counts.yes || a.startsAt - b.startsAt,
  );
}

/**
 * Counts the answers for each time option. Only current members count, so someone who
 * left the group no longer changes the result.
 * @param {object[]} times time options { id, startsAt, durationMinutes }
 * @param {object[]} responses rows { timeOptionId, userId, answer }
 * @param {number[]} memberIds
 * @returns {object[]} each time with answers (userId → answer), counts, noAnswer, score
 */
export function summarizeTimes(times, responses, memberIds) {
  return times.map((time) => {
    const answers = {};
    for (const response of responses) {
      if (response.timeOptionId === time.id && memberIds.includes(response.userId)) {
        answers[response.userId] = response.answer;
      }
    }
    const counts = { yes: 0, maybe: 0, no: 0 };
    for (const answer of Object.values(answers)) counts[answer] += 1;
    const answered = counts.yes + counts.maybe + counts.no;

    return {
      ...time,
      answers,
      counts,
      noAnswer: memberIds.length - answered,
      score: scoreTime(counts),
    };
  });
}

/**
 * The best time and the next ones (F7.2). Nothing is "best" before anyone has answered.
 * @returns {{ best: object | null, runnersUp: object[] }}
 */
export function pickBestTimes(summaries) {
  const anyAnswer = summaries.some((time) => Object.keys(time.answers).length > 0);
  if (!anyAnswer) return { best: null, runnersUp: [] };
  const [best, ...rest] = rankTimes(summaries);
  return { best, runnersUp: rest.slice(0, RUNNER_UP_COUNT) };
}

/**
 * The place with the most votes; on a tie the one added first (F6.2).
 * @param {object[]} places each with voteCount and id (ids grow, so a smaller id is older)
 * @returns {object | null} null when nobody has voted
 */
export function pickBestPlace(places) {
  const voted = places.filter((place) => place.voteCount > 0);
  if (voted.length === 0) return null;
  return voted.reduce((best, place) =>
    place.voteCount > best.voteCount || (place.voteCount === best.voteCount && place.id < best.id)
      ? place
      : best,
  );
}

/** 2026-12-18T18:00:00.000Z → 20261218T180000Z, the format Google Calendar links use. */
function toCalendarUtc(date) {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/**
 * "Add to Google Calendar" (F4.7): a link that opens Google Calendar with the event filled
 * in. The user only clicks Save there, so no Google account setup is needed in the app.
 */
export function buildCalendarLink({ hangout, time, place, appUrl }) {
  const details = [hangout.description, `Planned with Meetly: ${appUrl}/hangouts/${hangout.id}`]
    .filter(Boolean)
    .join('\n\n');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: hangout.title,
    dates: `${toCalendarUtc(time.startsAt)}/${toCalendarUtc(getEndTime(time))}`,
    details,
    location: place ? [place.name, place.address].filter(Boolean).join(', ') : '',
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

// ---------- Crew stats (F10.1) ----------

/** Who has the highest count. Everyone tied shares the title; a count of 0 leads nobody. */
function findLeaders(counts) {
  const max = Math.max(0, ...counts.values());
  if (max === 0) return null;
  const userIds = [...counts].filter(([, count]) => count === max).map(([id]) => id);
  return { userIds, count: max };
}

function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Crew stats from a group's done hangouts.
 * @param {object[]} hangouts done hangouts: { organizerId, placeName, startsAt, durationMinutes, yesUserIds }
 * @param {number[]} memberIds current members (people who left are not shown)
 * @returns {object | null} null when there is no done hangout yet (empty state)
 */
export function computeCrewStats(hangouts, memberIds) {
  if (hangouts.length === 0) return null;
  const isMember = (id) => memberIds.includes(id);

  const yesVotes = hangouts.flatMap((hangout) => hangout.yesUserIds);
  // Newest first, so a tie between places goes to the one visited last.
  const newestFirst = [...hangouts].sort((a, b) => getEndTime(b) - getEndTime(a));
  // Each hangout has its own place rows, so the same place is matched by name.
  const placeKey = (hangout) => hangout.placeName?.trim().toLowerCase();
  const placeCounts = countBy(newestFirst, placeKey);
  const topVisits = Math.max(0, ...placeCounts.values());
  const favourite = newestFirst.find((hangout) => placeKey(hangout) && placeCounts.get(placeKey(hangout)) === topVisits);

  return {
    hangoutCount: hangouts.length,
    mostReliable: findLeaders(countBy(yesVotes, (id) => isMember(id) && id)),
    topOrganiser: findLeaders(countBy(hangouts, (hangout) => isMember(hangout.organizerId) && hangout.organizerId)),
    favouritePlace: favourite ? { name: favourite.placeName.trim(), count: topVisits } : null,
    lastHangoutEnd: getEndTime(newestFirst[0]),
  };
}

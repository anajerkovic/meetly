// `npm run db:setup`: creates the tables (db/schema.sql) and fills them with example data,
// so the app has something to show right away. WARNING: it deletes the existing data.
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcrypt';
import { pool, transaction } from '../db.js';
import { BCRYPT_COST } from '../lib/constants.js';

// Every example user has this password (log in as ana@example.com, for instance).
const SEED_PASSWORD = 'meetly-dev-123';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** A moment `days` from now at a full hour in Zagreb-ish evening time (UTC). */
function daysFromNow(days, hourUtc = 17) {
  const date = new Date(Date.now() + days * DAY);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date;
}

const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
await pool.query(schema);
console.log('Tables created.');

const hash = await bcrypt.hash(SEED_PASSWORD, BCRYPT_COST);

await transaction(async (db) => {
  const insert = async (sql, params) => (await db.query(sql, params)).rows[0];

  // ---------- Users ----------
  const users = {};
  const people = [
    ['ana', 'Ana Horvat', 'Ana', 'yellow'],
    ['marko', 'Marko Kovač', null, 'mint'],
    ['iva', 'Iva Babić', null, 'pink'],
    ['luka', 'Luka Marić', null, 'blue'],
    ['petra', 'Petra Novak', null, 'peach'],
  ];
  for (const [key, name, nickname, color] of people) {
    users[key] = await insert(
      `INSERT INTO users (name, nickname, email, password_hash, avatar_color)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [name, nickname, `${key}@example.com`, hash, color],
    );
  }

  // ---------- Groups ----------
  const addGroup = async (name, icon, color, description, adminKey, memberKeys, code) => {
    const group = await insert(
      `INSERT INTO groups (name, icon, color, description, invite_code, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [name, icon, color, description, code, users[adminKey].id],
    );
    await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'admin')", [group.id, users[adminKey].id]);
    for (const key of memberKeys) {
      await db.query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [group.id, users[key].id]);
    }
    return group;
  };
  const uni = await addGroup('Uni crew', 'cap', 'mint', 'Friends from FERIT.', 'ana', ['iva', 'luka', 'petra', 'marko'], 'uni-crew-invite-code');
  const flat = await addGroup('Roommates', 'house', 'yellow', 'Flat 4B.', 'marko', ['ana', 'iva'], 'roommates-invite-code');

  // ---------- Hangouts ----------
  /** Creates a hangout with its times and places; returns their ids. */
  const addHangout = async ({ group, organizer, title, category, description = null, deadline, status = 'voting', cancelReason = null, times, places = [] }) => {
    const hangout = await insert(
      `INSERT INTO hangouts (group_id, organizer_id, title, description, category, voting_deadline, status, cancel_reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [group.id, users[organizer].id, title, description, category, deadline, status, cancelReason],
    );
    const timeIds = [];
    for (const [startsAt, minutes] of times) {
      timeIds.push((await insert('INSERT INTO time_options (hangout_id, starts_at, duration_minutes) VALUES ($1, $2, $3) RETURNING id', [hangout.id, startsAt, minutes])).id);
    }
    const placeIds = [];
    for (const [name, address, note] of places) {
      placeIds.push((await insert('INSERT INTO place_options (hangout_id, name, address, note) VALUES ($1, $2, $3, $4) RETURNING id', [hangout.id, name, address, note])).id);
    }
    return { id: hangout.id, timeIds, placeIds };
  };
  const answer = (timeId, key, value) =>
    db.query('INSERT INTO time_responses (time_option_id, user_id, answer) VALUES ($1, $2, $3)', [timeId, users[key].id, value]);
  const vote = (placeId, key) =>
    db.query('INSERT INTO place_votes (place_option_id, user_id) VALUES ($1, $2)', [placeId, users[key].id]);
  const finalise = (hangout, timeIndex, placeIndex) =>
    db.query('UPDATE hangouts SET final_time_id = $1, final_place_id = $2 WHERE id = $3', [hangout.timeIds[timeIndex], hangout.placeIds[placeIndex] ?? null, hangout.id]);

  // Voting is open; Petra has not answered yet.
  const coffee = await addHangout({
    group: uni, organizer: 'ana', title: 'Coffee after exams', category: 'coffee',
    description: 'Celebrating the end of the exam period.',
    deadline: daysFromNow(2), times: [[daysFromNow(4), 90], [daysFromNow(5), 90], [daysFromNow(6, 9), null]],
    places: [['Kava Tava', 'Ul. Hrvatske Republike 5, Osijek', 'has a terrace'], ['Bistro Lipa', 'Kapucinska 20, Osijek', null]],
  });
  for (const [key, answers] of Object.entries({ ana: ['yes', 'maybe', 'no'], iva: ['yes', 'yes', 'maybe'], luka: ['maybe', 'yes', 'no'], marko: ['no', 'yes', 'yes'] })) {
    for (const [i, value] of answers.entries()) await answer(coffee.timeIds[i], key, value);
  }
  await vote(coffee.placeIds[0], 'ana');
  await vote(coffee.placeIds[0], 'iva');
  await vote(coffee.placeIds[1], 'luka');

  // Voting is open in the other group; nobody has answered yet.
  await addHangout({
    group: flat, organizer: 'marko', title: 'Movie night', category: 'movie',
    deadline: daysFromNow(3), times: [[daysFromNow(5, 19), 180], [daysFromNow(7, 19), 180]],
  });

  // Confirmed and coming up.
  const pizza = await addHangout({
    group: uni, organizer: 'iva', title: 'Pizza & board games', category: 'food', status: 'confirmed',
    deadline: daysFromNow(-1), times: [[daysFromNow(3, 18), 240], [daysFromNow(4, 18), 240]],
    places: [['Pizzeria Kutak', 'Kapucinska 12, Osijek', null]],
  });
  for (const key of ['ana', 'iva', 'luka', 'petra']) await answer(pizza.timeIds[0], key, 'yes');
  await answer(pizza.timeIds[0], 'marko', 'maybe');
  await vote(pizza.placeIds[0], 'iva');
  await finalise(pizza, 0, 0);

  // Done: in the archive and in the crew stats.
  const skating = await addHangout({
    group: uni, organizer: 'ana', title: 'Ice skating', category: 'sport', status: 'done',
    deadline: daysFromNow(-12), times: [[daysFromNow(-10, 16), 120], [daysFromNow(-9, 16), 120]],
    places: [['City ice rink', 'Trg Ante Starčevića, Osijek', null]],
  });
  for (const key of ['ana', 'iva', 'luka']) await answer(skating.timeIds[0], key, 'yes');
  await answer(skating.timeIds[0], 'petra', 'no');
  await finalise(skating, 0, 0);

  // Cancelled.
  await addHangout({
    group: uni, organizer: 'luka', title: 'Hiking trip', category: 'trip', status: 'cancelled',
    cancelReason: 'Rain all weekend', deadline: daysFromNow(-6), times: [[daysFromNow(-4, 8), 480], [daysFromNow(-3, 8), 480]],
  });
});

console.log('Example data added: 5 users, 2 groups, 5 hangouts.');
await pool.end();

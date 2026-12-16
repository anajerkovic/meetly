import path from 'node:path';
import express from 'express';
import expressLayouts from 'express-ejs-layouts';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { pool, query } from './db.js';
import {
  DEFAULT_LENGTH_MINUTES,
  FINISHED_CHECK_INTERVAL_MS,
  SESSION_MAX_AGE_MS,
} from './lib/constants.js';
import { errorHandler, flash, loadUser, notFound } from './middleware.js';
import { UPLOAD_DIR } from './routes/profile.js';
import authRoutes from './routes/auth.js';
import groupRoutes from './routes/groups.js';
import hangoutRoutes from './routes/hangouts.js';
import pageRoutes from './routes/pages.js';
import profileRoutes from './routes/profile.js';

// Paths are taken from this file's folder, so the app works from any working directory.
const ROOT = import.meta.dirname;

const app = express();
const port = process.env.PORT ?? 3000;

if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET is missing. Copy .env.example to .env and fill it in.');
}

// Views: EJS pages inside a layout (views/layouts/app.ejs unless a page asks for another).
app.set('view engine', 'ejs');
app.set('views', path.join(ROOT, 'views'));
app.use(expressLayouts);
app.set('layout', 'layouts/app');

// CSS, images and browser JavaScript; uploaded avatars under /uploads.
app.use(express.static(path.join(ROOT, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

// Form fields arrive in req.body. A field sent several times (timeDate, timeDate...) becomes an array.
app.use(express.urlencoded({ extended: false }));

// Login sessions are stored in the "session" table, so a server restart keeps people signed in.
// The cookie only holds a signed session id; httpOnly keeps JavaScript away from it, and
// sameSite 'lax' stops other sites from sending it with their form posts.
const PgStore = connectPgSimple(session);
app.use(
  session({
    store: new PgStore({ pool, tableName: 'session' }),
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: SESSION_MAX_AGE_MS },
  }),
);

app.use(flash);
app.use(loadUser);

app.use(pageRoutes);
app.use(authRoutes);
app.use(profileRoutes);
app.use(groupRoutes);
app.use(hangoutRoutes);

app.use(notFound);
app.use(errorHandler);

/**
 * F8.4: confirmed hangouts whose time is over become "done" and move to the archive.
 */
async function markFinishedHangouts() {
  try {
    await query(
      `UPDATE hangouts h SET status = 'done', updated_at = now()
       FROM time_options t
       WHERE h.final_time_id = t.id AND h.status = 'confirmed'
         AND t.starts_at + make_interval(mins => COALESCE(t.duration_minutes, $1)) < now()`,
      [DEFAULT_LENGTH_MINUTES],
    );
  } catch (error) {
    console.error('Could not mark finished hangouts:', error.message);
  }
}

app.listen(port, () => {
  console.log(`Meetly is running on http://localhost:${port}`);
  markFinishedHangouts();
  setInterval(markFinishedHangouts, FINISHED_CHECK_INTERVAL_MS);
});

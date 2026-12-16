import { query, queryOne } from './db.js';

// The user fields views may see. password_hash is never selected for them.
export const USER_FIELDS = `
  u.id, u.name, u.nickname, u.email,
  u.avatar_url AS "avatarUrl", u.avatar_color AS "avatarColor"`;

/** An expected error with an HTTP status, e.g. new HttpError(404, 'Hangout not found'). */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- On every request ----------

/**
 * Loads the signed-in user (the session only stores their id) and gives views
 * currentUser, currentPath and the flash message.
 */
export async function loadUser(req, res, next) {
  req.user = null;
  if (req.session.userId) {
    req.user = await queryOne(`SELECT ${USER_FIELDS} FROM users u WHERE u.id = $1`, [
      req.session.userId,
    ]);
  }
  res.locals.currentUser = req.user;
  res.locals.currentPath = req.path;
  next();
}

/**
 * A one-time message for the next page (after a redirect): req.flash('success', 'Saved.').
 * It is kept in the session and removed as soon as a page shows it.
 */
export function flash(req, res, next) {
  req.flash = (type, message) => {
    req.session.flash = { type, message };
  };
  res.locals.flash = req.session.flash ?? null;
  delete req.session.flash;
  next();
}

// ---------- Who may see what ----------

/** Signed-in users only. Guests go to /login and come back here afterwards (F1.3). */
export function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET') req.session.returnTo = req.originalUrl;
  res.redirect('/login');
}

/** /login and /register are for guests; signed-in users go to the dashboard. */
export function requireGuest(req, res, next) {
  if (req.user) return res.redirect('/dashboard');
  next();
}

/** Turns "12" from the URL into 12, or answers 404 for anything that is not an id. */
function idFromUrl(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Page not found');
  return id;
}

/**
 * Members of the group in the URL (:groupId) only. Puts req.group and req.membership
 * on the request. A non-member gets 403, so they never see someone else's group.
 */
export async function requireGroupMember(req, res, next) {
  const groupId = idFromUrl(req.params.groupId);
  const group = await queryOne('SELECT * FROM groups WHERE id = $1', [groupId]);
  if (!group) throw new HttpError(404, 'Group not found');

  const membership = await queryOne(
    'SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2',
    [groupId, req.user.id],
  );
  if (!membership) throw new HttpError(403, 'No access');

  req.group = group;
  req.membership = membership;
  next();
}

/** Admins of the group only (run after requireGroupMember). */
export function requireGroupAdmin(req, res, next) {
  if (req.membership.role !== 'admin') throw new HttpError(403, 'No access');
  next();
}

/**
 * Members of the hangout's group only. Puts req.hangout, req.group and req.membership
 * on the request.
 */
export async function requireHangoutMember(req, res, next) {
  const hangoutId = idFromUrl(req.params.hangoutId);
  const hangout = await queryOne(
    `SELECT id, group_id AS "groupId", organizer_id AS "organizerId", title, description,
       category, voting_deadline AS "votingDeadline", status, cancel_reason AS "cancelReason",
       final_time_id AS "finalTimeId", final_place_id AS "finalPlaceId", updated_at AS "updatedAt"
     FROM hangouts WHERE id = $1`,
    [hangoutId],
  );
  if (!hangout) throw new HttpError(404, 'Hangout not found');

  const rows = await query(
    `SELECT g.*, m.role FROM groups g
     JOIN group_members m ON m.group_id = g.id AND m.user_id = $2
     WHERE g.id = $1`,
    [hangout.groupId, req.user.id],
  );
  if (rows.length === 0) throw new HttpError(403, 'No access');

  req.hangout = hangout;
  req.group = rows[0];
  req.membership = { role: rows[0].role };
  next();
}

/** The hangout's organiser only (run after requireHangoutMember). */
export function requireOrganizer(req, res, next) {
  if (req.hangout.organizerId !== req.user.id) throw new HttpError(403, 'No access');
  next();
}

/** Only while voting is open: status "voting" and the deadline not passed yet. */
export function requireOpenVoting(req, res, next) {
  const open = req.hangout.status === 'voting' && req.hangout.votingDeadline > new Date();
  if (!open) throw new HttpError(409, 'Voting is closed for this hangout.');
  next();
}

/** Only in one of the given statuses, e.g. requireStatus('voting', 'confirmed'). */
export function requireStatus(...statuses) {
  return (req, res, next) => {
    if (!statuses.includes(req.hangout.status)) {
      throw new HttpError(409, 'This hangout can no longer be changed.');
    }
    next();
  };
}

// ---------- Errors ----------

const ERROR_PAGES = {
  403: {
    title: 'No access',
    message: 'This group or hangout is only visible to its members. Ask for an invite link.',
    action: { href: '/groups', label: 'My groups' },
  },
  404: {
    title: 'Page not found',
    message: 'The link may be wrong, or the hangout was deleted.',
    action: { href: '/dashboard', label: 'Go to dashboard' },
  },
  500: {
    title: 'Something broke',
    message: "It's on our side. Try again in a minute.",
    action: { href: '/dashboard', label: 'Try again' },
  },
};

export function notFound(req, res, next) {
  next(new HttpError(404, 'Page not found'));
}

/**
 * The one error handler. Express 5 sends errors from async routes here too.
 * Unexpected errors are logged and shown as a 500 page without any details.
 */
export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const status = error instanceof HttpError ? error.status : 500;
  if (status >= 500) console.error(error);

  const page = ERROR_PAGES[status] ?? {
    title: 'Something went wrong',
    message: error.message,
    action: { href: '/dashboard', label: 'Go to dashboard' },
  };
  res.status(status).render('pages/errors/error', {
    layout: 'layouts/auth',
    title: page.title,
    status,
    page,
  });
}

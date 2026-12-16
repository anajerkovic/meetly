import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import multer from 'multer';
import { query, queryOne, transaction } from '../db.js';
import {
  AVATAR_MAX_BYTES,
  AVATAR_TYPES,
  BCRYPT_COST,
  NAME_MAX_LENGTH,
  NICKNAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../lib/constants.js';
import { text } from '../lib/forms.js';
import { requireAuth } from '../middleware.js';
import { removeFromGroup } from '../queries.js';

// Uploaded avatars live in Meetly-web/uploads (not in Git), served at /uploads.
export const UPLOAD_DIR = path.join(import.meta.dirname, '..', 'uploads');

const router = Router();
router.use('/profile', requireAuth);

// Avatar upload (F2.1): jpeg, png or webp up to 2 MB, saved in uploads/ under a random
// name, so nothing from the original file name ends up on the server.
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, done) => done(null, `${randomUUID()}.${AVATAR_TYPES[file.mimetype]}`),
  }),
  limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
  fileFilter: (req, file, done) => done(null, Boolean(AVATAR_TYPES[file.mimetype])),
});

/** Deletes an uploaded avatar file; a file that is already gone is fine. */
async function removeAvatarFile(avatarUrl) {
  if (!avatarUrl?.startsWith('/uploads/')) return;
  // basename: only the file name is used, so a stored URL cannot point outside uploads/.
  await unlink(path.join(UPLOAD_DIR, path.basename(avatarUrl))).catch(() => {});
}

/** Checks a password against the signed-in user's stored hash. */
async function checkPassword(userId, password) {
  const row = await queryOne('SELECT password_hash FROM users WHERE id = $1', [userId]);
  return bcrypt.compare(password ?? '', row.password_hash);
}

/** Each form on the page has its own errors, so a mistake shows next to that form only. */
function renderProfile(req, res, { status = 200, profile = {}, password = {}, remove = {} } = {}) {
  res.status(status).render('pages/profile/index', {
    title: 'Profile',
    user: req.user,
    profile: { values: profile.values ?? req.user, errors: profile.errors ?? {} },
    password: { errors: password.errors ?? {} },
    remove: { errors: remove.errors ?? {} },
  });
}

router.get('/profile', (req, res) => renderProfile(req, res));

// ---------- Name and nickname (F2.1) ----------

router.post('/profile', async (req, res) => {
  const values = { name: text(req.body.name), nickname: text(req.body.nickname) };
  const errors = {};
  if (!values.name) errors.name = 'Enter your name.';
  else if (values.name.length > NAME_MAX_LENGTH) errors.name = `Use at most ${NAME_MAX_LENGTH} characters.`;
  if (values.nickname.length > NICKNAME_MAX_LENGTH) errors.nickname = `Use at most ${NICKNAME_MAX_LENGTH} characters.`;
  if (Object.keys(errors).length > 0) return renderProfile(req, res, { status: 422, profile: { values, errors } });

  await query('UPDATE users SET name = $1, nickname = $2 WHERE id = $3', [
    values.name,
    values.nickname || null,
    req.user.id,
  ]);
  req.flash('success', 'Profile saved.');
  res.redirect('/profile');
});

// ---------- Avatar (F2.1) ----------

router.post('/profile/avatar', (req, res, next) => {
  upload.single('avatar')(req, res, async (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') {
      req.flash('error', 'The photo can be at most 2 MB.');
      return res.redirect('/profile');
    }
    if (error) return next(error);
    if (!req.file) {
      req.flash('error', 'Choose a JPEG, PNG or WebP photo.');
      return res.redirect('/profile');
    }

    await query('UPDATE users SET avatar_url = $1 WHERE id = $2', [`/uploads/${req.file.filename}`, req.user.id]);
    await removeAvatarFile(req.user.avatarUrl);
    req.flash('success', 'Photo updated.');
    res.redirect('/profile');
  });
});

// ---------- Password (F2.2) ----------

router.post('/profile/password', async (req, res) => {
  const { currentPassword, newPassword = '', confirmNewPassword } = req.body;
  const errors = {};
  if (newPassword.length < PASSWORD_MIN_LENGTH) errors.newPassword = `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  else if (newPassword.length > PASSWORD_MAX_LENGTH) errors.newPassword = `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (newPassword !== confirmNewPassword) errors.confirmNewPassword = 'Passwords do not match.';
  if (!(await checkPassword(req.user.id, currentPassword))) errors.currentPassword = 'Your current password is wrong.';
  if (Object.keys(errors).length > 0) return renderProfile(req, res, { status: 422, password: { errors } });

  const hash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
  req.flash('success', 'Password changed.');
  res.redirect('/profile');
});

// ---------- Delete account (F2.4) ----------

router.post('/profile/delete', async (req, res) => {
  if (!(await checkPassword(req.user.id, req.body.confirmation))) {
    return renderProfile(req, res, { status: 422, remove: { errors: { confirmation: 'Wrong password.' } } });
  }

  const userId = req.user.id;
  await transaction(async (client) => {
    // Hangouts they organise that are still planned are cancelled, not left hanging.
    await client.query(
      `UPDATE hangouts SET status = 'cancelled', cancel_reason = 'Organiser deleted their account',
         updated_at = now() WHERE organizer_id = $1 AND status IN ('voting', 'confirmed')`,
      [userId],
    );
    // Leave every group with the usual rule (a new admin, or the empty group is deleted).
    const { rows } = await client.query('SELECT group_id FROM group_members WHERE user_id = $1', [userId]);
    for (const { group_id: groupId } of rows) await removeFromGroup(client, groupId, userId);
    // Deleting the user removes the rest of their answers and votes (ON DELETE CASCADE).
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
  });
  await removeAvatarFile(req.user.avatarUrl);

  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/');
  });
});

export default router;

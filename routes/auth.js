import { randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import { queryOne } from '../db.js';
import {
  BCRYPT_COST,
  COLORS,
  NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../lib/constants.js';
import { email, isEmail, safeReturnTo, text } from '../lib/forms.js';
import { requireAuth, requireGuest } from '../middleware.js';

const router = Router();

// Compared against when the email is unknown, so a wrong email takes as long as a wrong
// password and the response time does not reveal which emails have accounts.
const DUMMY_HASH = await bcrypt.hash('not-a-real-password', BCRYPT_COST);

/** "Register and join" links pass ?returnTo=/join/abc; remember it for after signing in. */
function rememberReturnTo(req) {
  if (req.query.returnTo) req.session.returnTo = safeReturnTo(req.query.returnTo);
}

/**
 * Signs the user in. The session gets a new id first, so an id someone planted before
 * login is useless afterwards (session fixation).
 */
function signIn(req, userId) {
  const returnTo = safeReturnTo(req.session.returnTo);
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = userId;
      resolve(returnTo);
    });
  });
}

// ---------- Register (F1.1) ----------

function renderRegister(res, { values = {}, errors = {}, status = 200 } = {}) {
  // Passwords are never sent back to the browser.
  res.status(status).render('pages/auth/register', {
    layout: 'layouts/auth',
    title: 'Register',
    values: { name: values.name, email: values.email },
    errors,
  });
}

router.get('/register', requireGuest, (req, res) => {
  rememberReturnTo(req);
  renderRegister(res);
});

router.post('/register', requireGuest, async (req, res) => {
  const values = { name: text(req.body.name), email: email(req.body.email) };
  const password = req.body.password ?? '';
  const errors = {};

  if (!values.name) errors.name = 'Enter your name.';
  else if (values.name.length > NAME_MAX_LENGTH) errors.name = `Use at most ${NAME_MAX_LENGTH} characters.`;
  if (!isEmail(values.email)) errors.email = 'Enter a valid email address.';
  if (password.length < PASSWORD_MIN_LENGTH) errors.password = `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  else if (password.length > PASSWORD_MAX_LENGTH) errors.password = `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (password !== req.body.confirmPassword) errors.confirmPassword = 'Passwords do not match.';

  if (!errors.email) {
    const taken = await queryOne('SELECT 1 FROM users WHERE email = $1', [values.email]);
    if (taken) errors.email = 'An account with this email already exists.';
  }
  if (Object.keys(errors).length > 0) return renderRegister(res, { values, errors, status: 422 });

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const user = await queryOne(
    `INSERT INTO users (name, email, password_hash, avatar_color)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [values.name, values.email, passwordHash, COLORS[randomInt(COLORS.length)]],
  );

  const destination = await signIn(req, user.id);
  req.flash('success', `Welcome to Meetly, ${values.name}!`);
  res.redirect(destination);
});

// ---------- Login and logout (F1.2) ----------

function renderLogin(res, { values = {}, formError = null, status = 200 } = {}) {
  res.status(status).render('pages/auth/login', {
    layout: 'layouts/auth',
    title: 'Login',
    values: { email: values.email },
    errors: {},
    formError,
  });
}

router.get('/login', requireGuest, (req, res) => {
  rememberReturnTo(req);
  renderLogin(res);
});

router.post('/login', requireGuest, async (req, res) => {
  const values = { email: email(req.body.email) };
  const user = await queryOne('SELECT id, password_hash FROM users WHERE email = $1', [values.email]);
  const matches = await bcrypt.compare(req.body.password ?? '', user?.password_hash ?? DUMMY_HASH);

  if (!user || !matches) {
    // One message for both cases, so the form does not reveal which emails exist.
    return renderLogin(res, { values, formError: 'Wrong email or password.', status: 401 });
  }

  const destination = await signIn(req, user.id);
  res.redirect(destination);
});

router.post('/logout', requireAuth, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('connect.sid');
    res.redirect('/');
  });
});

export default router;

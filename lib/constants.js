// Fixed values used by routes, views and the example data. No magic numbers elsewhere.

export const APP_TIME_ZONE = 'Europe/Zagreb';
export const BCRYPT_COST = 12;

// Accounts (F1, F2).
export const NAME_MAX_LENGTH = 60;
export const NICKNAME_MAX_LENGTH = 30;
export const PASSWORD_MIN_LENGTH = 8;
// bcrypt only looks at the first 72 bytes of a password.
export const PASSWORD_MAX_LENGTH = 72;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// Avatar and group colours: each has a .bg-<colour> class in meetly.css.
export const COLORS = ['yellow', 'mint', 'green', 'peach', 'pink', 'blue'];

// Groups (F3).
export const GROUP_ICONS = ['cap', 'house', 'ball', 'heart', 'cup', 'film', 'plane', 'star'];
export const GROUP_NAME_MAX_LENGTH = 50;
export const GROUP_DESCRIPTION_MAX_LENGTH = 200;
export const AVATAR_STACK_LIMIT = 5;

// Hangout categories (F4.1): key → icon and label, in the order of the picker.
export const CATEGORIES = {
  coffee: { icon: 'cup', label: 'Coffee' },
  night_out: { icon: 'glass', label: 'Night out' },
  movie: { icon: 'film', label: 'Movie' },
  sport: { icon: 'ball', label: 'Sport' },
  food: { icon: 'pizza', label: 'Food' },
  trip: { icon: 'plane', label: 'Trip' },
  other: { icon: 'star', label: 'Other' },
};

export const STATUS_CHIPS = {
  voting: { label: 'Voting', className: 'teal' },
  confirmed: { label: 'Confirmed', className: 'yes' },
  done: { label: 'Done', className: 'grey' },
  cancelled: { label: 'Cancelled', className: 'no' },
};

// Hangout fields (F4).
export const TITLE_MAX_LENGTH = 80;
export const DESCRIPTION_MAX_LENGTH = 500;
export const MIN_TIME_OPTIONS = 2;
export const MAX_TIME_OPTIONS = 10;
export const MAX_PLACE_OPTIONS = 10;
export const PLACE_NAME_MAX_LENGTH = 80;
export const PLACE_ADDRESS_MAX_LENGTH = 150;
export const PLACE_NOTE_MAX_LENGTH = 60;
export const URL_MAX_LENGTH = 500;
export const CANCEL_REASON_MAX_LENGTH = 200;
// "Length" choices on the form, in minutes.
export const LENGTH_CHOICES = [30, 60, 90, 120, 180, 240, 360, 480];
// A time option without a length counts as this long (for "done" and the calendar).
export const DEFAULT_LENGTH_MINUTES = 120;

// Voting (F5–F7).
export const ANSWERS = ['yes', 'maybe', 'no'];
export const SCORE = { yes: 2, maybe: 1, no: 0 };
export const RUNNER_UP_COUNT = 2;
// On the dashboard a deadline closer than this is shown in red.
export const URGENT_DEADLINE_MS = 2 * 24 * 60 * 60 * 1000;

// How often confirmed hangouts whose time has passed move to "done" (F8.4).
export const FINISHED_CHECK_INTERVAL_MS = 15 * 60 * 1000;

// Sessions stay valid for 30 days.
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

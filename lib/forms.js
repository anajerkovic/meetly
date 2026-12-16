// Small helpers for reading form fields. Everything from a form is text (or missing),
// so each value is trimmed and checked before it goes anywhere near the database.

/** A trimmed string; '' for a missing field. */
export function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** A repeated field as an array: missing → [], one value → [value]. */
export function list(value) {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** An email in lowercase, so Ana@Example.com and ana@example.com are the same account. */
export function email(value) {
  return text(value).toLowerCase();
}

export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/** Only http(s) links, so a "map link" cannot be javascript:... */
export function isWebUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** A path on this site (like /join/abc), never another site, for "go back after login". */
export function safeReturnTo(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    ? value
    : '/dashboard';
}

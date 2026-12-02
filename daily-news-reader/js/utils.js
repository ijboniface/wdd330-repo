/**
 * Small helpers shared by the interface modules.
 */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const RELATIVE_UNITS = [
  ['year', 365 * DAY],
  ['month', 30 * DAY],
  ['week', 7 * DAY],
  ['day', DAY],
  ['hour', HOUR],
  ['minute', MINUTE],
];

const relativeFormatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/**
 * Creates an element and sets its class, text and attributes.
 * Text is always set with textContent, so API data is never parsed as HTML.
 */
export function createElement(tag, { className = '', text = '', attrs = {} } = {}) {
  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }
  if (text) {
    element.textContent = text;
  }
  Object.entries(attrs).forEach(([name, value]) => element.setAttribute(name, value));

  return element;
}

/**
 * Turns an ISO date string into a phrase such as "2 hours ago".
 * Returns an empty string when the date cannot be read.
 */
export function formatRelativeDate(isoString, now = Date.now()) {
  const time = Date.parse(isoString);
  if (Number.isNaN(time)) {
    return '';
  }

  const difference = time - now;
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(difference) >= size) {
      return relativeFormatter.format(Math.round(difference / size), unit);
    }
  }
  return 'just now';
}

/**
 * Collapses white space and shortens text at a word boundary.
 */
export function trimText(text, maxLength) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) {
    return clean;
  }
  return `${clean.slice(0, maxLength).replace(/\s+\S*$/, '')}…`;
}

/**
 * Returns the URL when it uses http or https, otherwise an empty string.
 */
export function toSafeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

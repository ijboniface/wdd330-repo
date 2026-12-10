/**
 * GNews: fetches Top Stories for the Today's Headlines strip.
 * Requests are routed through the Express backend.
 */

import { DEFAULTS } from './config.js';
import { buildUrl, fetchJson } from './request.js';
import { normalizeTopStories } from './normalize.js';
import { getCached, setCached } from './storage.js';

export async function fetchTopStories({
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  signal,
} = {}) {
  const cacheKey = `currents-top-v2:${country}:${lang}`;
  const cached = getCached(cacheKey);

  if (cached) {
    return cached;
  }

  const url = buildUrl('/api/news/top-stories', {
    country,
    lang,
    limit: DEFAULTS.topStoriesCount,
  });

  const payload = await fetchJson(url, signal);
  const stories = normalizeTopStories(payload);

  if (stories.length > 0) {
    setCached(cacheKey, stories);
  }

  return stories;
}

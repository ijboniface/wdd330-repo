/**
 * Google News API: top headlines for the Top Stories strip.
 */

import { DEFAULTS, TOP_STORIES_API } from './config.js';
import { buildUrl, fetchJson } from './request.js';
import { normalizeTopStories } from './normalize.js';

export async function fetchTopStories({
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  signal,
} = {}) {
  const url = buildUrl(
    TOP_STORIES_API.baseUrl,
    TOP_STORIES_API.endpoints.topHeadlines,
    { country, language: lang },
  );
  const payload = await fetchJson(url, TOP_STORIES_API.host, signal);
  return normalizeTopStories(payload);
}

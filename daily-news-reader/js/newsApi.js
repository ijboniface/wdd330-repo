/**
 * Real-Time News Data: topic headlines and keyword search.
 * Requests are routed through the Express backend.
 * Responses are cached in session storage.
 */

import { DEFAULTS, NEWS_API } from './config.js';
import { buildUrl, fetchJson } from './request.js';
import { normalizeNewsData } from './normalize.js';
import { getCached, setCached } from './storage.js';

async function requestArticles(path, params, signal) {
  const cacheKey = `${path}?${new URLSearchParams(params)}`;
  const cached = getCached(cacheKey);

  if (cached) {
    return cached;
  }

  const url = buildUrl(path, params);
  const payload = await fetchJson(url, signal);
  const articles = normalizeNewsData(payload);

  if (articles.length > 0) {
    setCached(cacheKey, articles);
  }

  return articles;
}

export function fetchTopicHeadlines({
  topic,
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.fetchLimit,
  signal,
}) {
  return requestArticles(
    NEWS_API.endpoints.topicHeadlines,
    { topic, country, lang, limit },
    signal,
  );
}

export function searchArticles({
  query,
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.fetchLimit,
  signal,
}) {
  return requestArticles(
    NEWS_API.endpoints.search,
    { query, country, lang, limit },
    signal,
  );
}

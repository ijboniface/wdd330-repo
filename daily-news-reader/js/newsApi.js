/**
 * News requests through the Daily News Reader backend.
 */

import { DEFAULTS } from './config.js';
import { buildUrl, fetchJson } from './request.js';
import { normalizeNewsData } from './normalize.js';

async function requestArticles(endpoint, params, signal) {
  const url = buildUrl(`/api/news/${endpoint}`, params);
  const payload = await fetchJson(url, signal);

  return normalizeNewsData(payload);
}

export function fetchTopHeadlines({
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.pageSize,
  signal,
} = {}) {
  return requestArticles('top-headlines', { country, lang, limit }, signal);
}

export function fetchTopicHeadlines({
  topic,
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.pageSize,
  signal,
}) {
  return requestArticles('topic-headlines', { topic, country, lang, limit }, signal);
}

export function searchArticles({
  query,
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.pageSize,
  signal,
}) {
  return requestArticles('search', { query, country, lang, limit }, signal);
}

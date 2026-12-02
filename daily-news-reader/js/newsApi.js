/**
 * Real-Time News Data: topic headlines, top headlines and keyword search.
 */

import { DEFAULTS, NEWS_API } from './config.js';
import { buildUrl, fetchJson } from './request.js';
import { normalizeNewsData } from './normalize.js';

async function requestArticles(path, params, signal) {
  const url = buildUrl(NEWS_API.baseUrl, path, params);
  const payload = await fetchJson(url, NEWS_API.host, signal);
  return normalizeNewsData(payload);
}

export function fetchTopHeadlines({
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.pageSize,
  signal,
} = {}) {
  return requestArticles(
    NEWS_API.endpoints.topHeadlines,
    { country, lang, limit },
    signal,
  );
}

export function fetchTopicHeadlines({
  topic,
  country = DEFAULTS.country,
  lang = DEFAULTS.lang,
  limit = DEFAULTS.pageSize,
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
  limit = DEFAULTS.pageSize,
  signal,
}) {
  return requestArticles(
    NEWS_API.endpoints.search,
    { query, country, lang, limit },
    signal,
  );
}

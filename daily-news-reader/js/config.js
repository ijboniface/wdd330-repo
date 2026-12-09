/**
 * Application constants: API endpoints, defaults and storage keys.
 */

export const NEWS_API = Object.freeze({
  endpoints: Object.freeze({
    topHeadlines: '/api/news/top-headlines',
    topicHeadlines: '/api/news/topic-headlines',
    search: '/api/news/search',
  }),
});

export const DEFAULTS = Object.freeze({
  country: 'NG',
  lang: 'en',
  pageSize: 12,
  fetchLimit: 20,
  topStoriesCount: 5,
});

export const COUNTRIES = Object.freeze([
  { code: 'NG', name: 'Nigeria' },
  { code: 'GH', name: 'Ghana' },
  { code: 'KE', name: 'Kenya' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
  { code: 'CA', name: 'Canada' },
  { code: 'IN', name: 'India' },
  { code: 'AU', name: 'Australia' },
]);

export const LANGUAGES = Object.freeze([
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'French' },
  { code: 'es', name: 'Spanish' },
  { code: 'pt', name: 'Portuguese' },
]);

export const STORAGE_KEYS = Object.freeze({
  saved: 'dnr.saved',
  topic: 'dnr.topic',
  settings: 'dnr.settings',
  cachePrefix: 'dnr.cache.',
});

export const CACHE_TTL_MS = 10 * 60 * 1000;

export const TOPICS_URL = 'topics.json';


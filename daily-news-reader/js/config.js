/**
 * Application constants: API hosts, endpoints and default settings.
 */

export const NEWS_API = Object.freeze({
  host: 'real-time-news-data.p.rapidapi.com',
  baseUrl: 'https://real-time-news-data.p.rapidapi.com',
  endpoints: Object.freeze({
    topicHeadlines: '/topic-headlines',
    topHeadlines: '/top-headlines',
    search: '/search',
  }),
});

export const TOP_STORIES_API = Object.freeze({
  host: 'google-news-api1.p.rapidapi.com',
  baseUrl: 'https://google-news-api1.p.rapidapi.com',
  endpoints: Object.freeze({
    topHeadlines: '/top-headlines',
  }),
});

export const DEFAULTS = Object.freeze({
  country: 'NG',
  lang: 'en',
  pageSize: 12,
});

export const TOPICS_URL = 'topics.json';


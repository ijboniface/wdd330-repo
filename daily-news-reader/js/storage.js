/**
 * Browser storage: saved articles, last topic and settings (local storage)
 * and a short-lived response cache (session storage).
 * Every read and write is guarded, so the app still works when storage
 * is blocked or full.
 */

import { CACHE_TTL_MS, COUNTRIES, DEFAULTS, LANGUAGES, STORAGE_KEYS } from './config.js';

const savedListeners = new Set();
let savedArticles = null;

function getStore(name) {
  try {
    return window[name];
  } catch {
    return null;
  }
}

function readJson(store, key, fallback) {
  try {
    const raw = store?.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(store, key, value) {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is unavailable or full; the app keeps working for this visit.
  }
}

/* Saved articles */

function loadSaved() {
  if (savedArticles === null) {
    const stored = readJson(getStore('localStorage'), STORAGE_KEYS.saved, []);
    savedArticles = Array.isArray(stored) ? stored : [];
  }
  return savedArticles;
}

function commitSaved(next) {
  savedArticles = next;
  writeJson(getStore('localStorage'), STORAGE_KEYS.saved, next);
  savedListeners.forEach((listener) => listener([...next]));
}

function toSavedRecord({ id, title, link, source, publishedAt, image }) {
  return { id, title, link, source, publishedAt, image };
}

export function getSavedArticles() {
  return [...loadSaved()];
}

export function isSaved(id) {
  return loadSaved().some((article) => article.id === id);
}

export function saveArticle(article) {
  if (!isSaved(article.id)) {
    commitSaved([toSavedRecord(article), ...loadSaved()]);
  }
}

export function removeArticle(id) {
  commitSaved(loadSaved().filter((article) => article.id !== id));
}

export function clearSavedArticles() {
  commitSaved([]);
}

/** Registers a function that runs after every change to the saved list. */
export function onSavedChange(listener) {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

/* Last topic and settings */

export function getLastTopic() {
  const topic = readJson(getStore('localStorage'), STORAGE_KEYS.topic, '');
  return typeof topic === 'string' ? topic : '';
}

export function setLastTopic(topicId) {
  writeJson(getStore('localStorage'), STORAGE_KEYS.topic, topicId);
}

export function getSettings() {
  const stored = readJson(getStore('localStorage'), STORAGE_KEYS.settings, {});
  const knownCountry = COUNTRIES.some(({ code }) => code === stored?.country);
  const knownLanguage = LANGUAGES.some(({ code }) => code === stored?.lang);

  return {
    country: knownCountry ? stored.country : DEFAULTS.country,
    lang: knownLanguage ? stored.lang : DEFAULTS.lang,
  };
}

export function saveSettings({ country, lang }) {
  writeJson(getStore('localStorage'), STORAGE_KEYS.settings, { country, lang });
}

/* Response cache */

export function getCached(key) {
  const entry = readJson(getStore('sessionStorage'), `${STORAGE_KEYS.cachePrefix}${key}`, null);
  const isFresh = entry && Date.now() - entry.savedAt < CACHE_TTL_MS;
  return isFresh ? entry.data : null;
}

export function setCached(key, data) {
  writeJson(getStore('sessionStorage'), `${STORAGE_KEYS.cachePrefix}${key}`, {
    savedAt: Date.now(),
    data,
  });
}
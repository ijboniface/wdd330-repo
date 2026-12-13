/**
 * Entry point: connects the modules, handles routes and loads the news.
 */

import { DEFAULTS, TOPICS_URL } from './config.js';
import { fetchTopicHeadlines, searchArticles } from './newsApi.js';
import { fetchTopStories } from './topStoriesApi.js';
import { ApiError } from './request.js';
import { Router } from './router.js';
import {
  clearSavedArticles,
  getLastTopic,
  getSavedArticles,
  getSettings,
  isSaved,
  onSavedChange,
  removeArticle,
  saveArticle,
  saveSettings,
  setLastTopic,
} from './storage.js';
import { ArticleList } from './ArticleList.js';
import { SavedView } from './SavedView.js';
import { SearchBar } from './SearchBar.js';
import { Settings } from './Settings.js';
import { TopicNav } from './TopicNav.js';
import { TopStories } from './TopStories.js';
import { toSafeUrl } from './utils.js';

const APP_NAME = 'Daily News Reader';

const elements = {
  homeView: document.querySelector('#home-view'),
  savedViewSection: document.querySelector('#saved-view'),
  sectionTitle: document.querySelector('#section-title'),
  sectionSummary: document.querySelector('#section-summary'),
  savedTitle: document.querySelector('#saved-title'),
  savedLink: document.querySelector('#saved-link'),
  savedCount: document.querySelector('#saved-count'),
  menuToggle: document.querySelector('#menu-toggle'),
  topicNavigation: document.querySelector('#topic-navigation'),
  status: document.querySelector('#status'),
  articleReader: document.querySelector('#article-reader'),
  articleReaderTitle: document.querySelector('#article-reader-title'),
  articleReaderMeta: document.querySelector('#article-reader-meta'),
  articleReaderClose: document.querySelector('#article-reader-close'),
  articleReaderLanguage: document.querySelector('#article-reader-language'),
  articleReaderTranslate: document.querySelector('#article-reader-translate'),
  articleReaderStatus: document.querySelector('#article-reader-status'),
  articleReaderContent: document.querySelector('#article-reader-content'),
  articleReaderPublisher: document.querySelector('#article-reader-publisher'),
};

const state = {
  settings: getSettings(),
  topics: [],
  route: null,
  view: null,
  request: null,
};

let router = null;
let topicNav = null;
let searchBar = null;
let originalArticleLanguage = '';

/* Full article reader */

let articleController = null;
let translationController = null;
let originalArticleText = '';
let readerTrigger = null;
let readerSession = 0;

const ARTICLE_TRANSLATION_CHUNK_SIZE = 2000;
const ARTICLE_TRANSLATION_INTERVAL_MS = 6500;

function renderReaderText(text) {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const nodes = paragraphs.map((paragraph) => {
    const element = document.createElement('p');
    element.textContent = paragraph;
    return element;
  });

  elements.articleReaderContent.replaceChildren(...nodes);
}

function splitArticleIntoChunks(text, maxLength = ARTICLE_TRANSLATION_CHUNK_SIZE) {
  const chunks = [];
  let remaining = text.trim();

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }

    let boundary = remaining.lastIndexOf(' ', maxLength);

    if (boundary < Math.floor(maxLength * 0.5)) {
      boundary = maxLength;
    }

    chunks.push(remaining.slice(0, boundary).trim());
    remaining = remaining.slice(boundary).trim();
  }

  return chunks.filter(Boolean);
}

function waitForTranslationInterval(signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Translation cancelled.', 'AbortError'));
      return;
    }

    const cleanup = () => {
      signal.removeEventListener('abort', handleAbort);
    };

    const timeout = setTimeout(() => {
      cleanup();
      resolve();
    }, ARTICLE_TRANSLATION_INTERVAL_MS);

    const handleAbort = () => {
      clearTimeout(timeout);
      cleanup();
      reject(new DOMException('Translation cancelled.', 'AbortError'));
    };

    signal.addEventListener('abort', handleAbort, { once: true });
  });
}

async function requestArticleTranslation(text, source, target, signal) {
  const response = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      source,
      target,
    }),
    signal,
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error('The translation service returned an invalid response.');
  }

  if (!response.ok) {
    throw new Error(
      data.message || `Translation failed (${response.status}).`,
    );
  }

  if (typeof data.translation !== 'string' || !data.translation.trim()) {
    throw new Error('The translation service returned an empty result.');
  }

  return data.translation.trim();
}

async function translateArticle() {
  const target = elements.articleReaderLanguage.value;
  const supportedLanguages = ['ha', 'ig', 'yo'];

  if (!originalArticleText || !supportedLanguages.includes(target)) {
    return;
  }

  if (!['en', 'ha', 'ig', 'yo'].includes(originalArticleLanguage)) {
    elements.articleReaderStatus.textContent =
      'The original language could not be identified. Translation is unavailable.';
    return;
  }

  if (originalArticleLanguage === target) {
    elements.articleReaderStatus.textContent =
      'This article is already in the selected language.';
    return;
  }

  translationController?.abort();
  translationController = new AbortController();

  const { signal } = translationController;
  const session = readerSession;
  const chunks = splitArticleIntoChunks(originalArticleText);
  const translatedChunks = [];

  elements.articleReaderTranslate.disabled = true;
  elements.articleReaderTranslate.textContent = 'Translating...';
  elements.articleReaderStatus.textContent =
    `Translating ${chunks.length} section(s). Please keep this reader open.`;

  try {
    for (let index = 0; index < chunks.length; index += 1) {
      if (signal.aborted || session !== readerSession) {
        return;
      }

      if (index > 0) {
        await waitForTranslationInterval(signal);
      }

      const translated = await requestArticleTranslation(
        chunks[index],
        originalArticleLanguage,
        target,
        signal,
      );

      translatedChunks.push(translated);

      if (signal.aborted || session !== readerSession) {
        return;
      }

      renderReaderText(translatedChunks.join('\n\n'));
      elements.articleReaderStatus.textContent =
        `Translated section ${index + 1} of ${chunks.length}.`;
    }

    elements.articleReaderStatus.textContent =
      `Article translated into ${
        { yo: 'Yoruba', ha: 'Hausa', ig: 'Igbo' }[target]
      }.`;
  } catch (error) {
    if (error.name === 'AbortError' || session !== readerSession) {
      return;
    }

    const remainingChunks = chunks.slice(translatedChunks.length);
    const visibleChunks = [
      ...translatedChunks,
      ...remainingChunks,
    ];

    renderReaderText(visibleChunks.join('\n\n'));

    if (translatedChunks.length > 0) {
      elements.articleReaderStatus.textContent =
        `Translation stopped after ${translatedChunks.length} of ${chunks.length} sections: ${error.message} Remaining sections are shown in the original language.`;
    } else {
      elements.articleReaderStatus.textContent =
        error.message || 'Translation failed. The original article is still available.';
    }
  } finally {
    if (session === readerSession && elements.articleReader.open) {
      elements.articleReaderTranslate.disabled = !elements.articleReaderLanguage.value;
      elements.articleReaderTranslate.textContent = 'Translate';
    }
  }
}

async function openArticle(article, triggerElement) {
  articleController?.abort();
  translationController?.abort();

  articleController = new AbortController();
  originalArticleText = '';
  readerTrigger = triggerElement;
  readerSession += 1;

  const session = readerSession;
  const { signal } = articleController;
  const safeUrl = toSafeUrl(article?.link);

  elements.articleReaderTitle.textContent = article?.title || 'Article';
  elements.articleReaderMeta.textContent = [
    article?.source || 'Unknown source',
    article?.publishedAt
      ? new Date(article.publishedAt).toLocaleString()
      : '',
  ].filter(Boolean).join(' Â· ');

  elements.articleReaderContent.replaceChildren();
  elements.articleReaderStatus.textContent = 'Loading article...';
  elements.articleReaderLanguage.value = '';
  originalArticleLanguage = '';
  elements.articleReaderTranslate.disabled = true;
  elements.articleReaderTranslate.textContent = 'Translate';

  elements.articleReaderPublisher.hidden = !safeUrl;

  if (safeUrl) {
    elements.articleReaderPublisher.href = safeUrl;
  } else {
    elements.articleReaderPublisher.removeAttribute('href');
  }

  if (!elements.articleReader.open) {
    elements.articleReader.showModal();
  }

  if (!safeUrl) {
    elements.articleReaderStatus.textContent =
      'This story does not have a valid publisher link.';

    return;
  }

  try {
    const response = await fetch('/api/article', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: safeUrl,
        title: article?.title || '',
        snippet: article?.snippet || '',
      }),
      signal,
    });

    let data;

    try {
      data = await response.json();
    } catch {
      throw new Error('The article service returned an invalid response.');
    }

    if (!response.ok) {
      throw new Error(
        data.message || `The article could not be loaded (${response.status}).`,
      );
    }

    if (signal.aborted || session !== readerSession) {
      return;
    }

    const publisherUrl = toSafeUrl(data.publisherUrl) || safeUrl;

    elements.articleReaderPublisher.href = publisherUrl;
    elements.articleReaderPublisher.hidden = false;

    if (data.title) {
      elements.articleReaderTitle.textContent = data.title;
    }

    if (typeof data.text !== 'string' || !data.text.trim()) {
      elements.articleReaderStatus.textContent =
        data.message ||
        'The full article text is unavailable. You can continue reading on the publisher website.';
      return;
    }

    originalArticleText = data.text;
    originalArticleLanguage = data.language || '';
    renderReaderText(originalArticleText);

    elements.articleReaderStatus.textContent = data.isSummaryFallback
      ? 'The publisher restricts access to the full article. You can translate the available headline and summary below, or open the original publisher for the full story.'
      : 'Article loaded. Select a language and choose Translate to translate the full text.';

    elements.articleReaderTranslate.disabled = !elements.articleReaderLanguage.value;
  } catch (error) {
    if (error.name === 'AbortError' || session !== readerSession) {
      return;
    }

    elements.articleReaderStatus.textContent =
      error.message ||
      'The article could not be loaded. Please try the publisher website.';
  }
}

function closeArticleReader() {
  readerSession += 1;
  articleController?.abort();
  translationController?.abort();

  articleController = null;
  translationController = null;
  originalArticleText = '';
}

elements.articleReaderClose.addEventListener('click', () => {
  elements.articleReader.close();
});

elements.articleReaderTranslate.addEventListener('click', translateArticle);

elements.articleReaderLanguage.addEventListener('change', () => {
  translationController?.abort();

  const target = elements.articleReaderLanguage.value;

  elements.articleReaderTranslate.disabled = !target;

  if (target === '' && originalArticleText) {
    renderReaderText(originalArticleText);
    elements.articleReaderStatus.textContent =
      'Showing the original article in its original language.';
  }
});

elements.articleReader.addEventListener('close', () => {
  closeArticleReader();

  if (readerTrigger?.isConnected) {
    readerTrigger.focus();
  }

  readerTrigger = null;
});

/* Saving */

function toggleSave(article) {
  if (isSaved(article.id)) {
    removeArticle(article.id);
    return false;
  }
  saveArticle(article);
  return true;
}

const articleList = new ArticleList({
  container: document.querySelector('#article-list'),
  statusElement: elements.status,
  loadMoreWrap: document.querySelector('#load-more-wrap'),
  loadMoreButton: document.querySelector('#load-more'),
  pageSize: DEFAULTS.pageSize,
  isSaved,
  onToggleSave: toggleSave,
  onOpenArticle: openArticle,
});

const topStories = new TopStories({
  section: document.querySelector('#top-stories'),
  list: document.querySelector('#top-stories-list'),
  onOpenArticle: openArticle,
});

const savedView = new SavedView({
  container: document.querySelector('#saved-content'),
  onRemove: handleRemove,
  onClear: handleClearAll,
  onOpenArticle: openArticle,
});

/* Helpers */

function setTitle(text) {
  document.title = text ? `${text} | ${APP_NAME}` : APP_NAME;
}

function announce(message) {
  elements.status.textContent = message;
}
function setTopicMenuOpen(isOpen) {
  elements.menuToggle.setAttribute('aria-expanded', String(isOpen));
  elements.menuToggle.setAttribute(
    'aria-label',
    isOpen ? 'Close topics menu' : 'Open topics menu',
  );
  elements.topicNavigation.classList.toggle('is-open', isOpen);
}

function describeError(error) {
  return error instanceof ApiError
    ? error.message
    : 'The stories could not be shown. Please try again.';
}

/** Cancels the previous request so a slow answer cannot replace a newer one. */
function beginRequest() {
  state.request?.abort();
  state.request = new AbortController();
  return state.request.signal;
}

/** Shows one view and returns true when the view changed. */
function showView(name) {
  const changed = state.view !== name;

  elements.homeView.hidden = name !== 'home';
  elements.savedViewSection.hidden = name !== 'saved';
  if (name === 'saved') {
    elements.savedLink.setAttribute('aria-current', 'page');
  } else {
    elements.savedLink.removeAttribute('aria-current');
  }

  state.view = name;
  return changed;
}

function resolveTopic(topicId) {
  return state.topics.find((topic) => topic.id === topicId)
    ?? state.topics.find((topic) => topic.id === getLastTopic())
    ?? state.topics[0];
}

/* Home view: topics and search */

async function showTopic(topic) {
  const signal = beginRequest();
  const { country, lang } = state.settings;

  topicNav.setActive(topic.id);
  searchBar.setQuery('');
  setLastTopic(topic.id);
  setTitle(topic.label);
  elements.sectionTitle.textContent = topic.label;
  elements.sectionSummary.textContent = '';

  topStories.setVisible(true);
  topStories.showLoading(DEFAULTS.topStoriesCount);
  articleList.showLoading();

  const [storiesResult, articlesResult] = await Promise.allSettled([
    fetchTopStories({ country, lang, signal }),
    fetchTopicHeadlines({ topic: topic.newsDataTopic, country, lang, signal }),
  ]);

  if (signal.aborted) {
    return;
  }

  const stories = storiesResult.status === 'fulfilled'
    ? storiesResult.value.slice(0, DEFAULTS.topStoriesCount)
    : null;

  if (stories) {
    topStories.show(stories);
  } else {
    topStories.showUnavailable();
  }

  if (articlesResult.status === 'rejected') {
    articleList.showError(describeError(articlesResult.reason), () => showTopic(topic));
    return;
  }

  // A story already shown in the strip is not repeated in the cards.
  const stripLinks = new Set((stories ?? []).map((story) => story.link));
  articleList.showArticles(articlesResult.value.filter((article) => !stripLinks.has(article.link)));
}

async function showSearch(query) {
  const signal = beginRequest();
  const { country, lang } = state.settings;

  topicNav.setActive(null);
  searchBar.setQuery(query);
  setTitle(`Search: ${query}`);
  elements.sectionTitle.textContent = 'Search results';
  elements.sectionSummary.textContent = '';

  topStories.setVisible(false);
  articleList.showLoading();

  try {
    const articles = await searchArticles({ query, country, lang, signal });
    if (signal.aborted) {
      return;
    }

    if (articles.length > 0) {
      elements.sectionSummary.textContent = `${articles.length} results for â€œ${query}â€`;
    }
    articleList.showArticles(articles, `No results were found for â€œ${query}â€.`);
  } catch (error) {
    if (error.name === 'AbortError') {
      return;
    }
    articleList.showError(describeError(error), () => showSearch(query));
  }
}

/* Saved view */

function renderSaved() {
  savedView.render(getSavedArticles());
}

function handleRemove(id) {
  removeArticle(id);
  renderSaved();
  announce('Story removed from your saved list.');
  elements.savedTitle.focus();
}

function handleClearAll() {
  if (!window.confirm('Remove all saved stories?')) {
    return;
  }
  clearSavedArticles();
  renderSaved();
  announce('All saved stories were removed.');
  elements.savedTitle.focus();
}

/* Routing */

function handleRoute(route) {
  setTopicMenuOpen(false);
  const previous = state.view;
  state.route = route;

  if (route.name === 'saved') {
    state.request?.abort();
    showView('saved');
    setTitle('Saved stories');
    renderSaved();
    if (previous === 'home') {
      elements.savedTitle.focus();
    }
    return;
  }

  const changed = showView('home');
  if (changed && previous === 'saved') {
    elements.sectionTitle.focus();
  }

  if (route.name === 'search') {
    showSearch(route.query);
  } else {
    showTopic(resolveTopic(route.topicId));
  }
}

function handleSettingsChange(settings) {
  state.settings = settings;
  saveSettings(settings);

  if (state.route.name !== 'saved') {
    handleRoute(state.route);
  }
}

/* Start-up */

async function loadTopics() {
  const response = await fetch(TOPICS_URL);
  if (!response.ok) {
    throw new Error(`Topics could not be loaded (${response.status}).`);
  }
  return response.json();
}

async function start() {
  try {
    state.topics = await loadTopics();
  } catch {
    articleList.showError('The topic list could not be loaded.', start);
    return;
  }

  topicNav = new TopicNav(
    document.querySelector('#topic-nav'),
    state.topics,
    (topic) => {
      setTopicMenuOpen(false);
      router.navigate(`/topic/${topic.id}`);
    },
  );
  topicNav.render(null);
  elements.menuToggle.addEventListener('click', () => {
    const isOpen =
      elements.menuToggle.getAttribute('aria-expanded') === 'true';

    setTopicMenuOpen(!isOpen);
  });

  searchBar = new SearchBar({
    form: document.querySelector('#search-form'),
    input: document.querySelector('#search-input'),
    clearButton: document.querySelector('#search-clear'),
    errorElement: document.querySelector('#search-error'),
    onSearch: (query) => router.navigate(`/search/${encodeURIComponent(query)}`),
    onClear: () => router.navigate('/'),
  });

  new Settings({
    countrySelect: document.querySelector('#country-select'),
    languageSelect: document.querySelector('#language-select'),
    values: state.settings,
    onChange: handleSettingsChange,
  }).render();

  elements.savedCount.textContent = String(getSavedArticles().length);
  onSavedChange((articles) => {
    elements.savedCount.textContent = String(articles.length);
    articleList.refreshSaveButtons();
  });

  router = new Router(handleRoute);
  router.start();
}

start();

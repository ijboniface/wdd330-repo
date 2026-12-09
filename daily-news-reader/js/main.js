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
});

const topStories = new TopStories({
  section: document.querySelector('#top-stories'),
  list: document.querySelector('#top-stories-list'),
});

const savedView = new SavedView({
  container: document.querySelector('#saved-content'),
  onRemove: handleRemove,
  onClear: handleClearAll,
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
      elements.sectionSummary.textContent = `${articles.length} results for “${query}”`;
    }
    articleList.showArticles(articles, `No results were found for “${query}”.`);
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
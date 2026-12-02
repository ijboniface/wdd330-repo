/**
 * Entry point: loads the topics, builds the interface and fetches headlines.
 */

import { DEFAULTS, TOPICS_URL } from './config.js';
import { fetchTopHeadlines, fetchTopicHeadlines } from './newsApi.js';
import { ApiError } from './request.js';
import { ArticleList } from './ArticleList.js';
import { TopicNav } from './TopicNav.js';

const sectionTitle = document.querySelector('#section-title');
const articleList = new ArticleList({
  container: document.querySelector('#article-list'),
  statusElement: document.querySelector('#status'),
});

let topicNav = null;
let activeRequest = null;

async function loadTopics() {
  const response = await fetch(TOPICS_URL);
  if (!response.ok) {
    throw new Error(`Topics could not be loaded (${response.status}).`);
  }
  return response.json();
}

async function showTopic(topic) {
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;

  topicNav.setActive(topic.id);
  sectionTitle.textContent = topic.label;
  articleList.showLoading(DEFAULTS.pageSize);

  try {
    const articles = topic.id === 'top-stories'
      ? await fetchTopHeadlines({ signal: controller.signal })
      : await fetchTopicHeadlines({
        topic: topic.newsDataTopic,
        signal: controller.signal,
      });

    articleList.showArticles(articles);
  } catch (error) {
    if (error.name === 'AbortError') {
      return;
    }
    const message = error instanceof ApiError
      ? error.message
      : 'The stories could not be shown. Please try again.';
    articleList.showError(message, () => showTopic(topic));
  }
}

async function start() {
  let topics;

  try {
    topics = await loadTopics();
  } catch {
    articleList.showError('The topic list could not be loaded.', start);
    return;
  }

  topicNav = new TopicNav(document.querySelector('#topic-nav'), topics, showTopic);
  topicNav.render(topics[0].id);
  showTopic(topics[0]);
}

start();

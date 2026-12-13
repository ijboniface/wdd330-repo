/**
 * Builds the markup for one article card, including its Save control.
 */

import { createArticleLink, createMedia, createMeta } from './elements.js';
import { createElement, trimText } from './utils.js';

const SNIPPET_LENGTH = 160;


export class ArticleCard {
  constructor(article, {
    saved = false,
    onToggleSave,
    prioritizeImage = false,
    onOpenArticle,
  } = {}) {
    this.article = article;
    this.saved = saved;
    this.onToggleSave = onToggleSave;
    this.prioritizeImage = prioritizeImage;
    this.onOpenArticle = onOpenArticle;
  }

  static setSaved(button, saved) {
    button.querySelector('.card__save-label').textContent = saved ? 'Saved' : 'Save';
    button.classList.toggle('card__save--saved', saved);
  }

  render() {
    const { title, link, snippet, source, publishedAt, image } = this.article;
    const card = createElement('article', { className: 'card' });
    const body = createElement('div', { className: 'card__body' });
    const heading = createElement('h3', { className: 'card__title' });
    const articleLink = createArticleLink({
      title,
      link,
      article: this.article,
      onOpen: this.onOpenArticle,
    });

    heading.append(articleLink);
    body.append(heading, createMeta({ source, publishedAt }));

    const summary = trimText(snippet, SNIPPET_LENGTH);
    let snippetElement = null;

    if (summary) {
      snippetElement = createElement('p', {
        className: 'card__snippet',
        text: summary,
      });
      body.append(snippetElement);
    }

    body.append(this.#buildSaveButton());


    card.append(createMedia({
      image,
      source,
      className: 'card__media',
      loading: this.prioritizeImage ? 'eager' : 'lazy',
      fetchPriority: this.prioritizeImage ? 'high' : 'auto',
    }), body);

    return card;
  }

  #buildSaveButton() {
    const button = createElement('button', {
      className: 'card__save',
      attrs: { type: 'button', 'data-article-id': this.article.id },
    });

    button.append(
      createElement('span', { className: 'card__save-label' }),
      createElement('span', {
        className: 'visually-hidden',
        text: `: ${this.article.title}`,
      }),
    );

    ArticleCard.setSaved(button, this.saved);

    button.addEventListener('click', () => {
      ArticleCard.setSaved(button, this.onToggleSave(this.article));
    });

    return button;
  }
}

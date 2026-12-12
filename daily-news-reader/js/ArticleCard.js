/**
 * Builds the markup for one article card, including the Save button.
 */

import { createArticleLink, createMedia, createMeta } from './elements.js';
import { createElement, trimText } from './utils.js';

const SNIPPET_LENGTH = 160;

export class ArticleCard {
  /**
   * @param {object} article  Common article object from normalize.js.
   * @param {object} options
   * @param {boolean} options.saved  Whether the article is already saved.
   * @param {(article: object) => boolean} options.onToggleSave  Saves or
   *   removes the article and returns the new saved state.
   */
  constructor(article, {
    saved = false,
    onToggleSave,
    prioritizeImage = false,
  } = {}) {
    this.article = article;
    this.saved = saved;
    this.onToggleSave = onToggleSave;
    this.prioritizeImage = prioritizeImage;
  }

  /** Updates the label and style of a Save button. */
  static setSaved(button, saved) {
    button.querySelector('.card__save-label').textContent = saved ? 'Saved' : 'Save';
    button.classList.toggle('card__save--saved', saved);
  }

  render() {
    const { title, link, snippet, source, publishedAt, image } = this.article;
    const card = createElement('article', { className: 'card' });
    const body = createElement('div', { className: 'card__body' });
    const heading = createElement('h3', { className: 'card__title' });

    heading.append(createArticleLink({ title, link }));
    body.append(heading, createMeta({ source, publishedAt }));

    const summary = trimText(snippet, SNIPPET_LENGTH);
    if (summary) {
      body.append(createElement('p', { className: 'card__snippet', text: summary }));
    }

    body.append(this.#buildFooter());
    card.append(createMedia({
      image,
      source,
      className: 'card__media',
      loading: this.prioritizeImage ? 'eager' : 'lazy',
      fetchPriority: this.prioritizeImage ? 'high' : 'auto',
    }), body);
    return card;
  }

  #buildFooter() {
    const footer = createElement('div', { className: 'card__footer' });
    const button = createElement('button', {
      className: 'card__save',
      attrs: { type: 'button', 'data-article-id': this.article.id },
    });

    button.append(
      createElement('span', { className: 'card__save-label' }),
      createElement('span', { className: 'visually-hidden', text: `: ${this.article.title}` }),
    );
    ArticleCard.setSaved(button, this.saved);

    button.addEventListener('click', () => {
      ArticleCard.setSaved(button, this.onToggleSave(this.article));
    });

    footer.append(button);
    return footer;
  }
}
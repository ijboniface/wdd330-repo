/**
 * Renders a group of cards and the loading, empty and error states.
 */

import { ArticleCard } from './ArticleCard.js';
import { createElement } from './utils.js';

export class ArticleList {
  constructor({ container, statusElement }) {
    this.container = container;
    this.statusElement = statusElement;
  }

  showLoading(count) {
    const placeholders = Array.from({ length: count }, () => this.#buildPlaceholder());

    this.container.setAttribute('aria-busy', 'true');
    this.container.replaceChildren(...placeholders);
    this.#announce('Loading stories.');
  }

  showArticles(articles) {
    if (articles.length === 0) {
      this.showEmpty('No stories were found for this topic.');
      return;
    }

    const cards = articles.map((article) => new ArticleCard(article).render());

    this.container.setAttribute('aria-busy', 'false');
    this.container.replaceChildren(...cards);
    this.#announce(`${articles.length} stories loaded.`);
  }

  showEmpty(message) {
    this.#showMessage('No stories', message);
  }

  showError(message, onRetry) {
    this.#showMessage('Something went wrong', message, onRetry);
  }

  #showMessage(heading, message, onRetry) {
    const box = createElement('div', { className: 'message' });

    box.append(
      createElement('h3', { className: 'message__title', text: heading }),
      createElement('p', { className: 'message__text', text: message }),
    );

    if (onRetry) {
      const button = createElement('button', {
        className: 'button',
        text: 'Try again',
        attrs: { type: 'button' },
      });
      button.addEventListener('click', onRetry);
      box.append(button);
    }

    this.container.setAttribute('aria-busy', 'false');
    this.container.replaceChildren(box);
    this.#announce(message);
  }

  #buildPlaceholder() {
    const card = createElement('article', {
      className: 'card card--skeleton',
      attrs: { 'aria-hidden': 'true' },
    });
    const body = createElement('div', { className: 'card__body' });

    body.append(
      createElement('span', { className: 'skeleton skeleton--title' }),
      createElement('span', { className: 'skeleton skeleton--title skeleton--short' }),
      createElement('span', { className: 'skeleton skeleton--line' }),
      createElement('span', { className: 'skeleton skeleton--line' }),
    );
    card.append(createElement('span', { className: 'skeleton skeleton--media' }), body);
    return card;
  }

  #announce(message) {
    this.statusElement.textContent = message;
  }
}

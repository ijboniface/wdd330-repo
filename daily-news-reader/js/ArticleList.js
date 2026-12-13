/**
 * Renders a group of cards in pages, plus the loading, empty and error
 * states. All stories arrive in one request; the Load more button reveals
 * the next page without another request.
 */

import { ArticleCard } from './ArticleCard.js';
import { createElement } from './utils.js';

export class ArticleList {
  constructor({
    container,
    statusElement,
    loadMoreWrap,
    loadMoreButton,
    pageSize,
    isSaved,
    onToggleSave,
    onOpenArticle,
  }) {
    this.container = container;
    this.statusElement = statusElement;
    this.loadMoreWrap = loadMoreWrap;
    this.pageSize = pageSize;
    this.isSaved = isSaved;
    this.onToggleSave = onToggleSave;
    this.onOpenArticle = onOpenArticle;
    this.articles = [];
    this.shown = 0;

    loadMoreButton.addEventListener('click', () => this.#renderNextPage({ moveFocus: true }));
  }

  showLoading() {
    const placeholders = Array.from({ length: this.pageSize }, () => this.#buildPlaceholder());

    this.loadMoreWrap.hidden = true;
    this.container.setAttribute('aria-busy', 'true');
    this.container.replaceChildren(...placeholders);
    this.#announce('Loading stories.');
  }

  showArticles(articles, emptyMessage = 'No stories were found for this topic.') {
    if (articles.length === 0) {
      this.showEmpty(emptyMessage);
      return;
    }

    this.articles = articles;
    this.shown = 0;
    this.container.setAttribute('aria-busy', 'false');
    this.container.replaceChildren();
    this.#renderNextPage({ moveFocus: false });
    this.#announce(`${articles.length} stories loaded.`);
  }

  showEmpty(message) {
    this.#showMessage('No stories', message);
  }

  showError(message, onRetry) {
    this.#showMessage('Something went wrong', message, onRetry);
  }

  /** Brings every Save button in line with the saved list. */
  refreshSaveButtons() {
    this.container.querySelectorAll('.card__save').forEach((button) => {
      ArticleCard.setSaved(button, this.isSaved(button.getAttribute('data-article-id')));
    });
  }

  #renderNextPage({ moveFocus }) {
    const batch = this.articles.slice(this.shown, this.shown + this.pageSize);
    const cards = batch.map((article, index) => {
      const card = new ArticleCard(article, {
        saved: this.isSaved(article.id),
        onToggleSave: this.onToggleSave,
        prioritizeImage: this.shown + index === 0,
        onOpenArticle: this.onOpenArticle,
      }).render();
      card.classList.add('card--enter');
      return card;
    });

    this.container.append(...cards);
    this.shown += batch.length;
    this.loadMoreWrap.hidden = this.shown >= this.articles.length;

    if (moveFocus) {
      cards[0]?.querySelector('.card__title a')?.focus();
      this.#announce(`${batch.length} more stories added.`);
    }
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

    this.loadMoreWrap.hidden = true;
    this.container.setAttribute('aria-busy', 'false');
    this.container.replaceChildren(box);
    this.#announce(message);
  }

  #buildPlaceholder() {
    const card = createElement('article', {
      className: 'card card--placeholder',
      attrs: { 'aria-hidden': 'true' },
    });
    const body = createElement('div', { className: 'card__body' });

    const meta = createElement('div', {
      className: 'skeleton-meta',
    });

    meta.append(
      createElement('span', {
        className: 'skeleton skeleton--meta-source',
      }),
      createElement('span', {
        className: 'skeleton skeleton--meta-date',
      }),
    );

    const summary = createElement('div', {
      className: 'skeleton-summary',
    });

    summary.append(
      createElement('span', {
        className: 'skeleton skeleton--line',
      }),
      createElement('span', {
        className: 'skeleton skeleton--line',
      }),
      createElement('span', {
        className: 'skeleton skeleton--line skeleton--short',
      }),
    );

    body.append(
      createElement('span', { className: 'skeleton skeleton--title' }),
      createElement('span', { className: 'skeleton skeleton--title skeleton--short' }),
      meta,
      summary,
      createElement('span', {
        className: 'skeleton skeleton--button',
      }),
    );

    card.append(
      createElement('span', { className: 'skeleton skeleton--media' }),
      body,
    );

    return card;
  }
  #announce(message) {
    this.statusElement.textContent = message;
  }
}
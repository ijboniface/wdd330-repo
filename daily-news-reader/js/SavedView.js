/**
 * Renders the saved articles view with Remove and Clear all.
 */

import { createArticleLink, createMedia, createMeta } from './elements.js';
import { createElement } from './utils.js';

export class SavedView {
  constructor({ container, onRemove, onClear, onOpenArticle }) {
    this.container = container;
    this.onRemove = onRemove;
    this.onClear = onClear;
    this.onOpenArticle = onOpenArticle;
  }

  render(articles) {
    if (articles.length === 0) {
      this.#renderEmpty();
      return;
    }

    const count = articles.length;
    const toolbar = createElement('div', { className: 'saved-toolbar' });
    const clearButton = createElement('button', {
      className: 'button button--outline',
      text: 'Clear all',
      attrs: { type: 'button' },
    });
    const list = createElement('ul', { className: 'saved-list' });

    clearButton.addEventListener('click', () => this.onClear());
    toolbar.append(
      createElement('p', {
        className: 'saved-toolbar__count',
        text: `${count} saved ${count === 1 ? 'story' : 'stories'}`,
      }),
      clearButton,
    );
    list.append(...articles.map((article) => this.#buildItem(article)));

    this.container.replaceChildren(toolbar, list);
  }

  #renderEmpty() {
    const box = createElement('div', { className: 'message' });
    const link = createElement('a', {
      className: 'button',
      text: 'Browse headlines',
      attrs: { href: '#/' },
    });

    box.append(
      createElement('h3', { className: 'message__title', text: 'No saved stories yet' }),
      createElement('p', {
        className: 'message__text',
        text: 'Use the Save button on any story to keep it here for later.',
      }),
      link,
    );
    this.container.replaceChildren(box);
  }

  #buildItem(article) {
    const { id, title, link, source, publishedAt, image } = article;
    const item = createElement('li', { className: 'saved-item' });
    const body = createElement('div', { className: 'saved-item__body' });
    const heading = createElement('h3', { className: 'saved-item__title' });
    const removeButton = createElement('button', {
      className: 'button button--outline button--small',
      text: 'Remove',
      attrs: { type: 'button' },
    });

    removeButton.append(createElement('span', { className: 'visually-hidden', text: `: ${title}` }));
    removeButton.addEventListener('click', () => this.onRemove(id));

    heading.append(createArticleLink({ title, link, article, onOpen: this.onOpenArticle }));
    body.append(heading, createMeta({ source, publishedAt }), removeButton);
    item.append(createMedia({ image, source, className: 'saved-item__media' }), body);
    return item;
  }
}
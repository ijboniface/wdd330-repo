/**
 * Builds the markup for one article card.
 */

import { createElement, formatRelativeDate, toSafeUrl, trimText } from './utils.js';

const SNIPPET_LENGTH = 160;

export class ArticleCard {
  constructor(article) {
    this.article = article;
  }

  render() {
    const card = createElement('article', { className: 'card' });
    const body = createElement('div', { className: 'card__body' });

    body.append(this.#buildTitle(), this.#buildMeta());

    const snippet = trimText(this.article.snippet, SNIPPET_LENGTH);
    if (snippet) {
      body.append(createElement('p', { className: 'card__snippet', text: snippet }));
    }

    card.append(this.#buildMedia(), body);
    return card;
  }

  #buildMedia() {
    const { image, source } = this.article;
    const media = createElement('div', { className: 'card__media' });
    const src = toSafeUrl(image);

    if (!src) {
      this.#showPlaceholder(media, source);
      return media;
    }

    const picture = createElement('img', {
      className: 'card__image',
      attrs: {
        src,
        alt: '',
        loading: 'lazy',
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      },
    });

    picture.addEventListener('error', () => {
      picture.remove();
      this.#showPlaceholder(media, source);
    }, { once: true });

    media.append(picture);
    return media;
  }

  #showPlaceholder(media, source) {
    media.classList.add('card__media--empty');
    media.append(createElement('span', {
      className: 'card__initial',
      text: source.charAt(0).toUpperCase(),
      attrs: { 'aria-hidden': 'true' },
    }));
  }

  #buildTitle() {
    const { title, link } = this.article;
    const heading = createElement('h3', { className: 'card__title' });
    const anchor = createElement('a', {
      text: title,
      attrs: {
        href: toSafeUrl(link) || '#',
        target: '_blank',
        rel: 'noopener noreferrer',
      },
    });

    anchor.append(createElement('span', {
      className: 'visually-hidden',
      text: ' (opens in a new tab)',
    }));
    heading.append(anchor);
    return heading;
  }

  #buildMeta() {
    const { source, publishedAt } = this.article;
    const meta = createElement('p', { className: 'card__meta' });

    meta.append(createElement('span', { className: 'card__source', text: source }));

    const relative = formatRelativeDate(publishedAt);
    if (relative) {
      meta.append(createElement('time', {
        text: relative,
        attrs: { datetime: publishedAt },
      }));
    }
    return meta;
  }
}

/**
 * Builders for markup shared by the cards, the Top Stories strip
 * and the saved list.
 */

import { createElement, formatRelativeDate, toSafeUrl } from './utils.js';

/** Thumbnail with a plain placeholder when the image is missing or fails. */
export function createMedia({
  image,
  source,
  className,
  loading = 'lazy',
  fetchPriority = 'auto',
}) {
  const media = createElement('div', { className: `media ${className}` });
  const src = toSafeUrl(image);

  const showPlaceholder = () => {
    media.classList.add('media--empty');
    media.append(createElement('span', {
      className: 'media__initial',
      text: (source || '?').charAt(0).toUpperCase(),
      attrs: { 'aria-hidden': 'true' },
    }));
  };

  if (!src) {
    showPlaceholder();
    return media;
  }

  const picture = createElement('img', {
    className: 'media__image',
    attrs: {
      src,
      alt: '',
      loading,
      fetchpriority: fetchPriority,
      decoding: 'async',

    },
  });

  picture.addEventListener('error', () => {
    console.warn('Article image failed to load:', { publisher: source, imageUrl: src });
    picture.remove();
    showPlaceholder();
  }, { once: true });

  media.append(picture);
  return media;
}

/** Link to the original article, opened in a new tab. */
export function createArticleLink({ title, link, className }) {
  const anchor = createElement('a', {
    className,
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
  return anchor;
}

/** Source name followed by the published time, for example "2 hours ago". */
export function createMeta({ source, publishedAt }) {
  const meta = createElement('p', { className: 'meta' });
  meta.append(createElement('span', { className: 'meta__source', text: source || 'Unknown source' }));

  const relative = formatRelativeDate(publishedAt);
  if (relative) {
    meta.append(createElement('time', { text: relative, attrs: { datetime: publishedAt } }));
  }
  return meta;
}

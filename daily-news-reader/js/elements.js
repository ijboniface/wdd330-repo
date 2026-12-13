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
  const originalSrc = toSafeUrl(image);
  const src = originalSrc
    ? `/api/image?url=${encodeURIComponent(originalSrc)}`
    : '';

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
    console.warn('Article image failed to load:', {
      publisher: source,
      imageUrl: originalSrc,
    });

    picture.remove();
    showPlaceholder();
  });

  media.append(picture);
  return media;
}

/** Creates a publisher link or opens the article in the in-app reader. */
export function createArticleLink({
  title,
  link,
  className,
  article,
  onOpen,
}) {
  const safeLink = toSafeUrl(link);
  const useReader = typeof onOpen === 'function' && Boolean(safeLink);

  const anchor = createElement('a', {
    className,
    text: title,
    attrs: {
      href: safeLink || '#',
      ...(useReader ? {} : {
        target: '_blank',
        rel: 'noopener noreferrer',
      }),
    },
  });

  if (useReader) {
    anchor.addEventListener('click', (event) => {
      if (
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      event.preventDefault();
      onOpen(article, event.currentTarget);
    });
  } else {
    anchor.append(createElement('span', {
      className: 'visually-hidden',
      text: ' (opens in a new tab)',
    }));
  }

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

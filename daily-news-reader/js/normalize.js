const UNKNOWN_SOURCE = 'Unknown source';

function createArticle({
  title,
  link,
  snippet = '',
  image = '',
  source = '',
  publishedAt = '',
}) {
  return {
    id: link,
    title: title.trim(),
    link,
    snippet,
    image,
    source: source || UNKNOWN_SOURCE,
    publishedAt,
  };
}

function toIsoDate(value) {
  if (!value) {
    return '';
  }

  const numeric = Number(value);
  const date = Number.isFinite(numeric) && String(value).trim() !== ''
    ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
    : new Date(value);

  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function fromCurrents(item) {
  if (!item?.title || !item?.url) {
    return null;
  }

  let source = '';

  try {
    source = new URL(item.url).hostname.replace(/^www\./, '');
  } catch {
    source = '';
  }

  return createArticle({
    title: item.title,
    link: item.url,
    snippet: item.description ?? '',
    image: item.image || '',
    source,
    publishedAt: toIsoDate(item.published),
  });
}

function fromNewsData(item) {
  if (!item?.title || !item?.link) {
    return null;
  }

  return createArticle({
    title: item.title,
    link: item.link,
    snippet: item.snippet ?? '',
    image: item.photo_url || item.thumbnail_url || '',
    source: item.source_name,
    publishedAt: toIsoDate(item.published_datetime_utc),
  });
}

function fromGNews(item) {
  if (!item?.title || !item?.url) {
    return null;
  }

  return createArticle({
    title: item.title,
    link: item.url,
    snippet: item.description ?? '',
    image: item.image ?? '',
    source: item.source?.name ?? '',
    publishedAt: toIsoDate(item.publishedAt),
  });
}

function fromTopStory(item) {
  const link = item?.newsUrl ?? item?.link;

  if (!item?.title || !link) {
    return null;
  }

  const publisher = item.publisher;

  return createArticle({
    title: item.title,
    link,
    snippet: item.snippet ?? '',
    image: item.images?.thumbnail ?? item.image ?? '',
    source: typeof publisher === 'string' ? publisher : publisher?.name,
    publishedAt: toIsoDate(
      item.timestamp ?? item.published_at ?? item.date,
    ),
  });
}

function normalizeUrl(value) {
  try {
    const url = new URL(value);

    url.hash = '';

    for (const key of [...url.searchParams.keys()]) {
      if (
        /^utm_/i.test(key) ||
        /^(fbclid|gclid|mc_cid|mc_eid|ref)$/i.test(key)
      ) {
        url.searchParams.delete(key);
      }
    }

    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');

    url.searchParams.sort();

    if (url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/, '');
    }

    return url.href;
  } catch {
    return String(value || '').trim().toLowerCase();
  }
}

function getTitleWords(title) {
  const stopWords = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'by',
    'for', 'from', 'in', 'into', 'is', 'it',
    'of', 'on', 'or', 'the', 'to', 'with',
  ]);

  return new Set(
    String(title || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 1 && !stopWords.has(word)),
  );
}

function getPublisherKey(article) {
  try {
    return new URL(article.link).hostname
      .toLowerCase()
      .replace(/^www\./, '');
  } catch {
    return '';
  }
}

function areSimilarHeadlines(first, second) {
  const firstWords = getTitleWords(first.title);
  const secondWords = getTitleWords(second.title);

  if (firstWords.size < 5 || secondWords.size < 5) {
    return false;
  }

  let sharedWords = 0;

  for (const word of firstWords) {
    if (secondWords.has(word)) {
      sharedWords += 1;
    }
  }

  const similarity = sharedWords /
    Math.min(firstWords.size, secondWords.size);

  const samePublisher =
    getPublisherKey(first) === getPublisherKey(second);

  return samePublisher
    ? similarity >= 0.68
    : similarity >= 0.82;
}

function getNewestPublishedAt(first, second) {
  const firstTime = Date.parse(first);
  const secondTime = Date.parse(second);

  if (!Number.isFinite(firstTime)) {
    return Number.isFinite(secondTime) ? second : (first || second || '');
  }

  if (!Number.isFinite(secondTime)) {
    return first;
  }

  return firstTime >= secondTime ? first : second;
}

function mergeArticleDetails(existing, duplicate) {
  return {
    ...existing,
    image: existing.image || duplicate.image,
    snippet: existing.snippet || duplicate.snippet,
    source: existing.source === UNKNOWN_SOURCE
      ? duplicate.source
      : existing.source,
    publishedAt: getNewestPublishedAt(
      existing.publishedAt,
      duplicate.publishedAt,
    ),
  };
}

function normalizeItems(items, mapper) {
  if (!Array.isArray(items)) {
    return [];
  }

  const uniqueArticles = [];
  const seenUrls = new Map();

  for (const item of items) {
    const article = mapper(item);

    if (!article) {
      continue;
    }

    const normalizedUrl = normalizeUrl(article.link);

    if (seenUrls.has(normalizedUrl)) {
      const existingIndex = seenUrls.get(normalizedUrl);

      uniqueArticles[existingIndex] = mergeArticleDetails(
        uniqueArticles[existingIndex],
        article,
      );

      continue;
    }

    const duplicateIndex = uniqueArticles.findIndex(
      (existing) => areSimilarHeadlines(existing, article),
    );

    if (duplicateIndex !== -1) {
      uniqueArticles[duplicateIndex] = mergeArticleDetails(
        uniqueArticles[duplicateIndex],
        article,
      );

      continue;
    }

    seenUrls.set(normalizedUrl, uniqueArticles.length);
    uniqueArticles.push(article);
  }

  return uniqueArticles.sort((first, second) => {
    const firstTime = Date.parse(first.publishedAt);
    const secondTime = Date.parse(second.publishedAt);

    const firstValid = Number.isFinite(firstTime);
    const secondValid = Number.isFinite(secondTime);

    if (!firstValid && !secondValid) { return 0; }
    if (!firstValid) { return 1; }
    if (!secondValid) { return -1; }

    return secondTime - firstTime;
  });
}

export function normalizeNewsData(payload) {
  if (Array.isArray(payload?.news)) {
    return normalizeItems(payload.news, fromCurrents);
  }

  if (Array.isArray(payload?.articles)) {
    return normalizeItems(payload.articles, fromGNews);
  }

  if (Array.isArray(payload?.data)) {
    return normalizeItems(
      payload.data,
      (item) => item?.url
        ? fromCurrents(item)
        : fromNewsData(item),
    );
  }

  return [];
}

export function normalizeTopStories(payload) {
  if (Array.isArray(payload?.articles)) {
    return normalizeItems(payload.articles, fromGNews);
  }

  if (Array.isArray(payload?.news)) {
    return normalizeItems(payload.news, fromCurrents);
  }

  if (Array.isArray(payload?.items)) {
    return normalizeItems(payload.items, fromTopStory);
  }

  if (Array.isArray(payload?.data)) {
    return normalizeItems(
      payload.data,
      (item) => item?.url
        ? fromCurrents(item)
        : fromTopStory(item),
    );
  }

  return [];
}


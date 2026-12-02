/**
 * Converts each API response into one common article object:
 * { id, title, link, snippet, image, source, sourceLogo, publishedAt, authors }
 */

const UNKNOWN_SOURCE = 'Unknown source';

function createArticle({
  title,
  link,
  snippet = '',
  image = '',
  source = '',
  sourceLogo = '',
  publishedAt = '',
  authors = [],
}) {
  return {
    id: link,
    title: title.trim(),
    link,
    snippet,
    image,
    source: source || UNKNOWN_SOURCE,
    sourceLogo,
    publishedAt,
    authors,
  };
}

function toIsoDate(value) {
  if (!value) {
    return '';
  }

  const numeric = Number(value);
  const date = Number.isFinite(numeric)
    ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
    : new Date(value);

  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function fromNewsData(item) {
  if (!item?.title || !item?.link) {
    return null;
  }

  return createArticle({
    title: item.title,
    link: item.link,
    snippet: item.snippet ?? '',
    image: item.thumbnail_url || item.photo_url || '',
    source: item.source_name,
    sourceLogo: item.source_logo_url ?? '',
    publishedAt: toIsoDate(item.published_datetime_utc),
    authors: Array.isArray(item.authors) ? item.authors : [],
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
    publishedAt: toIsoDate(item.timestamp ?? item.published_at ?? item.date),
  });
}

/** Real-Time News Data: { status, data: [...] } */
export function normalizeNewsData(payload) {
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return items.map(fromNewsData).filter(Boolean);
}

/** Google News API: a list of stories under items (or data). */
export function normalizeTopStories(payload) {
  const items = payload?.items ?? payload?.data ?? [];
  return Array.isArray(items) ? items.map(fromTopStory).filter(Boolean) : [];
}

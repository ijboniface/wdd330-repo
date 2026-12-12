import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CURRENTS_BASE_URL = 'https://api.currentsapi.services/v1';
const GNEWS_BASE_URL = 'https://gnews.io/api/v4';

const ALLOWED_CATEGORIES = new Set([
  'sports',
  'technology',
  'entertainment',
  'world',
  'business',
  'health',
]);

const GNEWS_CATEGORIES = {
  sports: 'sports',
  technology: 'technology',
  entertainment: 'entertainment',
  world: 'world',
  business: 'business',
  health: 'health',
};

const CACHE_TTL_MS = 15 * 60 * 1000;
const EMPTY_CACHE_TTL_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 10000;
const GNEWS_MIN_INTERVAL_MS = 1200;

const PUBLISHER_TIMEOUT_MS = 5000;
const PUBLISHER_MAX_REDIRECTS = 3;
const PUBLISHER_MAX_HTML_BYTES = 1024 * 1024;
const PUBLISHER_MAX_IMAGES_PER_RESPONSE = 5;
const PUBLISHER_IMAGE_CACHE_SUCCESS_MS = 6 * 60 * 60 * 1000;
const PUBLISHER_IMAGE_CACHE_EMPTY_MS = 30 * 60 * 1000;
const PUBLISHER_IMAGE_CONCURRENCY = 3;

const publisherImageCache = new Map();

const responseCache = new Map();
const pendingRequests = new Map();

let gnewsRequestQueue = Promise.resolve();
let nextGNewsRequestAt = 0;

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' https: data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );

  next();
});

function hasArticles(data) {
  return (
    (Array.isArray(data?.news) && data.news.length > 0) ||
    (Array.isArray(data?.articles) && data.articles.length > 0)
  );
}

function getArticleCount(data) {
  if (Array.isArray(data?.news)) return data.news.length;
  if (Array.isArray(data?.articles)) return data.articles.length;
  return 0;
}

function getArticleItems(data) {
  if (Array.isArray(data?.news)) return data.news;
  if (Array.isArray(data?.articles)) return data.articles;
  return [];
}

function getValidImageUrl(value) {
  try {
    const url = new URL(String(value || '').trim());

    if (!['http:', 'https:'].includes(url.protocol)) {
      return '';
    }

    return url.href;
  } catch {
    return '';
  }
}

function isPublicIp(address) {
  const version = isIP(address);

  if (version === 4) {
    const parts = address.split('.').map(Number);
    const [a, b, c] = parts;

    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    ) {
      return false;
    }

    return true;
  }

  if (version === 6) {
    const normalized = address.toLowerCase();

    // Accept globally routable IPv6 unicast addresses only.
    if (!/^2[0-9a-f]{3}:/.test(normalized)) {
      return false;
    }

    // Reject the reserved documentation range.
    if (/^2001:db8:/.test(normalized)) {
      return false;
    }

    return true;
  }

  return false;
}

async function isSafePublisherUrl(value) {
  let url;

  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    return false;
  }

  const hostname = url.hostname
    .replace(/^\[|\]$/g, '')
    .toLowerCase();

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return false;
  }

  if (isIP(hostname)) {
    return isPublicIp(hostname);
  }

  try {
    const addresses = await lookup(hostname, {
      all: true,
      verbatim: true,
    });

    return (
      addresses.length > 0 &&
      addresses.every(({ address }) => isPublicIp(address))
    );
  } catch {
    return false;
  }
}

function decodeHtmlEntities(value) {
  return String(value || '').replace(
    /&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi,
    (match, entity) => {
      const lower = entity.toLowerCase();

      if (lower === 'amp') return '&';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';

      const code = lower.startsWith('#x')
        ? parseInt(lower.slice(2), 16)
        : parseInt(lower.slice(1), 10);

      if (
        !Number.isInteger(code) ||
        code <= 0 ||
        code > 0x10ffff
      ) {
        return match;
      }

      return String.fromCodePoint(code);
    },
  );
}

function getMetaContent(html, property) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  for (const tag of tags) {
    const attributes = {};
    const attributePattern =
      /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;

    let match;

    while ((match = attributePattern.exec(tag)) !== null) {
      attributes[match[1].toLowerCase()] =
        match[2] ?? match[3] ?? match[4] ?? '';
    }

    const name = (
      attributes.property ||
      attributes.name ||
      ''
    ).toLowerCase();

    if (name === property.toLowerCase()) {
      return decodeHtmlEntities(attributes.content);
    }
  }

  return '';
}

function getJsonLdImageContent(html) {
  const scriptTags =
    html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];

  const articleTypes = new Set([
    'article',
    'newsarticle',
    'blogposting',
    'reportagenewsarticle',
    'techarticle',
    'analysisnewsarticle',
    'opinionnewsarticle',
  ]);

  function getImageUrl(value) {
    if (typeof value === 'string') {
      return decodeHtmlEntities(value.trim());
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        const imageUrl = getImageUrl(item);

        if (imageUrl) {
          return imageUrl;
        }
      }

      return '';
    }

    if (value && typeof value === 'object') {
      return getImageUrl(
        value.url ||
        value.contentUrl ||
        value['@id'],
      );
    }

    return '';
  }

  function findArticleImage(value) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const imageUrl = findArticleImage(item);

        if (imageUrl) {
          return imageUrl;
        }
      }

      return '';
    }

    if (!value || typeof value !== 'object') {
      return '';
    }

    const types = Array.isArray(value['@type'])
      ? value['@type']
      : [value['@type']];

    const isArticle = types.some((type) => {
      const normalizedType = String(type || '')
        .toLowerCase()
        .split('/')
        .pop();

      return articleTypes.has(normalizedType);
    });

    if (isArticle) {
      const imageUrl = getImageUrl(value.image);

      if (imageUrl) {
        return imageUrl;
      }
    }

    for (const [key, nestedValue] of Object.entries(value)) {
      if (key === 'image') {
        continue;
      }

      const imageUrl = findArticleImage(nestedValue);

      if (imageUrl) {
        return imageUrl;
      }
    }

    return '';
  }

  for (const tag of scriptTags) {
    const openingTag = tag.match(/^<script\b[^>]*>/i)?.[0] || '';

    const typeMatch = openingTag.match(
      /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
    );

    const scriptType = (
      typeMatch?.[1] ||
      typeMatch?.[2] ||
      typeMatch?.[3] ||
      ''
    ).trim();

    if (!/^application\/ld\+json(?:\s*;|$)/i.test(scriptType)) {
      continue;
    }

    const jsonContent = tag
      .slice(openingTag.length)
      .replace(/<\/script>\s*$/i, '')
      .trim();

    try {
      const structuredData = JSON.parse(jsonContent);
      const imageUrl = findArticleImage(structuredData);

      if (imageUrl) {
        return imageUrl;
      }
    } catch {
      continue;
    }
  }

  return '';
}
function getArticleImageContent(html) {
  const imageTags = html.match(/<img\b[^>]*>/gi) || [];

  for (const tag of imageTags) {
    const attributes = {};
    const attributePattern =
      /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;

    let match;

    while ((match = attributePattern.exec(tag)) !== null) {
      attributes[match[1].toLowerCase()] =
        match[2] ?? match[3] ?? match[4] ?? '';
    }

    const classNames = (attributes.class || '')
      .toLowerCase()
      .split(/\s+/);

    const isFeaturedImage =
      classNames.includes('wp-post-image') ||
      classNames.includes('post-thumbnail');

    if (!isFeaturedImage) {
      continue;
    }

    const imageValue =
      attributes.src ||
      attributes['data-src'] ||
      attributes['data-lazy-src'] ||
      attributes['data-original'] ||
      attributes['data-srcset'] ||
      attributes.srcset?.split(',')[0]?.trim().split(/\s+/)[0] ||
      '';

    if (imageValue) {
      return decodeHtmlEntities(imageValue);
    }
  }

  return '';
}
async function readLimitedHtml(response) {
  const reader = response.body?.getReader();

  if (!reader) {
    return '';
  }

  const decoder = new TextDecoder();
  let totalBytes = 0;
  let html = '';

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > PUBLISHER_MAX_HTML_BYTES) {
        await reader.cancel();
        return '';
      }

      html += decoder.decode(value, { stream: true });
    }

    html += decoder.decode();

    return html;
  } finally {
    reader.releaseLock();
  }
}

async function fetchPublisherImage(articleUrl) {
  let currentUrl = articleUrl;
  let publisherHost = 'unknown';

  try {
    publisherHost = new URL(articleUrl).hostname;
  } catch {
    console.warn('Image recovery: Invalid article URL.');
    return '';
  }

  for (
    let redirectCount = 0;
    redirectCount <= PUBLISHER_MAX_REDIRECTS;
    redirectCount += 1
  ) {
    if (!(await isSafePublisherUrl(currentUrl))) {
      console.warn(
        `Image recovery: URL safety check rejected ${publisherHost}.`,
      );
      return '';
    }

    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      PUBLISHER_TIMEOUT_MS,
    );

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'DailyNewsReader/1.0',
        },
      });

      if (
        [301, 302, 303, 307, 308].includes(response.status)
      ) {
        const location = response.headers.get('location');

        await response.body?.cancel().catch(() => {});

        if (!location) {
          console.warn(
            `Image recovery: ${publisherHost} returned a redirect without a location.`,
          );
          return '';
        }

        try {
          currentUrl = new URL(location, currentUrl).href;
        } catch {
          console.warn(
            `Image recovery: Invalid redirect from ${publisherHost}.`,
          );
          return '';
        }

        continue;
      }

      if (!response.ok) {
        console.warn(
          `Image recovery: ${publisherHost} returned HTTP ${response.status}.`,
        );
        await response.body?.cancel().catch(() => {});
        return '';
      }

      const contentType = response.headers.get('content-type') || '';

      if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
        console.warn(
          `Image recovery: ${publisherHost} returned unexpected content type: ${contentType || 'missing'}.`,
        );
        await response.body?.cancel().catch(() => {});
        return '';
      }

      const html = await readLimitedHtml(response);

      if (!html) {
        console.warn(
          `Image recovery: No usable HTML received from ${publisherHost}.`,
        );
        return '';
      }

      const imageValue =
        getMetaContent(html, 'og:image') ||
        getMetaContent(html, 'twitter:image') ||
        getJsonLdImageContent(html) ||
        getArticleImageContent(html);

      if (!imageValue) {
        console.warn(
          `Image recovery: No supported article image found on ${publisherHost}.`,
        );
        return '';
      }

      try {
        const imageUrl = new URL(imageValue, currentUrl);
        const validImageUrl = getValidImageUrl(imageUrl.href);

        if (!validImageUrl) {
          console.warn(
            `Image recovery: Invalid image URL found on ${publisherHost}.`,
          );
        }

        return validImageUrl;
      } catch {
        console.warn(
          `Image recovery: Could not parse image metadata from ${publisherHost}.`,
        );
        return '';
      }
    } catch (error) {
      console.warn(
        `Image recovery: Request to ${publisherHost} failed: ${error.name}: ${error.message}`,
      );
      return '';
    } finally {
      clearTimeout(timeout);
    }
  }

  console.warn(
    `Image recovery: Maximum redirects exceeded for ${publisherHost}.`,
  );

  return '';
}
function getPublisherCacheKey(articleUrl) {
  try {
    const url = new URL(articleUrl);
    url.hash = '';

    return url.href;
  } catch {
    return '';
  }
}

async function getCachedPublisherImage(articleUrl) {
  const cacheKey = getPublisherCacheKey(articleUrl);

  if (!cacheKey) {
    return '';
  }

  const cached = publisherImageCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    if (cached.promise) {
      return cached.promise;
    }

    return cached.image;
  }

  if (cached) {
    publisherImageCache.delete(cacheKey);
  }

  const imagePromise = fetchPublisherImage(articleUrl)
    .catch(() => '')
    .then((image) => {
      const ttl = image
        ? PUBLISHER_IMAGE_CACHE_SUCCESS_MS
        : PUBLISHER_IMAGE_CACHE_EMPTY_MS;

      publisherImageCache.set(cacheKey, {
        image,
        expiresAt: Date.now() + ttl,
      });

      while (publisherImageCache.size > 500) {
        const oldestKey = publisherImageCache.keys().next().value;
        publisherImageCache.delete(oldestKey);
      }

      return image;
    });

  publisherImageCache.set(cacheKey, {
    promise: imagePromise,
    expiresAt: Number.POSITIVE_INFINITY,
  });

  return imagePromise;
}

async function recoverMissingPublisherImages(primaryData) {
  const articles = getArticleItems(primaryData);

  if (articles.length === 0) {
    return primaryData;
  }

  const candidates = articles
    .map((article, index) => ({
      article,
      index,
      articleUrl: article?.url || article?.link || '',
    }))
    .filter(({ article, articleUrl }) => (
      !getValidImageUrl(article?.image) &&
      Boolean(getPublisherCacheKey(articleUrl))
    ))
    .slice(0, PUBLISHER_MAX_IMAGES_PER_RESPONSE);

  if (candidates.length === 0) {
    return primaryData;
  }

  const updatedArticles = [...articles];
  let recoveredCount = 0;
  let nextCandidate = 0;

  async function worker() {
    while (nextCandidate < candidates.length) {
      const candidate = candidates[nextCandidate];
      nextCandidate += 1;

      const image = await getCachedPublisherImage(
        candidate.articleUrl,
      );

      if (!image) {
        continue;
      }

      updatedArticles[candidate.index] = {
        ...candidate.article,
        image,
      };

      recoveredCount += 1;
    }
  }

  const workerCount = Math.min(
    PUBLISHER_IMAGE_CONCURRENCY,
    candidates.length,
  );

  await Promise.all(
    Array.from({ length: workerCount }, () => worker()),
  );

  if (recoveredCount > 0) {
    console.info(
      `Publisher image recovery completed: ${recoveredCount} images recovered.`,
    );
  }

  return Array.isArray(primaryData?.news)
    ? { ...primaryData, news: updatedArticles }
    : { ...primaryData, articles: updatedArticles };
}

async function fetchWithImageRecovery(fetcher, options) {
  const primaryData = await fetchLocalThenInternational(
    fetcher,
    options,
  );

  try {
    return await recoverMissingPublisherImages(primaryData);
  } catch (error) {
    console.warn(
      'Publisher image recovery could not be completed:',
      error.message,
    );

    return primaryData;
  }
}

async function fetchCurrentsWithImageRecovery(options) {
  return fetchWithImageRecovery(fetchCurrents, options);
}
function mergeProviderResponses(localData, internationalData, limit) {
  const combined = [
    ...getArticleItems(localData),
    ...getArticleItems(internationalData),
  ];

  const seen = new Set();

  const uniqueArticles = combined.filter((article) => {
    const link = String(article?.url || article?.link || '').trim();

    if (!link) return false;

    const key = link.toLowerCase();

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  }).slice(0, limit);

  if (Array.isArray(localData?.news)) {
    return {
      ...localData,
      news: uniqueArticles,
    };
  }

  if (Array.isArray(localData?.articles)) {
    return {
      ...localData,
      articles: uniqueArticles,
    };
  }

  return localData;
}

async function fetchLocalThenInternational(fetcher, options) {
  let localData;
  let localError;

  try {
    localData = await fetcher({
      ...options,
      country: options.country,
    });
  } catch (error) {
    localError = error;

    console.warn(
      'Local news request failed. Trying international news:',
      error.message,
    );
  }

  if (
    localData &&
    getArticleCount(localData) >= options.limit
  ) {
    return localData;
  }

  try {
    const internationalData = await fetcher({
      ...options,
      country: null,
    });

    if (!localData) {
      console.info(
        `International fallback returned ${getArticleCount(internationalData)} articles.`,
      );

      return internationalData;
    }

    const mergedData = mergeProviderResponses(
      localData,
      internationalData,
      options.limit,
    );

    console.info(
      `Language fallback returned ${getArticleCount(mergedData)} articles.`,
    );

    return mergedData;
  } catch (error) {
    console.warn(
      'International language fallback failed:',
      error.message,
    );

    if (localData) {
      return localData;
    }

    if (localError) {
      throw localError;
    }

    throw error;
  }
}

function queueGNewsRequest(fetcher) {
  const queuedRequest = gnewsRequestQueue.then(async () => {
    const wait = Math.max(0, nextGNewsRequestAt - Date.now());

    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }

    nextGNewsRequestAt = Date.now() + GNEWS_MIN_INTERVAL_MS;

    return fetcher();
  });

  gnewsRequestQueue = queuedRequest.catch(() => undefined);

  return queuedRequest;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...options.headers,
      },
      signal: controller.signal,
    });

    let data;

    try {
      data = await response.json();
    } catch {
      throw new Error('The news provider returned an invalid response.');
    }

    if (!response.ok) {
      const error = new Error(
        data.errors?.[0] ||
        data.message ||
        `The news provider returned HTTP ${response.status}.`,
      );

      error.status = response.status;
      throw error;
    }

    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('The news provider request timed out.');
      timeoutError.status = 504;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function getCachedData(cacheKey, fetcher) {
  const cached = responseCache.get(cacheKey);

  if (
    cached &&
    Date.now() - cached.timestamp < (cached.ttl || CACHE_TTL_MS)
  ) {
    return cached.data;
  }

  if (cached) {
    responseCache.delete(cacheKey);
  }

  if (pendingRequests.has(cacheKey)) {
    return pendingRequests.get(cacheKey);
  }

  const requestPromise = (async () => {
    const data = await fetcher();

    if (
      hasArticles(data) ||
      Array.isArray(data?.news) ||
      Array.isArray(data?.articles)
    ) {
      responseCache.set(cacheKey, {
        data,
        timestamp: Date.now(),
        ttl: hasArticles(data) ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS,
      });

      if (responseCache.size > 200) {
        const oldestKey = responseCache.keys().next().value;
        responseCache.delete(oldestKey);
      }
    }

    return data;
  })();

  pendingRequests.set(cacheKey, requestPromise);

  try {
    return await requestPromise;
  } finally {
    pendingRequests.delete(cacheKey);
  }
}

function validateFilters(country, lang) {
  if (!/^[a-z]{2}$/i.test(country) || !/^[a-z]{2}$/i.test(lang)) {
    const error = new Error('Invalid country or language code.');
    error.status = 400;
    throw error;
  }
}

function getLimit(value, fallback, maximum) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed === 0) {
    return fallback;
  }

  return Math.min(
    Math.max(Math.floor(parsed), 1),
    maximum,
  );
}

async function fetchCurrents({
  type,
  topic,
  query,
  country,
  lang,
  limit,
  domainNot,
}) {
  const apiKey = process.env.CURRENTS_API_KEY;

  if (!apiKey) {
    throw new Error('Currents is not configured.');
  }

  const endpoint = type === 'search' ? '/search' : '/latest-news';

  const params = new URLSearchParams({
    language: lang,
    page_size: String(Math.min(limit, 20)),
  });

  if (country) {
    params.set('country', country.toUpperCase());
  }

  if (type === 'search') {
    params.set('keywords', query);
  } else if (topic) {
    params.set('category', topic);
  }

  if (domainNot) {
    params.set('domain_not', domainNot);
  }

  params.sort();

  const url = `${CURRENTS_BASE_URL}${endpoint}?${params.toString()}`;
  const cacheKey = `currents:${url}`;

  return getCachedData(cacheKey, async () => {
    const data = await fetchJson(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });

    if (data.status === 'error' || !Array.isArray(data.news)) {
      throw new Error(
        data.message || 'Currents returned an unexpected response.',
      );
    }

    return data;
  });
}

async function fetchGNews({
  type,
  topic,
  query,
  country,
  lang,
  limit,
}) {
  const apiKey = process.env.GNEWS_API_KEY;

  if (!apiKey) {
    throw new Error('GNews is not configured.');
  }

  const isSearch = type === 'search';
  const endpoint = isSearch ? '/search' : '/top-headlines';

  const params = new URLSearchParams({
    lang: lang.toLowerCase(),
    max: String(Math.min(limit, 10)),
    apikey: apiKey,
  });

  if (country) {
    params.set('country', country.toLowerCase());
  }

  if (isSearch) {
    params.set('q', query);
  } else {
    params.set(
      'category',
      GNEWS_CATEGORIES[topic] || 'general',
    );
  }

  params.sort();

  const url = `${GNEWS_BASE_URL}${endpoint}?${params.toString()}`;
  const cacheKey = `gnews:${url.replace(apiKey, '[key]')}`;

  return getCachedData(
    cacheKey,
    () => queueGNewsRequest(async () => {
      const data = await fetchJson(url);

      if (!Array.isArray(data.articles)) {
        throw new Error('GNews returned an unexpected response.');
      }

      return data;
    }),
  );
}


// Select a publisher's domain from an article URL.
function getPublisherDomain(article) {
  const articleUrl = String(article?.url || article?.link || '').trim();

  if (!articleUrl) return null;

  try {
    return new URL(articleUrl).hostname
      .replace(/^www\./i, '')
      .toLowerCase();
  } catch {
    return null;
  }
}

// Prioritize different publishers while preserving article order.
function selectDiverseArticles(data, limit) {
  const articles = getArticleItems(data);
  const selected = [];
  const seenUrls = new Set();
  const seenDomains = new Set();

  function addArticle(article, prioritizeDomain) {
    const articleUrl = String(article?.url || article?.link || '')
      .trim()
      .toLowerCase();

    if (!articleUrl || seenUrls.has(articleUrl)) return;

    const domain = getPublisherDomain(article);

    if (prioritizeDomain && domain && seenDomains.has(domain)) {
      return;
    }

    seenUrls.add(articleUrl);

    if (domain) {
      seenDomains.add(domain);
    }

    selected.push(article);
  }

  // First pass: prioritize one article per publisher.
  articles.forEach((article) => addArticle(article, true));

  // Second pass: fill remaining spaces with other unique articles.
  if (selected.length < limit) {
    articles.forEach((article) => {
      if (selected.length < limit) {
        addArticle(article, false);
      }
    });
  }

  if (Array.isArray(data?.news)) {
    return { ...data, news: selected.slice(0, limit) };
  }

  return { ...data, articles: selected.slice(0, limit) };
}

// Fetch a larger pool and supplement it when one publisher dominates.
async function fetchDiverseTopStories(options) {
  const poolLimit = 20;

  const initialData = await fetchLocalThenInternational(
    fetchCurrents,
    {
      ...options,
      limit: poolLimit,
    },
  );

  let combinedData = initialData;
  const articles = getArticleItems(initialData);

  const publisherCounts = new Map();

  articles.forEach((article) => {
    const domain = getPublisherDomain(article);

    if (domain) {
      publisherCounts.set(
        domain,
        (publisherCounts.get(domain) || 0) + 1,
      );
    }
  });

  const dominantPublisher = [...publisherCounts.entries()]
    .sort((a, b) => b[1] - a[1])[0];

  if (
    dominantPublisher &&
    dominantPublisher[1] >= Math.max(4, Math.ceil(articles.length * 0.4))
  ) {
    try {
      const supplementalData = await fetchCurrents({
        ...options,
        limit: poolLimit,
        domainNot: dominantPublisher[0],
      });

      combinedData = mergeProviderResponses(
        initialData,
        supplementalData,
        poolLimit * 2,
      );

      console.info(
        `Publisher diversity: supplemented results excluding ${dominantPublisher[0]}.`,
      );
    } catch (error) {
      console.warn(
        'Supplemental publisher request failed:',
        error.message,
      );
    }
  }

  const selectedData = selectDiverseArticles(
    combinedData,
    options.limit,
  );

  try {
    return await recoverMissingPublisherImages(selectedData);
  } catch (error) {
    console.warn(
      'Publisher image recovery could not be completed:',
      error.message,
    );

    return selectedData;
  }
}
async function tryProviders(res, primary, fallback, emptyResponse) {
  let primaryData = null;
  let primaryError = null;
  let fallbackData = null;
  let fallbackError = null;

  try {
    primaryData = await primary();

    if (hasArticles(primaryData)) {
      console.info(
        `News request served by primary provider: ${getArticleCount(primaryData)} articles.`,
      );

      return res.json(primaryData);
    }

    console.warn('Primary provider returned no articles. Trying fallback.');
  } catch (error) {
    primaryError = error;
    console.warn('Primary news provider failed:', error.message);
  }

  try {
    fallbackData = await fallback();

    if (hasArticles(fallbackData)) {
      console.info(
        `News request served by fallback provider: ${getArticleCount(fallbackData)} articles.`,
      );

      return res.json(fallbackData);
    }

    console.warn('Fallback provider also returned no articles.');
  } catch (error) {
    fallbackError = error;
    console.error('Fallback news provider failed:', error.message);
  }

  // A successful empty response is preferable to an error when
  // at least one provider responded successfully.
  if (primaryData) {
    return res.json(primaryData);
  }

  if (fallbackData) {
    return res.json(fallbackData);
  }

  const status =
    primaryError?.status ||
    fallbackError?.status ||
    502;

  return res.status(status).json({
    message: 'News is temporarily unavailable from both providers. Please try again later.',
    details: {
      primaryProvider: primaryError ? 'unavailable' : 'no articles',
      fallbackProvider: fallbackError ? 'unavailable' : 'no articles',
    },
    ...emptyResponse,
  });
}

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Daily News Reader API is running.',
    providers: ['Currents', 'GNews'],
  });
});

// Top Stories: Currents first, GNews as fallback.
app.get('/api/news/top-stories', async (req, res) => {
  const country = String(req.query.country || 'ng').toLowerCase();
  const lang = String(req.query.lang || 'en').toLowerCase();
  const limit = getLimit(req.query.limit, 5, 10);

  try {
    validateFilters(country, lang);

    return await tryProviders(
      res,
      () => fetchDiverseTopStories({
        type: 'top-headlines',
        country,
        lang,
        limit,
      }),
      () => fetchWithImageRecovery(fetchGNews, {
        type: 'top-stories',
        country,
        lang,
        limit,
      }),
      { articles: [] },
    );
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.message || 'Unable to load Top Stories.',
    });
  }
});

// Category headlines and search: Currents first, GNews as fallback.
app.get('/api/news/:type', async (req, res) => {
  const { type } = req.params;

  if (!['top-headlines', 'topic-headlines', 'search'].includes(type)) {
    return res.status(404).json({
      message: 'News endpoint not found.',
    });
  }

  const country = String(req.query.country || 'ng').toLowerCase();
  const lang = String(req.query.lang || 'en').toLowerCase();
  const topic = String(req.query.topic || '').toLowerCase();
  const query = String(req.query.query || '').trim();

  if (type === 'search' && query.length > 200) {
    return res.status(400).json({
      message: 'Search queries cannot exceed 200 characters.',
    });
  }
  const limit = getLimit(req.query.limit, 12, 20);

  if (type === 'search' && !query) {
    return res.status(400).json({
      message: 'A search query is required.',
    });
  }

  if (type === 'topic-headlines' && topic && !ALLOWED_CATEGORIES.has(topic)) {
    return res.status(400).json({
      message: 'The selected news category is not supported.',
    });
  }

  try {
    validateFilters(country, lang);

    const requestType = type === 'search' ? 'search' : 'headlines';

    return await tryProviders(
      res,
      () => fetchCurrentsWithImageRecovery({
        type: requestType,
        topic,
        query,
        country,
        lang,
        limit,
      }),
      () => fetchWithImageRecovery(fetchGNews, {
        type: requestType,
        topic,
        query,
        country,
        lang,
        limit,
      }),
      { news: [] },
    );
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.message || 'Unable to load news.',
    });
  }
});

// Prevent the old local API-key file from being served.
app.get('/js/apiKey.js', (req, res) => {
  res.sendStatus(404);
});

// Serve the existing frontend.
app.use(express.static(__dirname));

app.listen(PORT, () => {
  console.log(`Daily News Reader running on port ${PORT}`);
});










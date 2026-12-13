import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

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

const IMAGE_MAX_OUTPUT_BYTES = 125000;
const IMAGE_MAX_INPUT_BYTES = 8 * 1024 * 1024;
const IMAGE_MAX_REDIRECTS = 3;
const IMAGE_TIMEOUT_MS = 12000;
const IMAGE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const IMAGE_CACHE_MAX_ENTRIES = 100;
const optimizedImageCache = new Map();

const PUBLISHER_TIMEOUT_MS = 5000;
const PUBLISHER_MAX_REDIRECTS = 3;
const PUBLISHER_MAX_HTML_BYTES = 1024 * 1024;
const PUBLISHER_MAX_IMAGES_PER_RESPONSE = 5;
const PUBLISHER_IMAGE_CACHE_SUCCESS_MS = 6 * 60 * 60 * 1000;
const PUBLISHER_IMAGE_CACHE_EMPTY_MS = 30 * 60 * 1000;
const PUBLISHER_IMAGE_CONCURRENCY = 3;

const publisherImageCache = new Map();

const ARTICLE_CONTENT_CACHE_SUCCESS_MS = 30 * 60 * 1000;
const ARTICLE_CONTENT_CACHE_EMPTY_MS = 5 * 60 * 1000;
const ARTICLE_CONTENT_CACHE_MAX_ENTRIES = 100;
const ARTICLE_CONTENT_MAX_CHARACTERS = 30000;

const articleContentCache = new Map();

const translationCache = new Map();
const TRANSLATION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TRANSLATION_CACHE_MAX_ENTRIES = 500;
const TRANSLATION_SOURCE_LANGUAGES = new Set(['en', 'ha', 'ig', 'yo']);
const TRANSLATION_TARGET_LANGUAGES = new Set(['ha', 'ig', 'yo']);

const responseCache = new Map();
const pendingRequests = new Map();

let gnewsRequestQueue = Promise.resolve();
let nextGNewsRequestAt = 0;

app.disable('x-powered-by');
app.use(express.json({ limit: '8kb' }));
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
    if (!/^[23][0-9a-f]{3}:/.test(normalized)) {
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
function extractPublisherArticleText(html) {
  const articleTypes = new Set([
    'article',
    'newsarticle',
    'blogposting',
    'reportagenewsarticle',
    'techarticle',
    'analysisnewsarticle',
    'opinionnewsarticle',
  ]);

  function findArticleBody(value) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const body = findArticleBody(item);
        if (body) return body;
      }

      return '';
    }

    if (!value || typeof value !== 'object') {
      return '';
    }

    const types = Array.isArray(value['@type'])
      ? value['@type']
      : [value['@type']];

    const isArticle = types.some((type) =>
      articleTypes.has(
        String(type || '').toLowerCase().split('/').pop(),
      ),
    );

    if (isArticle && typeof value.articleBody === 'string') {
      return value.articleBody;
    }

    for (const [key, nestedValue] of Object.entries(value)) {
      if (key === 'image') continue;

      const body = findArticleBody(nestedValue);
      if (body) return body;
    }

    return '';
  }

  const scriptTags =
    html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];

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
      const body = findArticleBody(JSON.parse(jsonContent));

      if (body.trim().length > 100) {
        return decodeHtmlEntities(body)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, ARTICLE_CONTENT_MAX_CHARACTERS);
      }
    } catch {
      continue;
    }
  }

  const contentContainer =
    html.match(/<article\b[^>]*>[\s\S]*?<\/article>/i)?.[0] ||
    html.match(/<main\b[^>]*>[\s\S]*?<\/main>/i)?.[0] ||
    '';

  if (!contentContainer) {
    return '';
  }

  const cleanedHtml = contentContainer
    .replace(/<(script|style|noscript|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const paragraphs = cleanedHtml.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];

  const readableParagraphs = paragraphs
    .map((paragraph) =>
      decodeHtmlEntities(
        paragraph
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      ),
    )
    .filter((paragraph) => paragraph.length >= 40);

  const articleText = readableParagraphs.join('\n\n').trim();

  return articleText.length > 100
    ? articleText.slice(0, ARTICLE_CONTENT_MAX_CHARACTERS)
    : '';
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

function getPublisherLanguage(html) {
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0] || '';
  const langAttribute = htmlTag.match(/\blang\s*=\s*["']?([a-z]{2,3}(?:[-_][a-z]{2,4})?)/i)?.[1] || '';
  const locale = getMetaContent(html, 'og:locale');
  return (langAttribute || locale).replace('_', '-').split('-')[0].toLowerCase();
}
async function fetchPublisherArticle(articleUrl) {
  let currentUrl = articleUrl;

  for (
    let redirectCount = 0;
    redirectCount <= PUBLISHER_MAX_REDIRECTS;
    redirectCount += 1
  ) {
    if (!(await isSafePublisherUrl(currentUrl))) {
      return {
        text: '',
        title: '',
        publisherUrl: articleUrl,
        message: 'This publisher link could not be verified safely.',
      };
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

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');

        await response.body?.cancel().catch(() => {});

        if (!location || redirectCount === PUBLISHER_MAX_REDIRECTS) {
          return {
            text: '',
            title: '',
            publisherUrl: currentUrl,
            message: 'The publisher redirected the article too many times.',
          };
        }

        try {
          currentUrl = new URL(location, currentUrl).href;
        } catch {
          return {
            text: '',
            title: '',
            publisherUrl: articleUrl,
            message: 'The publisher returned an invalid redirect.',
          };
        }

        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});

        return {
          text: '',
          title: '',
          publisherUrl: currentUrl,
          message:
            response.status === 401 ||
            response.status === 403 ||
            response.status === 402
              ? 'The publisher restricts access to this article. You can read it on the original website.'
              : 'The publisher could not provide this article right now.',
        };
      }

      const contentType = response.headers.get('content-type') || '';

      if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
        await response.body?.cancel().catch(() => {});

        return {
          text: '',
          title: '',
          publisherUrl: currentUrl,
          message: 'The publisher did not provide a readable article page.',
        };
      }

      const html = await readLimitedHtml(response);

      if (!html) {
        return {
          text: '',
          title: '',
          publisherUrl: currentUrl,
          message: 'The article page was too large or could not be read.',
        };
      }

      const text = extractPublisherArticleText(html);
      const title =
        getMetaContent(html, 'og:title') ||
        getMetaContent(html, 'twitter:title') ||
        '';
      const language = getPublisherLanguage(html);

      if (!text) {
        return {
          text: '',
          title,
          language,
          publisherUrl: currentUrl,
          message:
            'The full article text is not available to retrieve. It may be protected, paywalled, or formatted in a way this reader cannot extract.',
        };
      }

      return {
        text,
        title,
        language,
        publisherUrl: currentUrl,
        message: '',
      };
    } catch {
      return {
        text: '',
        title: '',
        publisherUrl: currentUrl,
        message: 'The publisher could not be reached. Please try its original website.',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    text: '',
    title: '',
    publisherUrl: articleUrl,
    message: 'The publisher redirected the article too many times.',
  };
}
async function getCachedPublisherArticle(articleUrl) {
  const cacheKey = getPublisherCacheKey(articleUrl);

  if (!cacheKey) {
    return {
      text: '',
      title: '',
      publisherUrl: articleUrl,
      message: 'Invalid publisher URL.',
    };
  }

  const cached = articleContentCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.promise || cached.article;
  }

  if (cached) {
    articleContentCache.delete(cacheKey);
  }

  const articlePromise = fetchPublisherArticle(articleUrl)
    .catch(() => ({
      text: '',
      title: '',
      publisherUrl: articleUrl,
      message: 'The publisher could not be reached. Please try its original website.',
    }))
    .then((article) => {
      const ttl = article.text
        ? ARTICLE_CONTENT_CACHE_SUCCESS_MS
        : ARTICLE_CONTENT_CACHE_EMPTY_MS;

      articleContentCache.set(cacheKey, {
        article,
        expiresAt: Date.now() + ttl,
      });

      while (articleContentCache.size > ARTICLE_CONTENT_CACHE_MAX_ENTRIES) {
        const oldestKey = articleContentCache.keys().next().value;
        articleContentCache.delete(oldestKey);
      }

      return article;
    });

  articleContentCache.set(cacheKey, {
    promise: articlePromise,
    expiresAt: Date.now() + PUBLISHER_TIMEOUT_MS + 1000,
  });

  return articlePromise;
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
  const primaryData = await fetchForSelectedCountry(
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
function mergeProviderResponses(localData, internationalData) {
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
  });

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

async function fetchForSelectedCountry(fetcher, options) {
  // Keep the selected country and language together.
  // Never silently replace missing local results with worldwide news.
  return fetcher(options);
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
  const publisherGroups = new Map();
  const seenUrls = new Set();

  articles.forEach((article, index) => {
    const articleUrl = String(article?.url || article?.link || '')
      .trim()
      .toLowerCase();

    if (!articleUrl || seenUrls.has(articleUrl)) {
      return;
    }

    seenUrls.add(articleUrl);

    const domain = getPublisherDomain(article);
    const groupKey = domain || `unknown-publisher-${index}`;

    if (!publisherGroups.has(groupKey)) {
      publisherGroups.set(groupKey, []);
    }

    publisherGroups.get(groupKey).push(article);
  });

  const selected = [];
  const groups = [...publisherGroups.values()];
  let round = 0;

  // Select articles in rounds so publishers receive fair representation.
  while (selected.length < limit) {
    let addedThisRound = false;

    groups.forEach((group) => {
      if (selected.length >= limit) {
        return;
      }

      if (group[round]) {
        selected.push(group[round]);
        addedThisRound = true;
      }
    });

    if (!addedThisRound) {
      break;
    }

    round += 1;
  }

  if (Array.isArray(data?.news)) {
    return { ...data, news: selected };
  }

  return { ...data, articles: selected };
}

// Fetch a larger pool and supplement it when one publisher dominates.
async function fetchDiverseNewsWithImageRecovery(fetcher, options, poolLimit) {
  const poolData = await fetchForSelectedCountry(fetcher, {
    ...options,
    limit: Math.max(options.limit, poolLimit),
  });

  let combinedData = poolData;

  if (fetcher === fetchCurrents) {
    const articles = getArticleItems(poolData);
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

        const supplementalArticles = getArticleItems(supplementalData);
        const supplementalPublishers = new Map();

        supplementalArticles.forEach((article) => {
          const domain = getPublisherDomain(article);

          if (domain) {
            supplementalPublishers.set(
              domain,
              (supplementalPublishers.get(domain) || 0) + 1,
            );
          }
        });

        console.info(
          `[DIVERSITY DEBUG] Excluded: ${dominantPublisher[0]}`,
        );
        console.info(
          `[DIVERSITY DEBUG] Supplemental articles: ${supplementalArticles.length}`,
        );
        console.info(
          '[DIVERSITY DEBUG] Supplemental publishers:',
          Object.fromEntries(supplementalPublishers),
        );

        combinedData = mergeProviderResponses(
          poolData,
          supplementalData,
        );

        console.info(
          `[DIVERSITY DEBUG] Combined unique articles: ${getArticleCount(combinedData)}`,
        );

        console.info(
          `Category publisher diversity: supplemented results excluding ${dominantPublisher[0]}.`,
        );
      } catch (error) {
        console.warn(
          'Category publisher diversity request failed:',
          error.message,
        );
      }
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
async function fetchDiverseTopStories(options) {
  const poolLimit = 20;

  const initialData = await fetchForSelectedCountry(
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

      combinedData = mergeProviderResponses(initialData, supplementalData);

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

// Translate article text through Naija Speech.
app.post('/api/article', async (req, res) => {
  const articleUrl =
    typeof req.body?.url === 'string'
      ? req.body.url.trim()
      : '';

  if (!articleUrl || articleUrl.length > 2048) {
    return res.status(400).json({
      text: '',
      title: '',
      publisherUrl: '',
      message: 'A valid article URL is required.',
    });
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(articleUrl);
  } catch {
    return res.status(400).json({
      text: '',
      title: '',
      publisherUrl: '',
      message: 'The article URL is invalid.',
    });
  }

  if (!(await isSafePublisherUrl(parsedUrl.href))) {
    return res.status(400).json({
      text: '',
      title: '',
      publisherUrl: '',
      message: 'This publisher link could not be verified safely.',
    });
  }

  try {
    const article = await getCachedPublisherArticle(parsedUrl.href);

    if (article.text && article.text.trim()) {
      return res.json({
        ...article,
        isSummaryFallback: false,
      });
    }

    const cleanInputText = (value, maxLength) => {
      if (typeof value !== 'string') {
        return '';
      }

      return decodeHtmlEntities(value)
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLength);
    };

    const suppliedTitle = cleanInputText(req.body?.title, 300);
    const suppliedSnippet = cleanInputText(req.body?.snippet, 1000);
    const fallbackTitle = suppliedTitle || article.title || '';

    const fallbackParts = [];

    if (fallbackTitle) {
      fallbackParts.push(`Headline: ${fallbackTitle}`);
    }

    if (suppliedSnippet) {
      fallbackParts.push(`Summary: ${suppliedSnippet}`);
    }

    if (fallbackParts.length) {
      return res.json({
        ...article,
        title: fallbackTitle,
        text: fallbackParts.join('\n\n'),
        isSummaryFallback: true,
        message: 'The publisher did not make the full article text available. Only the headline and summary are available here.',
      });
    }

    return res.json({
      ...article,
      isSummaryFallback: false,
    });
  } catch {
    return res.status(502).json({
      text: '',
      title: '',
      publisherUrl: parsedUrl.href,
      message: 'The publisher could not be reached. Please try its original website.',
    });
  }
});

// Translate article text using Naija Speech.
app.post('/api/translate', async (req, res) => {
  const { text, source, target } = req.body || {};

  if (typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({
      message: 'Please provide text to translate.',
    });
  }

  const cleanText = text.trim();

  if (cleanText.length > 2000) {
    return res.status(400).json({
      message: 'Text cannot exceed 2,000 characters.',
    });
  }

  if (
    typeof source !== 'string' ||
    typeof target !== 'string' ||
    !TRANSLATION_SOURCE_LANGUAGES.has(source) ||
    !TRANSLATION_TARGET_LANGUAGES.has(target)
  ) {
    return res.status(400).json({
      message: 'The selected translation language is not supported.',
    });
  }

  if (source === target) {
    return res.status(400).json({
      message: 'Choose a different target language.',
    });
  }


  const cacheKey = JSON.stringify([source, target, cleanText]);
  const cached = translationCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return res.json({
      translation: cached.translation,
      source,
      target,
      cached: true,
    });
  }

  if (cached) {
    translationCache.delete(cacheKey);
  }

  const cacheTranslation = (translation) => {
    if (translationCache.size >= TRANSLATION_CACHE_MAX_ENTRIES) {
      const oldestKey = translationCache.keys().next().value;
      if (oldestKey) translationCache.delete(oldestKey);
    }

    translationCache.set(cacheKey, {
      translation,
      expiresAt: Date.now() + TRANSLATION_CACHE_TTL_MS,
    });
  };

  try {
    let translation = '';

    const apiKey = process.env.NAIJA_SPEECH_API_KEY;

    if (!apiKey) {
      return res.status(503).json({
        message: 'Hausa, Igbo, and Yoruba translation is not configured on the server.',
      });
    }

    const response = await fetch(
      'https://asr.naijallm.com/v1/translations',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: cleanText,
          source,
          target,
        }),
        signal: AbortSignal.timeout(20000),
      },
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error(
        'Naija Speech translation request failed:',
        response.status,
      );

      if (response.status === 429) {
        return res.status(429).json({
          message: 'Translation limit reached. Please wait and try again.',
        });
      }

      if (response.status === 401 || response.status === 403) {
        return res.status(502).json({
          message: 'The translation service could not authenticate the request.',
        });
      }

      return res.status(502).json({
        message: 'The translation service is temporarily unavailable.',
      });
    }

    if (typeof data.text !== 'string' || !data.text.trim()) {
      return res.status(502).json({
        message: 'The translation service returned an invalid response.',
      });
    }

    translation = data.text.trim();

    cacheTranslation(translation);

    return res.json({
      translation,
      source,
      target,
      cached: false,
    });
  } catch (error) {
    console.error('Translation request error:', error.name);

    return res.status(502).json({
      message: error.name === 'TimeoutError'
        ? 'The translation service took too long to respond.'
        : 'Unable to complete the translation. Please try again.',
    });
  }
});

// Optimized image cache and image-processing endpoint.
function getCachedOptimizedImage(key) {
  const entry = optimizedImageCache.get(key);

  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    optimizedImageCache.delete(key);
    return null;
  }

  // Refresh insertion order for simple LRU behavior.
  optimizedImageCache.delete(key);
  optimizedImageCache.set(key, entry);

  return entry.buffer;
}

function cacheOptimizedImage(key, buffer) {
  optimizedImageCache.delete(key);

  while (optimizedImageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = optimizedImageCache.keys().next().value;
    optimizedImageCache.delete(oldestKey);
  }

  optimizedImageCache.set(key, {
    buffer,
    expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
  });
}

async function downloadPublisherImage(value) {
  let currentUrl = value;

  for (let redirectCount = 0; redirectCount <= IMAGE_MAX_REDIRECTS; redirectCount += 1) {
    if (!await isSafePublisherUrl(currentUrl)) {
      throw new Error('Image URL failed the safety check.');
    }

    let response;

    response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg',
          'User-Agent': 'DailyNewsReader/1.0',
        },
      });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});

      if (!location || redirectCount === IMAGE_MAX_REDIRECTS) {
        throw new Error('Image redirect limit exceeded.');
      }

      currentUrl = new URL(location, currentUrl).href;
      continue;
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error('Publisher image could not be downloaded.');
    }

    const contentType = (
      response.headers.get('content-type') || ''
    ).split(';')[0].trim().toLowerCase();

    const allowedTypes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/avif',
    ]);

    if (!allowedTypes.has(contentType)) {
      await response.body.cancel().catch(() => {});
      throw new Error('Unsupported image format.');
    }

    const declaredLength = Number(
      response.headers.get('content-length') || 0,
    );

    if (declaredLength > IMAGE_MAX_INPUT_BYTES) {
      await response.body.cancel().catch(() => {});
      throw new Error('Source image exceeds the input size limit.');
    }

    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value: chunk } = await reader.read();

        if (done) break;

        totalBytes += chunk.byteLength;

        if (totalBytes > IMAGE_MAX_INPUT_BYTES) {
          await reader.cancel();
          throw new Error('Source image exceeds the input size limit.');
        }

        chunks.push(Buffer.from(chunk));
      }
    } finally {
      reader.releaseLock();
    }

    if (totalBytes === 0) {
      throw new Error('Publisher returned an empty image.');
    }

    return Buffer.concat(chunks, totalBytes);
  }

  throw new Error('Image download failed.');
}

async function optimizePublisherImage(input) {
  const dimensions = [
    1200,
    1000,
    850,
    700,
    560,
    450,
    360,
  ];

  const qualities = [80, 60, 40];

  for (const width of dimensions) {
    for (const quality of qualities) {
      const output = await sharp(input, {
        limitInputPixels: 40000000,
        failOn: 'error',
      })
        .rotate()
        .resize({
          width,
          height: width,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({
          quality,
          effort: 4,
        })
        .toBuffer();

      if (output.length <= IMAGE_MAX_OUTPUT_BYTES) {
        return output;
      }
    }
  }

  throw new Error('Image could not be reduced to the required size.');
}
app.get('/api/image', async (req, res) => {
  const sourceUrl = String(req.query.url || '').trim();

  if (
    !sourceUrl ||
    sourceUrl.length > 4096 ||
    !getValidImageUrl(sourceUrl)
  ) {
    return res.status(400).json({
      message: 'A valid image URL is required.',
    });
  }

  const cacheKey = createHash('sha256')
    .update(sourceUrl)
    .digest('hex');

  const cachedImage = getCachedOptimizedImage(cacheKey);

  if (cachedImage) {
    res.set({
      'Content-Type': 'image/webp',
      'Content-Length': String(cachedImage.length),
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });

    return res.send(cachedImage);
  }

  try {
    const originalImage = await downloadPublisherImage(sourceUrl);
    const optimizedImage = await optimizePublisherImage(originalImage);

    if (optimizedImage.length > IMAGE_MAX_OUTPUT_BYTES) {
      throw new Error('Optimized image exceeded the output size limit.');
    }

    cacheOptimizedImage(cacheKey, optimizedImage);

    res.set({
      'Content-Type': 'image/webp',
      'Content-Length': String(optimizedImage.length),
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });

    return res.send(optimizedImage);
  } catch (error) {
    console.warn('Image optimization failed:', error.message);

    return res.status(502).json({
      message: 'This image could not be optimized.',
    });
  }
});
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
  () => requestType === 'search'
    ? fetchCurrentsWithImageRecovery({
        type: requestType,
        topic,
        query,
        country,
        lang,
        limit,
      })
    : fetchDiverseNewsWithImageRecovery(fetchCurrents, {
        type: requestType,
        topic,
        query,
        country,
        lang,
        limit,
      }, 20),
  () => requestType === 'search'
    ? fetchWithImageRecovery(fetchGNews, {
        type: requestType,
        topic,
        query,
        country,
        lang,
        limit,
      })
    : fetchDiverseNewsWithImageRecovery(fetchGNews, {
        type: requestType,
        topic,
        query,
        country,
        lang,
        limit,
      }, 10),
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

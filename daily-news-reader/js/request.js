/**
 * Shared request code for both RapidAPI services.
 */

import { RAPIDAPI_KEY } from './apiKey.js';

const STATUS_MESSAGES = Object.freeze({
  401: 'The API key was not accepted. Check the key in js/apiKey.js.',
  403: 'This API key is not subscribed to the news service.',
  429: 'The free request limit has been reached. Please try again later.',
});

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Builds a URL from a base address, a path and a set of query parameters.
 * Parameters that are undefined or empty are left out.
 */
export function buildUrl(baseUrl, path, params = {}) {
  const url = new URL(path, baseUrl);

  Object.entries(params).forEach(([name, value]) => {
    if (value !== undefined && value !== '') {
      url.searchParams.set(name, value);
    }
  });

  return url.href;
}

/**
 * Sends a GET request with the RapidAPI headers and returns the parsed JSON.
 * Network, status and parsing failures are reported as ApiError.
 * An aborted request is rethrown unchanged so callers can ignore it.
 */
export async function fetchJson(url, host, signal) {
  let response;

  try {
    response = await fetch(url, {
      signal,
      headers: {
        'x-rapidapi-key': RAPIDAPI_KEY,
        'x-rapidapi-host': host,
      },
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw error;
    }
    throw new ApiError('The news service could not be reached. Check your connection.');
  }

  if (!response.ok) {
    const message = STATUS_MESSAGES[response.status]
      ?? 'The news service returned an error. Please try again.';
    throw new ApiError(message, response.status);
  }

  try {
    return await response.json();
  } catch {
    throw new ApiError('The news service sent a response that could not be read.', response.status);
  }
}

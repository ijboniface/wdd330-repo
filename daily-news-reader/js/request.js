/**
 * Shared request helpers for the Daily News Reader backend.
 */

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function buildUrl(path, params = {}) {
  const url = new URL(path, window.location.origin);

  Object.entries(params).forEach(([name, value]) => {
    if (value !== undefined && value !== '') {
      url.searchParams.set(name, value);
    }
  });

  return `${url.pathname}${url.search}`;
}

export async function fetchJson(url, signal) {
  let response;

  try {
    response = await fetch(url, {
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw error;
    }

    throw new ApiError(
      'The news service could not be reached. Check your connection.',
    );
  }

  if (!response.ok) {
    const messages = {
      401: 'The news service rejected the request.',
      403: 'The news service subscription does not allow this request.',
      429: 'The news service request limit has been reached. Please try again later.',
    };

    let message = messages[response.status]
      ?? 'The news service returned an error. Please try again.';

    try {
      const data = await response.json();

      if (data.message) {
        message = data.message;
      }
    } catch {
      // Keep the default message when the error response is not JSON.
    }

    throw new ApiError(message, response.status);
  }

  try {
    return await response.json();
  } catch {
    throw new ApiError(
      'The news service sent a response that could not be read.',
      response.status,
    );
  }
}

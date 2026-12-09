/**
 * Hash-based router. The address bar is the single source of truth, so the
 * browser's back and forward buttons move between views.
 *
 *   #/                 home view, last topic
 *   #/topic/<id>       home view, chosen topic
 *   #/search/<word>    search results
 *   #/saved            saved articles
 */

function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodePart);
  const [view, value = ''] = parts;

  if (view === 'saved') {
    return { name: 'saved' };
  }
  if (view === 'search' && value) {
    return { name: 'search', query: value };
  }
  return { name: 'home', topicId: view === 'topic' ? value : '' };
}

export class Router {
  constructor(onChange) {
    this.onChange = onChange;
  }

  start() {
    window.addEventListener('hashchange', () => this.#notify());
    this.#notify();
  }

  navigate(path) {
    const target = `#${path}`;

    if (window.location.hash === target) {
      this.#notify();
    } else {
      window.location.hash = target;
    }
  }

  #notify() {
    this.onChange(parseRoute(window.location.hash));
  }
}
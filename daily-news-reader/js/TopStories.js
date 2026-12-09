/**
 * Renders the Today's Headlines strip from the second news source.
 */

import { createArticleLink, createMeta } from './elements.js';
import { createElement } from './utils.js';

export class TopStories {
  constructor({ section, list }) {
    this.section = section;
    this.list = list;
  }

  setVisible(visible) {
    this.section.hidden = !visible;
  }

  showLoading(count) {
    const placeholders = Array.from({ length: count }, () => {
      const item = createElement('li', {
        className: 'top-story',
        attrs: { 'aria-hidden': 'true' },
      });

      item.append(
        createElement('span', { className: 'skeleton skeleton--line' }),
        createElement('span', { className: 'skeleton skeleton--line skeleton--short' }),
      );
      return item;
    });

    this.list.setAttribute('aria-busy', 'true');
    this.list.replaceChildren(...placeholders);
  }

  show(stories) {
    if (stories.length === 0) {
      this.showUnavailable();
      return;
    }

    const items = stories.map(({ title, link, source, publishedAt }) => {
      const item = createElement('li', { className: 'top-story' });
      item.append(
        createArticleLink({ title, link, className: 'top-story__link' }),
        createMeta({ source, publishedAt }),
      );
      return item;
    });

    this.list.setAttribute('aria-busy', 'false');
    this.list.replaceChildren(...items);
  }

  showUnavailable() {
    const item = createElement('li', {
      className: 'top-story top-story--note',
      text: 'Today’s headlines are not available right now.',
    });

    this.list.setAttribute('aria-busy', 'false');
    this.list.replaceChildren(item);
  }
}
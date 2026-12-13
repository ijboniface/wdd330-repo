/**
 * Renders the Today's Headlines strip from the second news source.
 */

import { createArticleLink, createMedia, createMeta } from './elements.js';
import { createElement } from './utils.js';


export class TopStories {
  constructor({ section, list, onOpenArticle }) {
    this.section = section;
    this.list = list;
    this.onOpenArticle = onOpenArticle;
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

      const main = createElement('div', {
        className: 'top-story__main',
      });

      main.append(
        createElement('span', {
          className: 'skeleton skeleton--media top-story__media',
        }),
        createElement('span', {
          className: 'skeleton skeleton--top-story-title',
        }),
      );

      const meta = createElement('div', {
        className: 'meta',
      });

      meta.append(
        createElement('span', {
          className: 'skeleton skeleton--line skeleton--top-meta-source',
        }),
        createElement('span', {
          className: 'skeleton skeleton--line skeleton--top-meta-date',
        }),
      );

      item.append(main, meta);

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

    const items = stories.map((story) => {
      const { title, link, source, publishedAt, image } = story;
      const item = createElement('li', { className: 'top-story' });

      const articleLink = createArticleLink({
        title,
        link,
        className: 'top-story__link',
        article: story,
        onOpen: this.onOpenArticle,
      });

      const main = createElement('div', {
        className: 'top-story__main',
      });

      const isFirstStory = stories.indexOf(story) === 0;

      const media = createMedia({
        image,
        source,
        className: 'top-story__media',
        loading: isFirstStory ? 'eager' : 'lazy',
        fetchPriority: isFirstStory ? 'high' : 'auto',
      });

      main.append(media, articleLink);

      item.append(
        main,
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
      text: "Today's headlines are not available right now.",
    });

    this.list.setAttribute('aria-busy', 'false');
    this.list.replaceChildren(item);
  }
}
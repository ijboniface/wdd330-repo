/**
 * Builds the topic buttons and keeps track of the active topic.
 */

import { createElement } from './utils.js';

export class TopicNav {
  constructor(container, topics, onSelect) {
    this.container = container;
    this.topics = topics;
    this.onSelect = onSelect;
    this.buttons = new Map();
  }

  render(activeId) {
    const items = this.topics.map((topic) => {
      const item = createElement('li');
      const button = createElement('button', {
        className: 'topic-nav__button',
        text: topic.label,
        attrs: { type: 'button' },
      });

      button.addEventListener('click', () => this.onSelect(topic));
      this.buttons.set(topic.id, button);
      item.append(button);
      return item;
    });

    this.container.replaceChildren(...items);
    this.setActive(activeId);
  }

  setActive(activeId) {
    this.buttons.forEach((button, id) => {
      button.setAttribute('aria-pressed', String(id === activeId));
    });
  }
}

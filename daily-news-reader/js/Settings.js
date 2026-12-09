/**
 * Country and language selector. Both choices are passed to the APIs.
 */

import { COUNTRIES, LANGUAGES } from './config.js';
import { createElement } from './utils.js';

export class Settings {
  constructor({ countrySelect, languageSelect, values, onChange }) {
    this.countrySelect = countrySelect;
    this.languageSelect = languageSelect;
    this.values = values;
    this.onChange = onChange;
  }

  render() {
    this.#fill(this.countrySelect, COUNTRIES, this.values.country);
    this.#fill(this.languageSelect, LANGUAGES, this.values.lang);

    [this.countrySelect, this.languageSelect].forEach((select) => {
      select.addEventListener('change', () => {
        this.onChange({
          country: this.countrySelect.value,
          lang: this.languageSelect.value,
        });
      });
    });
  }

  #fill(select, options, selected) {
    const items = options.map(({ code, name }) => createElement('option', {
      text: name,
      attrs: { value: code },
    }));

    select.replaceChildren(...items);
    select.value = selected;
  }
}
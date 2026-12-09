/**
 * Handles the search form: checks the input and reports valid searches.
 */

export class SearchBar {
  constructor({ form, input, clearButton, errorElement, onSearch, onClear }) {
    this.input = input;
    this.clearButton = clearButton;
    this.errorElement = errorElement;
    this.onSearch = onSearch;
    this.onClear = onClear;

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#submit();
    });
    input.addEventListener('input', () => {
      this.clearButton.hidden = this.input.value === '';
    });
    clearButton.addEventListener('click', () => {
      this.setQuery('');
      this.#hideError();
      this.onClear();
      this.input.focus();
    });
  }

  /** Shows a query in the input, for example when the back button is used. */
  setQuery(value) {
    this.input.value = value;
    this.clearButton.hidden = value === '';
    this.#hideError();
  }

  #submit() {
    const query = this.input.value.replace(/\s+/g, ' ').trim();

    if (!query) {
      this.errorElement.textContent = 'Enter a word or phrase to search.';
      this.errorElement.hidden = false;
      this.input.focus();
      return;
    }

    this.#hideError();
    this.onSearch(query);
  }

  #hideError() {
    this.errorElement.textContent = '';
    this.errorElement.hidden = true;
  }
}
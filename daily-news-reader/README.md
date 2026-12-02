# Daily News Reader

A single page news reader that combines Real-Time News Data and Google News API (both on RapidAPI). Plain HTML, CSS and JavaScript modules, with no framework.

## Setup

1. Copy `js/apiKey.example.js` to `js/apiKey.js` and paste your RapidAPI key into it. `apiKey.js` is listed in `.gitignore`.
2. Serve the folder over HTTP (ES modules do not load from `file://`), for example with the Live Server extension in VS Code.
3. Install the linter with `npm install`, then check the code with `npm run lint`.

## Structure

| Path | Purpose |
| --- | --- |
| `index.html` | Page structure |
| `styles.css`, `animations.css` | Layout, colour and motion |
| `topics.json` | Topic buttons and the code each API expects |
| `js/config.js` | API hosts, endpoints and defaults |
| `js/request.js` | Shared fetch wrapper and error type |
| `js/newsApi.js`, `js/topStoriesApi.js` | One module per API |
| `js/normalize.js` | Converts both response formats to one article object |
| `js/ArticleCard.js`, `js/ArticleList.js`, `js/TopicNav.js` | Interface classes |
| `js/main.js` | Entry point |

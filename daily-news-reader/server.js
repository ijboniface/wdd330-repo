import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const PORT = process.env.PORT || 3000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const API_BASE_URL = 'https://real-time-news-data.p.rapidapi.com';
const API_HOST = 'real-time-news-data.p.rapidapi.com';

const ENDPOINTS = {
  'top-headlines': '/top-headlines',
  'topic-headlines': '/topic-headlines',
  search: '/search',
};

app.disable('x-powered-by');

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Daily News Reader API is running.' });
});

app.get('/api/news/:type', async (req, res) => {
  const endpoint = ENDPOINTS[req.params.type];

  if (!endpoint) {
    return res.status(404).json({ message: 'News endpoint not found.' });
  }

  const apiKey = process.env.RAPIDAPI_KEY;

  if (!apiKey) {
    console.error('RAPIDAPI_KEY is not configured.');
    return res.status(500).json({
      message: 'The news service is not properly configured.',
    });
  }

  const { topic, query } = req.query;

  if (req.params.type === 'topic-headlines' && !topic) {
    return res.status(400).json({ message: 'A news topic is required.' });
  }

  if (req.params.type === 'search' && !query) {
    return res.status(400).json({ message: 'A search query is required.' });
  }

  const params = new URLSearchParams({
    country: String(req.query.country || 'NG'),
    lang: String(req.query.lang || 'en'),
    limit: String(Math.min(Math.max(Number(req.query.limit) || 12, 1), 50)),
  });

  if (topic) params.set('topic', String(topic));
  if (query) params.set('query', String(query));

  try {
    const response = await fetch(
      `${API_BASE_URL}${endpoint}?${params.toString()}`,
      {
        headers: {
          'x-rapidapi-key': apiKey,
          'x-rapidapi-host': API_HOST,
        },
      },
    );

    const data = await response.json();

    return res.status(response.status).json(data);
  } catch (error) {
    console.error('News API request failed:', error);

    return res.status(502).json({
      message: 'The news service could not be reached. Please try again.',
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

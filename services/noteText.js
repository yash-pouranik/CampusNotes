'use strict';
// Each PDF is fetched from Cloudinary once per process, not on every page view.
const axios = require('axios');
const pdf = require('pdf-parse');
const { readableUrl } = require('./fileAccess');

const cache = new Map();

function noteText(note) {
  const key = note.fileUrl;
  if (!cache.has(key)) {
    const text = (async () => {
      const response = await axios.get(readableUrl(key), { responseType: 'arraybuffer', timeout: 20000 });
      return (await pdf(response.data)).text.trim().substring(0, 12000);
    })();
    // Failed reads are retried on the next request.
    text.catch(() => cache.delete(key));
    cache.set(key, text);
  }
  return cache.get(key);
}

module.exports = { noteText };

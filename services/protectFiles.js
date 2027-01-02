'use strict';
// Shared by scripts/protect-files.js and the dashboard page.
const { parseAsset, moveAsset, moveNoteFile } = require('./fileAccess');

const urlOfType = type => ({ $regex: `^https://res\\.cloudinary\\.com/[^/]+/(raw|image)/${type}/` });

async function pendingFiles(Note, { rollback = false } = {}) {
  // Rollback also picks up moves that stopped before the new URL was saved.
  const filter = rollback
    ? { $or: [{ fileUrl: urlOfType('authenticated') }, { fileMoveTo: 'authenticated', fileUrl: urlOfType('upload') }] }
    : { fileUrl: urlOfType('upload') };
  const notes = await Note.find(filter).select('title fileUrl').lean();
  return [...new Map(notes.map(n => [n.fileUrl, { url: n.fileUrl, title: n.title }])).values()];
}

async function moveFiles(Note, files, { rollback = false, limit = Infinity, api } = {}) {
  const from = rollback ? 'authenticated' : 'upload';
  const to = rollback ? 'upload' : 'authenticated';
  const results = [];
  for (const { url, title } of files.slice(0, limit)) {
    try {
      let current = url;
      // Finish a half-done move first so there is a consistent state to reverse.
      if (parseAsset(url).type === to) {
        current = await moveAsset(url, from, { api });
        await Note.updateMany({ fileUrl: url }, { $set: { fileUrl: current } });
      }
      const next = await moveNoteFile(Note, current, to, { api });
      results.push({ ok: true, title, old: url, next });
    } catch (err) {
      results.push({ ok: false, title, old: url, error: err.message || err.error?.message || 'unknown error' });
    }
  }
  return results;
}

module.exports = { pendingFiles, moveFiles };

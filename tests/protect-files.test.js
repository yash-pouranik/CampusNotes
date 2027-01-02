'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.CLOUD1_NAME = 'demo'; process.env.CLOUD1_KEY = 'key'; process.env.CLOUD1_SECRET = 'secret';
const { moveFiles } = require('../services/protectFiles');

const url = n => `https://res.cloudinary.com/demo/raw/upload/v1/campusNotes/${n}.pdf`;

test('moveFiles respects the limit and reports each file', async () => {
  const saved = [];
  const Note = { updateMany: async (filter, update) => saved.push(update) };
  const api = { uploader: { rename: async id => { if (id.endsWith('b.pdf')) throw new Error('nope'); return { version: 2 }; } },
    api: { resource: async () => { throw new Error('missing'); } } };
  const files = ['a', 'b', 'c'].map(n => ({ url: url(n), title: n }));
  const results = await moveFiles(Note, files, { limit: 2, api });
  assert.deepEqual(results.map(r => [r.title, r.ok]), [['a', true], ['b', false]]);
  assert.equal(results[0].next, url('a').replace('/upload/v1/', '/authenticated/v2/'));
  assert.equal(results[1].error, 'nope');
});

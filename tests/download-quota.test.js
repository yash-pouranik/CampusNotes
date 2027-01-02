'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { allowFile, takeReturnTo } = require('../services/downloadQuota');

// Behaves like the MongoDB upsert: a full document does not match, so insert collides.
function fakeModel() {
  const docs = new Map();
  return {
    async updateOne(filter, update) {
      const noteId = update.$addToSet.notes;
      const max = Number(Object.keys(filter.$or[1])[0].split('.')[1]) + 1;
      const notes = docs.get(filter._id) || new Set();
      if (!notes.has(noteId) && notes.size >= max) throw Object.assign(new Error('dup'), { code: 11000 });
      docs.set(filter._id, notes.add(noteId));
    },
  };
}
const visitor = (id, ip = '1.1.1.1') => ({ cookies: { downloaderId: id }, headers: { 'cf-connecting-ip': ip }, socket: {} });

test('three different notes a day without login, repeats are free', async () => {
  const model = fakeModel();
  const req = visitor('v1');
  for (const id of ['a', 'b', 'c', 'a']) assert.equal(await allowFile(req, id, { model }), true);
  assert.equal(await allowFile(req, 'd', { model }), false);
});

test('clearing cookies still runs into the IP limit', async () => {
  const model = fakeModel();
  let allowed = 0;
  for (let i = 0; i < 40; i++) if (await allowFile(visitor('v' + i), 'n' + i, { model })) allowed++;
  assert.equal(allowed, 30);
});

test('logged-in users get more, staff are not limited', async () => {
  const model = fakeModel();
  const user = { user: { _id: 'u1', roles: {} }, cookies: {}, headers: {}, socket: {} };
  let allowed = 0;
  for (let i = 0; i < 25; i++) if (await allowFile(user, 'n' + i, { model })) allowed++;
  assert.equal(allowed, 20);
  assert.equal(await allowFile({ ...user, user: { _id: 'd', roles: { isDev: true } } }, 'z', { model }), true);
});

test('downloads continue if the quota store fails', async () => {
  const model = { updateOne: async () => { throw new Error('down'); } };
  assert.equal(await allowFile(visitor('v'), 'a', { model }), true);
});

test('only note pages are accepted as a return address', () => {
  const res = { clearCookie() {} };
  assert.equal(takeReturnTo({ cookies: { returnTo: '/notes/abc-1' } }, res), '/notes/abc-1');
  for (const bad of ['https://evil.test', '//evil.test', '/notes/a/../../x']) assert.equal(takeReturnTo({ cookies: { returnTo: bad } }, res), null);
});

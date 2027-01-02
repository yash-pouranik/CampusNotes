'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.SECRET = 'test-secret';
process.env.CLOUD1_NAME = 'demo'; process.env.CLOUD1_KEY = 'key'; process.env.CLOUD1_SECRET = 'secret';
const f = require('../services/fileAccess');

const open = 'https://res.cloudinary.com/demo/raw/upload/v12/campusNotes/a%20b.pdf';
const closed = open.replace('/upload/', '/authenticated/');

test('page token is tied to note, visitor and time', () => {
  const t = f.issueToken('n1', 'v1', 1000);
  assert.equal(f.validToken(t, 'n1', 'v1', 2000), true);
  assert.equal(f.validToken(t, 'n2', 'v1', 2000), false);
  assert.equal(f.validToken(t, 'n1', 'v2', 2000), false);
  assert.equal(f.validToken(t, 'n1', 'v1', 1000 + 11 * 60 * 1000), false);
  assert.equal(f.validToken(undefined, 'n1', 'v1'), false);
});

test('protected assets get an expiring signed URL, others are unchanged', () => {
  assert.equal(f.readableUrl(open), open);
  const u = new URL(f.readableUrl(closed, { attachment: true }));
  assert.equal(u.hostname, 'api.cloudinary.com');
  assert.equal(u.pathname, '/v1_1/demo/raw/download');
  assert.equal(u.searchParams.get('public_id'), 'campusNotes/a b.pdf');
  assert.equal(u.searchParams.get('type'), 'authenticated');
  assert.ok(Number(u.searchParams.get('expires_at')) - Date.now() / 1000 <= 60);
  assert.ok(u.searchParams.get('signature'));
  assert.ok(!u.href.includes('secret'));
});

test('moving an asset renames it with CDN invalidation and returns the new URL', async () => {
  let call;
  const api = { uploader: { rename: async (a, b, o) => { call = { a, b, o }; return { version: 13 }; } } };
  assert.equal(await f.moveAsset(open, 'authenticated', { api }), closed.replace('v12', 'v13'));
  assert.equal(call.o.to_type, 'authenticated');
  assert.equal(call.o.invalidate, true);
});

test('a failed move throws unless the asset already moved', async () => {
  const uploader = { rename: async () => { throw new Error('missing'); } };
  await assert.rejects(f.moveAsset(open, 'authenticated', { api: { uploader, api: { resource: async () => { throw new Error('no'); } } } }), /missing/);
  assert.equal(await f.moveAsset(open, 'authenticated', { api: { uploader, api: { resource: async () => ({}) } } }), closed);
});

test('rate limit blocks after the maximum', () => {
  const limit = f.rateLimit({ max: 2 });
  let passed = 0, status;
  const res = { status: s => { status = s; return { send() {} }; } };
  for (let i = 0; i < 3; i++) limit({ headers: {}, socket: { remoteAddress: 'ip' } }, res, () => passed++);
  assert.equal(passed, 2);
  assert.equal(status, 429);
});

test('rate limit ignores forwarding entries the client added', () => {
  const limit = f.rateLimit({ max: 1 });
  let passed = 0;
  const res = { status: () => ({ send() {} }) };
  for (const fake of ['1.1.1.1', '2.2.2.2']) limit({ headers: { 'x-forwarded-for': `${fake}, 9.9.9.9` }, socket: {} }, res, () => passed++);
  assert.equal(passed, 1);
});

test('a move is marked first, so a failure halfway stays visible', async () => {
  const writes = [];
  const Note = { updateMany: async (filter, update) => writes.push(update) };
  const api = { uploader: { rename: async () => { throw new Error('down'); } }, api: { resource: async () => { throw new Error('down'); } } };
  await assert.rejects(f.moveNoteFile(Note, open, 'authenticated', { api }), /down/);
  assert.deepEqual(writes, [{ $set: { fileMoveTo: 'authenticated' } }]);
  assert.equal(f.sameFile(open, closed.replace('v12', 'v99')), true);
  assert.equal(f.sameFile(open, open.replace('a%20b', 'c')), false);
});

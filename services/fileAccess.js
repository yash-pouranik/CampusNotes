'use strict';
// Keeps Cloudinary URLs away from visitors: short-lived page tokens for our own
// routes, and short-lived signed URLs for assets moved to "authenticated" delivery.
const crypto = require('node:crypto');
const { cloudinary, accounts } = require('../config/cloud');

const TOKEN_TTL_MS = 10 * 60 * 1000;
const SIGNED_URL_TTL_S = 60;

function parseAsset(value) {
  const m = /^https:\/\/res\.cloudinary\.com\/([^/?#]+)\/(raw|image|video)\/(upload|authenticated|private)\/(?:s--[\w-]+--\/)?(?:v(\d+)\/)?([^?#]+)$/.exec(value || '');
  if (!m) return null;
  const [, cloudName, resourceType, type, version, encodedPath] = m;
  let publicId;
  try { publicId = encodedPath.split('/').map(decodeURIComponent).join('/'); } catch { return null; }
  // Raw public IDs include the extension; image/video public IDs do not.
  let format = '';
  if (resourceType !== 'raw') {
    const ext = /\.([a-z0-9]+)$/i.exec(publicId);
    if (ext) { format = ext[1]; publicId = publicId.slice(0, -ext[0].length); }
  }
  return { cloudName, resourceType, type, version, encodedPath, publicId, format };
}

const isProtected = value => ['authenticated', 'private'].includes(parseAsset(value)?.type);

function credentials(cloudName) {
  let a = accounts.find(x => x.cloud_name === cloudName);
  if (!a) {
    // CLOUDINARY_URL-only setups have no numbered accounts.
    const configured = cloudinary.config();
    if (configured.cloud_name === cloudName && configured.api_key && configured.api_secret) a = configured;
  }
  if (!a) throw new Error('CLOUD_ACCOUNT_NOT_CONFIGURED');
  return { cloud_name: a.cloud_name, api_key: a.api_key, api_secret: a.api_secret };
}

// Public and non-Cloudinary URLs are returned unchanged.
function readableUrl(value, { attachment = false, ttl = SIGNED_URL_TTL_S } = {}) {
  if (!isProtected(value)) return value;
  const asset = parseAsset(value);
  return cloudinary.utils.private_download_url(asset.publicId, asset.format, {
    ...credentials(asset.cloudName),
    resource_type: asset.resourceType,
    type: asset.type,
    attachment,
    expires_at: Math.floor(Date.now() / 1000) + ttl,
  });
}

function sign(noteId, visitorId, expires) {
  if (!process.env.SECRET) throw new Error('SECRET_MISSING');
  return crypto.createHmac('sha256', process.env.SECRET).update(`file:${noteId}:${visitorId}:${expires}`).digest('base64url');
}

function issueToken(noteId, visitorId, now = Date.now()) {
  const expires = now + TOKEN_TTL_MS;
  return `${expires}.${sign(noteId, visitorId, expires)}`;
}

function validToken(token, noteId, visitorId, now = Date.now()) {
  if (typeof token !== 'string' || !visitorId) return false;
  const [expires, signature] = token.split('.');
  if (!signature || !(Number(expires) > now)) return false;
  const expected = Buffer.from(sign(noteId, visitorId, Number(expires)));
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// Cloudflare overwrites cf-connecting-ip. Otherwise use the last x-forwarded-for
// entry, which our own proxy appends; earlier entries are whatever the client sent.
function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
  return req.headers['cf-connecting-ip'] || forwarded || req.socket.remoteAddress;
}

// Per-process limiter. Generous because a whole hostel can share one IP.
function rateLimit({ max = 60, windowMs = TOKEN_TTL_MS } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    const key = clientIp(req);
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) hits.set(key, entry = { count: 0, reset: now + windowMs });
    if (++entry.count > max) return res.status(429).send('Too many downloads. Please try again in a few minutes.');
    next();
  };
}

// Moves one asset between public and authenticated delivery and returns its new URL.
// invalidate:true drops the old URL from the CDN cache.
async function moveAsset(value, toType, { api = cloudinary } = {}) {
  const asset = parseAsset(value);
  if (!asset) throw new Error('NOT_A_CLOUDINARY_URL');
  if (asset.type === toType) return value;
  const auth = credentials(asset.cloudName);
  let version = asset.version;
  try {
    const moved = await api.uploader.rename(asset.publicId, asset.publicId, {
      ...auth, resource_type: asset.resourceType, type: asset.type, to_type: toType, invalidate: true,
    });
    version = moved.version || version;
  } catch (err) {
    // An earlier run may have moved the file and then failed to save the note.
    await api.api.resource(asset.publicId, { ...auth, resource_type: asset.resourceType, type: toType })
      .catch(() => { throw err; });
  }
  return `https://res.cloudinary.com/${asset.cloudName}/${asset.resourceType}/${toType}/${version ? `v${version}/` : ''}${asset.encodedPath}`;
}

// True when two URLs differ only by delivery type or version.
function sameFile(a, b) {
  const x = parseAsset(a), y = parseAsset(b);
  return Boolean(x && y && x.cloudName === y.cloudName && x.resourceType === y.resourceType && x.encodedPath === y.encodedPath);
}

// Moves a file and saves its new URL. fileMoveTo stays set if this stops halfway,
// so --rollback can still find the note.
async function moveNoteFile(Note, url, toType, options) {
  await Note.updateMany({ fileUrl: url }, { $set: { fileMoveTo: toType } });
  const next = await moveAsset(url, toType, options);
  await Note.updateMany({ fileUrl: url }, { $set: { fileUrl: next }, $unset: { fileMoveTo: 1 } });
  return next;
}

module.exports = { clientIp, sameFile, moveNoteFile, parseAsset, isProtected, credentials, readableUrl, issueToken, validToken, rateLimit, moveAsset };

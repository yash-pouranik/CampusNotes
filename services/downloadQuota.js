'use strict';
// A few free files a day without login, then login. Opening the same note again is free.
const DownloadQuota = require('../models/downloadQuota');
const { clientIp } = require('./fileAccess');

const number = (value, fallback) => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback);

function limits(env = process.env) {
  return {
    visitor: number(env.FREE_DOWNLOADS_PER_DAY, 3),
    // Higher than the visitor limit because a hostel or college can share one IP.
    ip: number(env.ANON_IP_DOWNLOADS_PER_DAY, 30),
    user: number(env.USER_DOWNLOADS_PER_DAY, 20),
  };
}

const today = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);

// Atomic: the upsert only matches while there is room, otherwise it collides on _id.
async function claim(key, noteId, max, { model = DownloadQuota, retry = true } = {}) {
  try {
    await model.updateOne(
      { _id: `${key}:${today()}`, $or: [{ notes: noteId }, { [`notes.${max - 1}`]: { $exists: false } }] },
      { $addToSet: { notes: noteId }, $setOnInsert: { expiresAt: new Date(Date.now() + 2 * 86400000) } },
      { upsert: true },
    );
    return true;
  } catch (err) {
    if (err?.code !== 11000) throw err;
    // Two first requests can race to insert, so try once more before refusing.
    return retry ? claim(key, noteId, max, { model, retry: false }) : false;
  }
}

async function allowFile(req, noteId, options) {
  const max = limits();
  const roles = req.user?.roles;
  if (roles?.isDev || roles?.isAdmin || roles?.isModerator) return true;
  try {
    if (req.user) return await claim(`user:${req.user._id}`, noteId, max.user, options);
    return await claim(`visitor:${req.cookies.downloaderId}`, noteId, max.visitor, options)
      && await claim(`ip:${clientIp(req)}`, noteId, max.ip, options);
  } catch (err) {
    // A database hiccup should not stop students from getting notes.
    console.error('Download quota check failed:', err.message);
    return true;
  }
}

// Only note pages are accepted, so the cookie cannot send anyone to another site.
function takeReturnTo(req, res) {
  const value = req.cookies?.returnTo;
  if (value) res.clearCookie('returnTo');
  return typeof value === 'string' && /^\/notes\/[\w%.-]+$/.test(value) ? value : null;
}

module.exports = { limits, claim, allowFile, takeReturnTo };

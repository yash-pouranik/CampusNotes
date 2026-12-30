const AdStat = require("../models/adStat");

const BOT_UA_RE = /bot|crawl|spider|slurp|lighthouse|headless|preview/i;

function isBotUserAgent(ua) {
  return BOT_UA_RE.test(ua || "");
}

function getIstDateString(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function normalizeAdPagePath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return "/";
  let p = rawPath.split("?")[0].split("#")[0].trim().toLowerCase();
  if (!p.startsWith("/")) p = "/" + p;
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  if (p.startsWith("/notes/")) return "/notes/:note";
  if (p.startsWith("/profile/")) return "/profile/:user";
  if (p.startsWith("/admin/verify/")) return "/admin/verify/:id";
  return p.slice(0, 80);
}

function isExcludedPath(cleanPath) {
  return cleanPath.startsWith("/dashboard") || cleanPath.startsWith("/admin");
}

function inferDevice(rawDevice, ua = "") {
  if (rawDevice === "mobile" || rawDevice === "desktop") return rawDevice;
  if (/mobi|android|iphone|ipad|ipod/i.test(ua)) return "mobile";
  if (ua) return "desktop";
  return "unknown";
}

async function recordAdEvent({ adId, event, pagePath, device, userAgent }) {
  if (isBotUserAgent(userAgent)) return false;

  const allowedEvents = {
    impression: "impressions",
    click: "clicks",
    dismiss: "dismissals",
  };
  const incField = allowedEvents[event];
  if (!incField) {
    const err = new Error("Invalid event");
    err.status = 400;
    throw err;
  }

  const cleanAdId =
    typeof adId === "string" && /^[a-z0-9_-]{1,64}$/i.test(adId)
      ? adId
      : "reachout_floating_card";
  const cleanPath = normalizeAdPagePath(pagePath);

  if (isExcludedPath(cleanPath)) return false;

  const cleanDevice = inferDevice(device, userAgent);
  const date = getIstDateString();

  await AdStat.findOneAndUpdate(
    { adId: cleanAdId, date, pagePath: cleanPath, device: cleanDevice },
    { $inc: { [incField]: 1 } },
    { upsert: true, new: false }
  );

  return true;
}

module.exports = {
  getIstDateString,
  normalizeAdPagePath,
  recordAdEvent,
};

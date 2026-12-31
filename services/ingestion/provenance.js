'use strict';
function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function publicAttribution(provenance) {
  const p = provenance || {};
  const origin = p.origin === 'imported' ? 'imported' : p.origin === 'user_upload' ? 'user_upload' : 'legacy_unknown';
  const verified = p.rightsStatus === 'verified' && typeof p.licenseId === 'string' && p.licenseId.trim().length > 0 && (Boolean(safeHttpUrl(p.licenseEvidenceUrl)) || (origin === 'user_upload' && p.consentVersion && p.consentedAt));
  return {
    origin,
    sourceName: origin === 'imported' ? (p.sourceName || 'External resource') : 'CampusNotes community',
    author: p.originalAuthor || null,
    sourceUrl: safeHttpUrl(p.sourcePageUrl),
    license: verified ? p.licenseId : 'License not verified',
    licenseUrl: verified ? safeHttpUrl(p.licenseUrl) : null,
    attribution: p.attributionText || null,
    changeNotice: p.modificationNotice || null
  };
}
module.exports = { safeHttpUrl, publicAttribution };

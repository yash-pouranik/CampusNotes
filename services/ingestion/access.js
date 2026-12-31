'use strict';

function canViewMq(user) {
  return Boolean(user && !user.isBlocked && (user.roles?.isDev === true || user.roles?.isAdmin === true));
}

function requireMqAccess(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  if (!req.isAuthenticated?.()) return res.status(401).send('Authentication required');
  if (!canViewMq(req.user)) return res.status(403).send('Access denied');
  return next();
}

module.exports = { canViewMq, requireMqAccess };

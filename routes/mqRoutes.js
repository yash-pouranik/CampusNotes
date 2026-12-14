'use strict';
const router = require('express').Router();
const { requireMqAccess } = require('../services/ingestion/access');
const { createMonitor, STATES } = require('../services/ingestion/mqMonitor');
const { emailQueue } = require('../queues/otp.queue');
const { bulkEmailQueue } = require('../queues/bulkEmail.queue');
const { descriptionQueue } = require('../queues/description.queue');
const monitor = createMonitor([
  {name: 'otpEmailQueue', queue: emailQueue},
  {name: 'bulkEmailQueue', queue: bulkEmailQueue},
  {name: 'aiDescriptionQueue', queue: descriptionQueue},
  {name: 'contentIngestionQueue', queue: null}
]);
router.use(requireMqAccess);
router.get('/', async (req, res, next) => {
  try { res.render('admin/mqMonitor', {title: 'Message Queue Monitor', snapshot: await monitor.snapshot(), states: STATES}); }
  catch (err) { next(err); }
});
router.get('/api', async (req, res, next) => {
  try { res.json(await monitor.snapshot()); } catch (err) { next(err); }
});
module.exports = router;

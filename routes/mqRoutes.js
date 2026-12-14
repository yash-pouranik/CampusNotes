'use strict';
const router = require('express').Router();
const { requireMqAccess } = require('../services/ingestion/access');
const { createMonitor, STATES } = require('../services/ingestion/mqMonitor');
const aiBudget = require('../services/ingestion/aiBudget');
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
let cachedAi, pendingAi;
async function aiSummary() {
  if (cachedAi && Date.now() - cachedAi.at < 15000) return cachedAi.value;
  if (!pendingAi) {
    pendingAi = aiBudget.summary().then(value => {
      cachedAi = {at: Date.now(), value}; return value;
    }).catch(() => null).finally(() => { pendingAi = null; });
  }
  let timer;
  return Promise.race([pendingAi,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);})]).finally(()=>clearTimeout(timer));
}
router.get('/', async (req, res, next) => {
  try { res.render('admin/mqMonitor', {title: 'Message Queue Monitor', snapshot: await monitor.snapshot(), states: STATES, aiUsage: await aiSummary()}); }
  catch (err) { next(err); }
});
router.get('/api', async (req, res, next) => {
  try { res.json({...await monitor.snapshot(), aiUsage: await aiSummary()}); } catch (err) { next(err); }
});
module.exports = router;

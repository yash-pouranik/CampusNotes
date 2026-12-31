'use strict';
const router = require('express').Router();
const { requireMqAccess } = require('../services/ingestion/access');
const { createMonitor, STATES } = require('../services/ingestion/mqMonitor');
const aiBudget = require('../services/ingestion/aiBudget');
const { discoveryQueue, processingQueue } = require('../queues/contentIngestion.queue');
const operations = require('../services/ingestion/mqOperations');
const {healthSnapshot}=require('../services/ingestion/healthMonitor');
const { ACTIONS, canControl, csrfToken, validCsrf } = require('../services/ingestion/mqControls');
const { emailQueue } = require('../queues/otp.queue');
const { bulkEmailQueue } = require('../queues/bulkEmail.queue');
const { descriptionQueue } = require('../queues/description.queue');
const monitor = createMonitor([
  {name: 'otpEmailQueue', queue: emailQueue},
  {name: 'bulkEmailQueue', queue: bulkEmailQueue},
  {name: 'aiDescriptionQueue', queue: descriptionQueue},
  {name: 'contentIngestionQueue', queue: discoveryQueue},
  {name: 'contentValidationQueue', queue: processingQueue}
]);
router.use(requireMqAccess);
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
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
  try { const [snapshot,aiUsage,ops,health]=await Promise.all([monitor.snapshot(),aiSummary(),operations.summary(),healthSnapshot()]); res.render('admin/mqMonitor', {title:'Message Queue Monitor',snapshot,states:STATES,aiUsage,operations:ops,health,mqCsrf:csrfToken(req),showAds:false}); }
  catch (err) { next(err); }
});
router.get('/api', async (req, res, next) => {
  try { const [snapshot,aiUsage,ops,health]=await Promise.all([monitor.snapshot(),aiSummary(),operations.summary(),healthSnapshot()]); res.json({...snapshot,aiUsage,operations:ops,health}); } catch (err) { next(err); }
});
router.get('/health',async (_req,res,next)=>{try{const health=await healthSnapshot();res.status(health?200:503).json({health});}catch(err){next(err);}});
router.post('/control', async (req, res) => {
  if (!canControl(req.user)) return res.status(403).send('Access denied');
  if (!validCsrf(req)) return res.status(403).send('Invalid request token');
  const action = req.body.action;
  if (!ACTIONS.includes(action)) return res.status(400).send('Invalid action');
  try {
    await operations.control(action, req.user._id);
    req.flash('success', 'Queue command accepted (manual requests may be coalesced).');
  } catch {
    req.flash('error', 'Command not confirmed. Refresh the queue state before retrying.');
  }
  return res.redirect(303, '/dashboard/mq');
});
module.exports = router;

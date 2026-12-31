'use strict';
const STATES = ['waiting', 'active', 'delayed', 'completed', 'failed', 'paused', 'prioritized', 'waiting-children'];

// Never fetch jobs, job payloads, stack traces, or failed reasons: OTP jobs contain secrets.
function createMonitor(queues, { ttlMs = 15000, timeoutMs = 3000, now = Date.now } = {}) {
  let cached, inFlight;
  const outstanding = new Map();
  function bounded(queue) {
    if (!outstanding.has(queue)) {
      const pending = Promise.resolve().then(() => queue.getJobCounts(...STATES));
      outstanding.set(queue, pending);
      pending.then(() => outstanding.delete(queue), () => outstanding.delete(queue));
    }
    let timer;
    return Promise.race([
      outstanding.get(queue),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); })
    ]).finally(() => clearTimeout(timer));
  }
  async function snapshot() {
    if (cached && now() - cached.at < ttlMs) return cached.value;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const rows = await Promise.all(queues.map(async ({name, queue}) => {
        if (!queue) return { name, status: 'not_configured', counts: null };
        try {
          const raw = await bounded(queue);
          const counts = Object.fromEntries(STATES.map(s => [s, Number.isSafeInteger(raw[s]) && raw[s] >= 0 ? raw[s] : 0]));
          return { name, status: 'available', counts };
        } catch { return { name, status: 'unavailable', counts: null }; }
      }));
      const value = { capturedAt: new Date(now()).toISOString(), queues: rows };
      cached = {at: now(), value};
      return value;
    })();
    try { return await inFlight; } finally { inFlight = undefined; }
  }
  return { snapshot };
}
module.exports = { createMonitor, STATES };

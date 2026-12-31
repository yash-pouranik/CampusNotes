const { Queue } = require('bullmq');
const redisConnection = require("../config/redis")
const {ensureHandoffScheduled}=require("../services/ingestion/descriptionHandoff");

const descriptionQueue = new Queue('aiDescriptionQueue', {
    connection: redisConnection
});

async function addDescriptionJob(noteId, delay = 0, {fingerprintHandoff=false} = {}) {
    const job = await descriptionQueue.add('generateDescription', { noteId, ...(fingerprintHandoff?{fingerprintHandoff:true}:{}) }, {
        ...(fingerprintHandoff?{jobId:'fingerprint-description-'+String(noteId)}:{}),
        delay: delay,
        attempts: 3,
        backoff: {
            type: 'exponential',
            delay: 10000, // 10s backoff
        },
        removeOnComplete: fingerprintHandoff?{age:7*86400,count:1000}:true,
    });
    if(fingerprintHandoff)await ensureHandoffScheduled(job);
    console.log(`AI Description job added to queue for noteId: ${noteId}`);
}

module.exports = { addDescriptionJob, descriptionQueue };

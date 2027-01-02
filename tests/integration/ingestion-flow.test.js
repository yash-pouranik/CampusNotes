'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');

const exec = promisify(execFile);
const MONGO = 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true';
const REDIS = 'redis://127.0.0.1:6379/15';
const TITLE = 'Database transaction notes';
const LINES = [
  'Database transaction notes - Unit 1',
  'A transaction groups database operations into a single logical unit.',
  'Atomicity means either all changes commit or none of them commit.',
  'Isolation helps concurrent transactions avoid inconsistent observations.',
  'Durability means committed data survives a subsequent failure.',
  'Replication copies data to members of a database replica set.',
  'A unique index prevents two records from owning the same identifier.',
  'A queue worker processes one job and records its durable outcome.'
];

// An original, deterministic one-page PDF with a valid cross-reference table.
function fixturePdf() {
  const stream = 'BT /F1 10 Tf 50 740 Td 14 TL\n' +
    LINES.map((line, i) => (i ? 'T* ' : '') + '(' + line + ') Tj').join('\n') + '\nET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + 'endstream'
  ];
  let content = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(content));
    content += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n';
  }
  const xref = Buffer.byteLength(content);
  content += 'xref\n0 6\n0000000000 65535 f \n' +
    offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(content);
}

test('real MongoDB + BullMQ ingestion, rights review, duplicate, quota failure and approval', { timeout: 180000 }, async t => {
  // No accidental production connections, credentials or shared Redis database.
  assert.equal(process.env.CAMPUSNOTES_INTEGRATION, '1', 'Run only against disposable local test services');
  assert.equal(process.env.MONGODB_URI, MONGO);
  assert.equal(process.env.REDIS_URL, REDIS);
  Object.assign(process.env, {
    INGESTION_DISCOVERY_ENABLED:'true', INGESTION_ZENODO_ENABLED:'true',
    INGESTION_APPROVED_FETCH_SOURCES:'zenodo', INGESTION_DISABLED_SOURCES:'',
    INGESTION_PROCESSING_QUEUE_ENABLED:'false', INGESTION_SCHEDULER_ENABLED:'false',
    INGESTION_LOCAL_PROCESSOR_ENABLED:'true', INGESTION_SCANNER_ISOLATED_CONFIRMED:'true',
    INGESTION_PDF_VALIDATION_ENABLED:'true', INGESTION_AI_ENABLED:'true',
    INGESTION_AI_DATA_POLICY_CONFIRMED:'true', INGESTION_PENDING_NOTES_ENABLED:'true',
    INGESTION_IMPORT_APPROVAL_ENABLED:'true', INGESTION_GROQ_FREE_CONFIRMED:'true',
    INGESTION_GEMINI_FREE_CONFIRMED:'true', INGESTION_CLOUDINARY_FREE_CONFIRMED:'true',
    TAVILY_FREE_PLAN_CONFIRMED:'false', TAVILY_API_KEY:'',
    GROQ_API_KEY:'fixture-groq', GEMINI_API_KEY:'fixture-gemini',
    INGESTION_CLOUDINARY_ACCOUNT:'fixture-cloud', CLOUD1_NAME:'fixture-cloud',
    CLOUD1_KEY:'fixture-key', CLOUD1_SECRET:'fixture-secret', RESEND_API_KEY:'re_fixture_only'
  });

  const mongoose = require('mongoose');
  const axios = require('axios');
  const express = require('express');
  const { Worker, QueueEvents } = require('bullmq');
  const redis = require('../../config/redis');
  const pdf = fixturePdf();
  const bytes = pdf.length;
  const fileHash = createHash('sha256').update(pdf).digest('hex');
  const source = 'https://zenodo.org/records/123456';
  const urls = [source + '/files/notes.pdf', source + '/files/copy.pdf'];
  const output = {
    title: TITLE, description: 'Notes about atomicity, isolation, durability, replication and database transaction processing.',
    topics:['Atomicity','Isolation','Replication'], resourceType:'lecture_notes', language:'English',
    relevanceScore:0.95, confidence:0.95, unit:1, evidence:[LINES[1]]
  };
  let quotaAllowed = false;
  let uploads = 0, groq = 0, gemini = 0, scans = 0;
  let temp, server, queues, workers = [], events = [], ownsRedis = false, connected = false;

  try {
    await redis.ping();
    assert.equal(await redis.dbsize(), 0, 'Redis DB 15 must be empty and disposable');
    ownsRedis = true;

    temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cn-ci-'));
    // ClamAV really scans the generated fixture; no external signature download is needed.
    // The test-only signature database is not a substitute for current production signatures.
    const signatureDb = path.join(temp, 'fixture.hdb');
    const harmless = Buffer.from('CampusNotes harmless test-only signature marker');
    await fs.writeFile(signatureDb, createHash('md5').update(harmless).digest('hex') +
      ':' + harmless.length + ':CampusNotes.Integration.Fixture\n');

    const download = require('../../services/ingestion/securePdfFetch');
    const fetchPdf = download.fetchPdf;
    t.mock.method(download, 'fetchPdf', args => {
      assert.ok(urls.includes(args.url), 'Unexpected external PDF URL');
      return fetchPdf({...args,
        lookup: async () => [{address:'1.1.1.1', family:4}],
        request: async () => Object.assign(Readable.from([pdf]), {
          statusCode:200, headers:{'content-type':'application/pdf','content-length':String(bytes)}
        })
      });
    });
    const inspection = require('../../services/ingestion/pdfInspection');
    const inspectPdf = inspection.inspectPdf;
    t.mock.method(inspection, 'inspectPdf', async file => {
      // Run real ClamAV/qpdf/pdftotext only on known, generated bytes, not downloaded content.
      // CI validates the inspection contract, not the production bubblewrap boundary.
      assert.deepEqual(await fs.readFile(file), pdf);
      return inspectPdf(file, {run:async (binary,args,opts) => {
        assert.ok(['clamscan','qpdf','pdftotext'].includes(binary));
        if (binary === 'clamscan') {
          scans++;
          args = ['--database=' + signatureDb, ...args];
        }
        try {
          return await exec(binary,args,{...opts,encoding:'utf8',killSignal:'SIGKILL'});
        } catch (error) {
          // Known test fixture only; surface scanner errors rather than hiding them behind stage codes.
          t.diagnostic(binary + ' fixture inspection failed: ' + error.code + ' ' + (error.stderr || error.stdout || ''));
          throw error;
        }
      }});
    });

    const { signature } = require('../../services/ingestion/approvedStorage');
    const Note = require('../../models/note');
    t.mock.method(axios, 'get', async url => {
      if (url === 'https://zenodo.org/api/records') return {data:{hits:{hits:[{
        id:123456, metadata:{title:TITLE, access_right:'open', license:{id:'CC0-1.0'},
          creators:[{name:'CampusNotes CI fixture'}]},
        files:urls.map((url,i)=>({key:i?'copy.pdf':'notes.pdf',size:bytes,links:{self:url}}))
      }]}}};
      if (url === 'https://api.cloudinary.com/v1_1/fixture-cloud/usage')
        return {data:{credits:{usage:quotaAllowed?0:9,limit:10}}};
      assert.fail('Unexpected external GET: ' + url);
    });
    t.mock.method(axios, 'post', async (url, body) => {
      if (url === 'https://api.groq.com/openai/v1/chat/completions') {
        groq++;
        throw Object.assign(new Error('Fixture rate limit'),{response:{status:429}});
      }
      if (url.includes('generativelanguage.googleapis.com/v1beta/models/')) {
        gemini++;
        return {data:{candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(output)}]}}],
          usageMetadata:{promptTokenCount:100,candidatesTokenCount:30,totalTokenCount:130}}};
      }
      if (url === 'https://api.cloudinary.com/v1_1/fixture-cloud/raw/upload') {
        assert.equal(quotaAllowed,true);
        const publicId = body.get('public_id');
        const note = await Note.findOne({'moderation.assetPublicId':publicId}).lean();
        assert.equal(note.status,'pending');
        assert.equal(note.isVerified,false);
        assert.equal(note.fileUrl,undefined);
        assert.deepEqual(Buffer.from(await body.get('file').arrayBuffer()),pdf);
        uploads++;
        const version = 1;
        return {data:{public_id:publicId,version,bytes,resource_type:'raw',
          signature:signature({public_id:publicId,version},'fixture-secret'),
          secure_url:'https://res.cloudinary.com/fixture-cloud/raw/upload/v1/'+publicId}};
      }
      assert.fail('Unexpected external POST: ' + url);
    });

    // Load actual services only after replacing external I/O boundaries.
    const Candidate = require('../../models/discoveryCandidate');
    const User = require('../../models/user');
    const Subject = require('../../models/subject');
    const Fingerprint = require('../../models/contentFingerprint');
    const Execution = require('../../models/ingestionExecution');
    const Attempt = require('../../models/ingestionAiAttempt');
    const { publicNotes } = require('../../services/ingestion/noteVisibility');
    require('../../services/ingestion/pdfValidation.service');
    require('../../services/ingestion/classification.service');
    require('../../services/ingestion/pendingNote.service');
    require('../../services/ingestion/importApproval.service');
    const reviewRouter = require('../../routes/ingestionReview');
    const notesRouter = require('../../routes/notes');
    queues = require('../../queues/contentIngestion.queue');
    const { discoveryJob, processingJob, executionId } = require('../../services/ingestion/orchestrator');

    await mongoose.connect(MONGO,{dbName:'campusnotes_ci_'+randomUUID().replaceAll('-',''),serverSelectionTimeoutMS:5000});
    connected = true;
    await Promise.all(Object.values(mongoose.models).map(model=>model.init()));
    const subject = await Subject.create({name:'Database Systems'});
    const service = await User.create({username:'ci-service',email:'service@example.invalid',password:'fixture',course:'B.Tech CSE',isServiceAccount:true});
    const admin = await User.create({username:'ci-admin',email:'admin@example.invalid',password:'fixture',course:'B.Tech CSE',roles:{isAdmin:true}});
    const moderator = await User.create({username:'ci-mod',email:'mod@example.invalid',password:'fixture',course:'B.Tech CSE',roles:{isModerator:true}});
    process.env.INGESTION_SERVICE_USER_ID = String(service._id);

    // Exercise the actual review and public routes, injecting only authentication/session fixtures.
    const csrf = 'a'.repeat(64);
    const app = express();
    app.use(express.json());
    app.use((req,res,next)=>{
      req.user = req.headers['x-ci-role']==='admin'?admin:req.headers['x-ci-role']==='moderator'?moderator:undefined;
      req.isAuthenticated=()=>Boolean(req.user);
      req.session={noteReviewCsrf:csrf};
      req.cookies=req.headers['x-ci-visitor']?{downloaderId:req.headers['x-ci-visitor']}:{};
      req.flash=()=>{};
      next();
    });
    app.use('/admin/ingestion-review',reviewRouter);
    app.use(notesRouter);
    server=app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    const request=(route,{role,body}={})=>fetch(base+route,{
      method:body?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(10000),
      headers:{...(role?{'x-ci-role':role}:{}),...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });

    // Real BullMQ scheduler registration and removal (no waiting 48 hours).
    await queues.configureQueues({schedule:true});
    const scheduler = await queues.discoveryQueue.getJobScheduler(queues.SCHEDULER_ID);
    assert.equal(Number(scheduler.every),queues.INTERVAL_MS);
    await queues.configureQueues({schedule:false});
    assert.equal(await queues.discoveryQueue.getJobScheduler(queues.SCHEDULER_ID),undefined);
    await queues.discoveryQueue.drain(true);

    for (const [name,handler] of [[queues.DISCOVERY_QUEUE,discoveryJob],[queues.PROCESSING_QUEUE,processingJob]]) {
      const event = new QueueEvents(name,{connection:redis});
      events.push(event);
      await event.waitUntilReady();
      const worker = new Worker(name,handler,{connection:redis,concurrency:1,lockDuration:120000});
      workers.push(worker);
      await worker.waitUntilReady();
    }
    const discover = await queues.enqueueManual('discover');
    const discovered = await discover.waitUntilFinished(events[0],30000);
    assert.equal(discovered.status,'completed');
    assert.equal(discovered.counters.saved,2);
    assert.equal(await Note.countDocuments(),0);
    const candidates=await Candidate.find().sort('fileUrl').lean();
    assert.equal(candidates.length,2);
    assert.ok(candidates.every(c=>c.status==='discovered'&&c.rightsStatus==='review_required'));
    assert.equal((await Execution.findById(executionId('discovery',discover.id))).status,'completed');

    const reviewBody=c=>({_csrf:csrf,id:c._id,action:'review',licenseId:'CC0-1.0',subjectId:String(subject._id),
      course:'B.Tech CSE',semester:'I',permission:'yes',aiPermission:'yes',evidenceUrl:source,
      evidenceExcerpt:'Original synthetic CI fixture; permission granted for this test only.',
      author:'CampusNotes CI fixture',fileUrl:c.fileUrl});
    assert.equal((await request('/admin/ingestion-review',{role:'moderator',body:reviewBody(candidates[0])})).status,403);
    assert.equal((await request('/admin/ingestion-review',{role:'admin',body:{...reviewBody(candidates[0]),_csrf:'bad'}})).status,403);
    assert.equal((await request('/admin/ingestion-review',{role:'admin',body:reviewBody(candidates[0])})).status,303);
    assert.equal((await Candidate.findById(candidates[0]._id)).rightsStatus,'verified');

    const run = await queues.enqueueProcessing('1'.repeat(64));
    const result = await run.waitUntilFinished(events[1],90000);
    const processingRecord=await Execution.findById(executionId('processing',run.id)).lean();
    const processedCandidate=await Candidate.findById(candidates[0]._id).lean();
    assert.equal(result.status,'completed',JSON.stringify({result,issues:processingRecord?.issues,validationError:processedCandidate?.validationError,classificationError:processedCandidate?.classification?.errorCode}));
    assert.equal(result.counters.pendingCreated,1);
    assert.equal(groq,1);
    assert.equal(gemini,1);
    assert.equal(await Attempt.countDocuments({status:'success',provider:'gemini'}),1);
    assert.equal(await Attempt.countDocuments({status:'error',provider:'groq',errorCode:'AI_RATE_LIMIT'}),1);
    const note=await Note.findOne({importCandidateId:candidates[0]._id}).lean();
    assert.equal(note.status,'pending');
    assert.equal(note.isVerified,false);
    assert.equal(note.fileUrl,undefined);
    assert.equal(note.fingerprints.fileHash,fileHash);
    assert.equal(await Fingerprint.countDocuments({ownerType:'note',ownerId:String(note._id)}),2);
    assert.equal(await Note.countDocuments(publicNotes()),0);
    assert.equal((await request('/notes/'+note._id)).headers.get('location'),'/explore');
    assert.equal((await request('/notes/'+note._id+'/download')).status,404);
    assert.equal(uploads,0);

    // Storage quota denial must not publish or upload. A new explicit approval may retry.
    const accept={_csrf:csrf,noteId:String(note._id),action:'accept'};
    assert.equal((await request('/admin/verify-notes',{role:'moderator',body:accept})).status,403);
    const startApproval=async()=>{
      assert.equal((await request('/admin/verify-notes',{role:'admin',body:accept})).status,303);
      const updated=await Note.findById(note._id).lean();
      assert.match(updated.moderation.approvalToken,/^[a-f0-9]{32}$/);
      const job=await queues.processingQueue.getJob('approve-'+note._id+'-'+updated.moderation.approvalToken);
      assert.ok(job,'Approval job not enqueued');
      return job;
    };
    let approval=await startApproval();
    await assert.rejects(approval.waitUntilFinished(events[1],90000),/CLOUD_QUOTA_UNAVAILABLE/);
    const failed=await Note.findById(note._id).lean();
    assert.equal(failed.moderation.approvalState,'failed');
    assert.equal(failed.status,'pending');
    assert.equal(await Note.countDocuments(publicNotes()),0);
    assert.equal(uploads,0);
    quotaAllowed=true;
    approval=await startApproval();
    assert.notEqual((await Note.findById(note._id).lean()).moderation.approvalToken,failed.moderation.approvalToken);
    assert.equal((await approval.waitUntilFinished(events[1],90000)).status,'completed');
    const approved=await Note.findById(note._id).lean();
    assert.equal(approved.status,'approved');
    assert.equal(approved.isVerified,true);
    assert.equal(uploads,1);
    assert.equal((await Candidate.findById(candidates[0]._id)).status,'published');
    assert.equal(await Note.countDocuments(publicNotes()),1);
    assert.equal((await request('/notes/'+note._id)).status,301);
    const downloadRoute='/notes/'+note._id+'/download';
    const withoutToken=await request(downloadRoute);
    assert.equal(withoutToken.headers.get('location'),'/notes/'+approved.slug);
    process.env.SECRET||='ci-file-secret';
    const token=require('../../services/fileAccess').issueToken(String(note._id),'ci-visitor');
    const downloadResponse=await fetch(base+downloadRoute+'?t='+token,{redirect:'manual',headers:{'x-ci-visitor':'ci-visitor'}});
    assert.equal(downloadResponse.status,302);
    assert.equal(downloadResponse.headers.get('location'),approved.fileUrl);

    // A second URL with the exact same PDF must not invoke AI or publish another note.
    assert.equal((await request('/admin/ingestion-review',{role:'admin',body:reviewBody(candidates[1])})).status,303);
    const copyRun=await queues.enqueueProcessing('2'.repeat(64));
    const duplicate=await copyRun.waitUntilFinished(events[1],90000);
    assert.equal(duplicate.status,'completed');
    assert.equal(duplicate.counters.duplicates,1);
    assert.equal((await Candidate.findById(candidates[1]._id)).status,'duplicate');
    assert.equal(await Note.countDocuments(),1);
    assert.equal(gemini,1);
    assert.equal(uploads,1);
    assert.ok(scans>=5,'Validation, classification, both approval attempts and duplicate must scan');
  } finally {
    if(server) { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
    await Promise.allSettled(workers.map(w=>w.close()));
    await Promise.allSettled(events.map(e=>e.close()));
    if(queues&&ownsRedis) {
      await Promise.allSettled([queues.discoveryQueue,queues.processingQueue].map(q=>q.obliterate({force:true})));
      await Promise.allSettled([queues.discoveryQueue,queues.processingQueue].map(q=>q.close()));
    }
    if(connected) {
      try { await mongoose.connection.dropDatabase(); }
      finally { await mongoose.disconnect(); }
    }
    redis.disconnect();
    if(temp)await fs.rm(temp,{recursive:true,force:true});
  }
});

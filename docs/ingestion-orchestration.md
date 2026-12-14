# Phase 5 — BullMQ orchestration and operations

No GitHub Actions. Reuse REDIS_URL and existing MongoDB. Nothing enabled automatically; do not merge/deploy as production ingestion until Phase 6 and 7 prerequisites are met.

## Runtime separation
- contentIngestionQueue: metadata discovery worker on existing web process, concurrency 1 globally. BullMQ v5 upsertJobScheduler, every 48h, stable scheduler ID academic-discovery-48h. First registration may produce an immediate job. No guarantee of exact timing while free Render sleeps or Redis/workers unavailable; Redis is not a worker. Overdue work runs when a worker becomes available; no replay storm for missed intervals.
- contentValidationQueue: single globally concurrent private processor (laptop/isolated Linux environment with ClamAV, qpdf, Poppler). Discovery queues one deduplicated processing sweep, not one job for every discovered URL. If offline, one sweep can remain waiting. Next scheduled/manual discovery can queue a new sweep after completion. Default two candidates per sweep (at most four PDF fetches, 40 MiB successful file bytes under 10 MiB each); conservative initial operational limit, not a throughput guarantee. No cloud storage or Note creation in this phase.
- Only verified, explicitly AI-processing-approved candidates are selected. Existing candidate status, atomic fingerprints, lease, and AI cache prevent known completed stages being repeated. A 48h per-candidate cooldown defers retry after attempted processing. AI classifier re-fetches and re-scans validated PDFs to ensure unchanged bytes. No automatic license approval. Phase 6 still needs a review UI and safe pending Note insertion.
- Local worker requires isolation confirmed explicitly; install/update scanner tools and use resource limits, least privilege, isolated subprocess filesystem/network policy. Merely setting an env flag does not provide isolation.

## Configuration
All flags default off. Use staging DB/Redis first. Preserve all Phase 2–4 provider, rights, security, and free-tier configuration requirements.
- Web process: INGESTION_DISCOVERY_WORKER_ENABLED=true, INGESTION_DISCOVERY_ENABLED=true. To register repeating job add INGESTION_SCHEDULER_ENABLED=true. To enqueue private processing sweep add INGESTION_PROCESSING_QUEUE_ENABLED=true.
- Local processor: same staging REDIS_URL/MONGODB_URI; INGESTION_LOCAL_PROCESSOR_ENABLED=true, INGESTION_SCANNER_ISOLATED_CONFIRMED=true, INGESTION_PDF_VALIDATION_ENABLED=true, INGESTION_AI_ENABLED=true, INGESTION_AI_DATA_POLICY_CONFIRMED=true plus approved fetch sources and confirmed provider settings. Run npm run ingest:worker. Do not run the scanner on the 512 MB web instance.
- To disable schedule, start discovery worker with INGESTION_SCHEDULER_ENABLED=false (registration removed); scheduled jobs also check the flag. To stop consuming discovery jobs, disable discovery/worker flags. Stop the local worker separately. Dashboard Pause pauses both ingestion queues, not OTP, email, or community AI queues.

## Failure handling
BullMQ at-least-once delivery is not exactly once. No automatic retry of external API batches (attempts:1); persisted IngestionExecution keyed by queue+job ID prevents re-running uncertain batches on redelivery; interrupted records and candidate leases are recovered via later bounded sweeps, not immediate replay. Existing discovery quotas, query cooldown, candidate leases and fingerprints enforce deduplication. Partial work remains persisted. A stale running record is displayed as stale, not silently reported successful. Hard shutdown can leave an active operation uncertain until leases expire. Queue retention bounded by age/count (best-effort cleanup on later job completions), private execution/audit history TTL 90 days. Never expose raw payloads, logs, PDF excerpts or provider errors in dashboard or Redis failure reasons.

## Dashboard
/dashboard/mq and /dashboard/mq/api are authenticated Dev/Admin only, no-store/noindex. Existing Admin role is read-only; Dev-only POST /dashboard/mq/control checks session CSRF and role server side. Run now/dry run coalesced by 15-minute bucket + deduplication while pending/active; dry run still consumes search quota. Retry discovery = fresh bounded run, not direct replay, and only offered when failed/interrupted discovery history exists server-side. Resume does not reset candidate cooldown. Pause is not cancellation of active work; a failure or timeout between the two queue commands can leave mixed pause states, so verify both. Commands audit actor/action/state; timeout means not confirmed, may still complete. In-process command serialization assumes one web instance; distributed control lock is a follow-up before multi-replica use. No queue purge/delete/replay of OTP jobs.
- Counts, next scheduled job, last successful discovery, last 15 private execution records, search and AI quota usage. Worker configuration is not a heartbeat.
- Quota caps are not provider billing guarantees. Existing chatbot consumption not included in ingestion budget. No production actions invoked during implementation.

## Verification
npm run test:ingestion. Mocked tests cover bounded batches, skip validation, duplicate/AI exhaustion, pause, Dev-only CSRF and controls. Redis integration, scheduler sleep/wakeup, process-kill recovery, multi-worker behavior and actual scanner/provider setup remain staging gates.

References: https://docs.bullmq.io/guide/job-schedulers/ ; https://docs.bullmq.io/guide/jobs/deduplication ; https://docs.bullmq.io/guide/workers/pausing-queues

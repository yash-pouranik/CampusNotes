# Content ingestion rollout — staged checklist

Do not deploy this branch with feature flags enabled before validating the following. The production database, existing credentials and main branch have not been changed by implementation work. The obsolete hardcoded URI in exportProdUsers.js was removed; the owner reports that the old credential was already rotated.

## 1. Local prerequisites
Node.js 22, npm ci, unprivileged Linux worker on Ubuntu/Debian merged-/usr with sufficient memory, Bubblewrap (bwrap), util-linux (prlimit), ClamAV with updated signatures under /var/lib/clamav, qpdf, Poppler pdftotext. All real PDF inspections now require Bubblewrap; no unsandboxed fallback. On Ubuntu install `sudo apt install bubblewrap util-linux clamav clamav-freshclam qpdf poppler-utils`. Run the worker as a non-root user. The sandbox has private namespaces including network, no inherited environment, read-only input and runtime mounts, no application/home bind, bounded temporary storage and per-process address-space/file limits. Verify the actual inspection with a harmless PDF on the intended VM; test isolation, timeout, malware rejection and concurrent website health. Keep signatures updated outside the sandbox. Per-process limits are not aggregate cgroup limits; verify host memory headroom and enforce an appropriate worker cgroup budget where needed before confirming resource isolation. Verify scanner binaries and resource/network isolation, never enable the confirmation flags merely to bypass a check. Render free web process runs discovery only; a sleeping web service or offline private processor delays jobs. No GitHub Actions or paid fallback.
Run npm run test:ingestion. Use a staging MongoDB replica set and separate staging Redis with sufficient quota; never run integration tests against live student data. Test EJS render, all public routes, upload intent/metadata, queue pause/resume, scheduler sleep/restart, real scanner signatures, model response schemas, credits check and Cloudinary signed upload response with an authorized small licensed fixture. Full end-to-end verification remains required.

## 2. Existing notes
Set MONGODB_URI to intended environment only after backup and explicit review. Configure existing cloud account names (CLOUD1_NAME etc.) on the isolated worker. Set INGESTION_SCANNER_ISOLATED_CONFIRMED=true and INGESTION_COMMUNITY_FINGERPRINT_ENABLED=true only after prerequisites.
- npm run ingest:backfill -- --plan : count missing fingerprints; no note mutation.
- npm run ingest:backfill -- --apply : up to 20 existing nonrejected community/legacy notes per invocation, temporary download, scan, byte/text hashes, update fingerprint metadata. Already fingerprinted notes skipped; failures defer 24h. Report duplicate IDs, do not delete, reupload or change verification state. Original CDN files remain untouched. PDFs outside configured Cloudinary raw paths, invalid or oversized files and scanner failures must be reviewed manually. Exact URL policy may require an explicit audited extension for older asset formats. No near-duplicate guarantee. Repeat until missing count reaches zero; newly uploaded notes need ongoing fingerprinting.
- Future uploads queue fingerprint-community when the flag is enabled. Missed/failed queue dispatch can be recovered by backfill. With flag enabled, community approval requires a passed scan; keep the private worker available before switching the flag on. Existing approved community records are not auto-unpublished by a backfill failure.
- A duplicate report does not imply permission to remove existing student content.

## 3. Configuration (no secrets in Git)
Existing MONGODB_URI, REDIS_URL, GROQ_API_KEY, GEMINI_API_KEY, CLOUD1/2/3_NAME/KEY/SECRET.
Create isolated service account in intended DB using npm run ingest:service-user -- --apply; output is an ID, no password. Set INGESTION_SERVICE_USER_ID from result.
Review each source's terms and actual item-level license evidence. Set INGESTION_APPROVED_FETCH_SOURCES to reviewed IDs only. Optional INGESTION_DISABLED_SOURCES.
Discovery web flags: INGESTION_DISCOVERY_ENABLED, INGESTION_DISCOVERY_WORKER_ENABLED, INGESTION_SCHEDULER_ENABLED (48h), INGESTION_PROCESSING_QUEUE_ENABLED. TAVILY_API_KEY and TAVILY_FREE_PLAN_CONFIRMED, or INGESTION_ZENODO_ENABLED. 
Private worker flags: INGESTION_LOCAL_PROCESSOR_ENABLED, INGESTION_SCANNER_ISOLATED_CONFIRMED, INGESTION_PDF_VALIDATION_ENABLED, INGESTION_AI_ENABLED, INGESTION_AI_DATA_POLICY_CONFIRMED, INGESTION_GROQ_FREE_CONFIRMED / INGESTION_GEMINI_FREE_CONFIRMED. Groq openai/gpt-oss-120b and Gemini gemini-3.1-flash-lite. Use free accounts and verify shared quotas; an internal cap is not a billing guarantee.
Pending notes: INGESTION_PENDING_NOTES_ENABLED. Final approval: INGESTION_IMPORT_APPROVAL_ENABLED, INGESTION_CLOUDINARY_ACCOUNT, INGESTION_CLOUDINARY_FREE_CONFIRMED. All boolean flags require literal true and are disabled by default. Start local worker with npm run ingest:worker.
Enable flags in order, one at a time; first use metadata --plan and --dry-run, then one reviewed fixture. Confirm pending records hidden on Explore/detail/download/API/chat/profile/sitemap. Accept from verification dashboard, confirm Cloudinary upload only after explicit acceptance, then public note. Reject another fixture and ensure retained DB record/no imported asset.

## 4. Recovery
npm run ingest:reconcile -- <noteId> --inspect reports exact pending approval asset presence; uses authenticated Cloudinary metadata only when intent exists. No changes.
For recovery mutations first stop all private processors, drain network operations, pause queue, and ensure no other operator acting. Set INGESTION_RECOVERY_WORKERS_STOPPED=true only then.
- --reset-no-asset resets a pending interrupted/queued/reconcile intent only after confirming no recorded asset exists.
- --remove-orphan explicitly removes only the exact pending import asset in the recorded account, invalidates CDN cache, and resets to failed for a new human Accept. No automatic deletion or publishing; never use for approved notes. If an operation is uncertain, inspect again.
Old queued jobs are fenced by token; after reset they cannot claim a new approval.
Existing community CDN URLs are public independent of application visibility. Private delivery/takedown migration and abandoned direct-upload cleanup remain separate tasks.

## 5. Rollback
Pause both ingestion queues in /dashboard/mq, disable worker/scheduler/pending/approval flags, stop private worker. Do not purge queues or delete notes/assets. Review interrupted intents using recovery procedure. Maintain public route guards if rolling back ingestion implementation. Restore DB only through a reviewed backup/recovery procedure.
Final PR should remain draft until all staging gates pass; no production job has been executed by development.

# CampusNotes ingestion: consolidated release plan

## Release decision
NO MERGE until the end-to-end staging acceptance gates below pass. No production data migration, DNS switch, unreviewed license, or approval bypass is authorized by this plan. Keep the existing Render site and public URLs unchanged. The EC2 deployment is a staging instance until the owner confirms its database and Redis are isolated (or explicitly approves a backed-up migration). Never run staging mutations against an unconfirmed production DB.

## Scope and architecture
One ARM64 EC2 t4g.small, 2 GiB RAM, existing 4 GiB swap. Website and discovery worker remain in PM2. A separate systemd processing service has MemoryMax=1250M, MemorySwapMax=1G, TasksMax=64. Backfill and processor must not scan simultaneously. No new paid services or scanner replacement during this release. Preserve public URLs, existing notes and Cloudinary assets. Generalized academic subjects are in scope; a separate public Open Library taxonomy/UI is a subsequent product decision, not a hidden migration.

## Workstreams and acceptance

### A. Discovery quality (implemented, live verification required)
- Tavily is now a search front end for Wikimedia file records; resolve each batch through the fixed Wikimedia Commons action=query/imageinfo API (url, mime, size, extmetadata). Reject category, browse, collection, missing, non-PDF, oversized, unknown-license and restricted-license results before inserting automatic import candidates.
- Zenodo open record/file metadata provides direct file links, size, creator and license. Restrict automated imports to CC0-1.0, CC-BY-4.0 and CC-BY-SA-4.0; no inference from free availability. Other open license families, MIT/OpenStax/OER/NPTEL and generic link-only catalogs require source-specific adapters/rights policy before automated import. No arbitrary HTML scraping or pre-rights PDF downloads.
- Reserve an initial Zenodo opportunity when both providers enabled, exclude generic subject names, max four candidates per subject, max 20 per run; existing quota/cooldown protections remain. Terminal errors stop the current run.
- Canonical URL dedupe, file and text hashes later. Old unverified search hits remain in DB, hidden from default review; exact matching unreviewed hits may be upgraded with actual metadata. Never delete existing candidates or replace human reviews.
- Author, license hint, PDF URL and item evidence URL prefilled. Metadata is not legal proof or a content scan; human must verify license, author and AI rights before approval. Review course/semester/subject, no automated invented mapping.
- Acceptance: actual Tavily + Commons and Zenodo calls return bounded metadata; reject generic pages, unknown license and non-PDF fixtures; inspect a genuine candidate and confirm source and download link. A provider may legitimately return zero eligible PDFs.

Official API references: https://www.mediawiki.org/wiki/API:Imageinfo and https://developers.zenodo.org/.

### B. Legacy inventory and deduplication (implemented with unresolved records)
- Existing 190 records reference three Cloudinary accounts and two Drive files. Backfill all eligible notes in one bounded sequential process; do not interrupt for individual failed notes. Track retry cooldown, per-note progress, per-batch and final summary. All existing files remain where they are.
- Cloudinary permits narrowly validated encoded legacy filenames and historical PDF-as-image paths; new uploads retain strict intent verification.
- Drive: exact legacy note IDs explicitly allowlisted by owner and Drive API enabled with restricted API key. Use official files.get alt=media endpoint, fixed host, no credential forwarding on redirects, pinned DNS, byte/type/size/malware checks. Set INGESTION_DRIVE_LEGACY_NOTE_IDS and INGESTION_DRIVE_API_KEY in private .env only if access is authorized. Private, inaccessible, or resource-key failures stay unresolved; no bypass.
- Separate encrypted, active content, ClamAV, qpdf, text extraction and killed/timeout error codes. Do not pass unsafe PDFs, set fabricated fingerprints, or delete existing notes. Owner must inspect errors and arrange legitimate clean replacements or other reviewed remediation; replacement requires separate authorization. No automatic rewriting of encrypted PDFs.
- Commands: npm run ingest:backfill -- --plan; npm run ingest:backfill -- --report; npm run ingest:backfill -- --retry-ids comma_separated_24hex_ids (explicitly clears cooldown only for failed un-fingerprinted records); systemd memory-limited --apply-all. Do not launch a second backfill. Full coverage is a hard pending-import gate; partial coverage cannot establish dedupe safety. Textless/scanned files have byte hashes only, not a guarantee of semantic duplicate detection.
- Acceptance: inventory count accurate, successful notes skipped on resume, all unresolved records accounted for, no missing required fingerprints before pending imports.

Drive docs: https://developers.google.com/workspace/drive/api/guides/manage-downloads.

### C. Processing and AI (existing pipeline + targeted control; live acceptance required)
- Set confirmed approved source IDs only after reviewing source policies. Review one real licensed item in /admin/ingestion-review. Save review is not publication.
- Use Dev-only Process reviewed PDFs in MQ Monitor to enqueue bounded processing without further search calls. Enable processing flag only after worker is installed and actual scanner/isolation checks passed.
- Groq primary, Gemini fallback, current internal quotas and rights restrictions retained. Confirm free-plan and AI data-policy flags only after checking provider account settings. No fake success when provider errors or low confidence.
- Acceptance: candidate transitions review -> validated -> classified; provider/attempt counters update; AI failure yields recorded safe code and no publication. Test duplicate rejection and non-PDF rejection. Do not enable pending creation until legacy coverage passes.

### D. Pending note and publication (existing pipeline; live acceptance required)
- Nonprivileged service user created once in intended staging DB; confirm returned ID. Configure actual Cloudinary account name and confirmed free quota.
- Pending note hidden from public routes, no imported Cloudinary asset before human Accept. Accept triggers isolated rescan, quota/signature/storage checks and guarded publication. Confirm pending note stays invisible, one accepted test appears publicly, rejection publishes nothing, and repeated approval creates no duplicate assets.
- No new imported note if full dedupe inventory is missing. Review interrupted approval with reconcile --inspect, never purge blindly.

### E. Operations and resource safety (template + preflight implemented)
- Read-only node scripts/ingestion-preflight.js reports Mongo/Redis connection, Redis eviction policy, fingerprint blockers, service-account existence, required flags and credentials-present booleans without printing secrets. This is not a live provider or publication test.
- Redis must use noeviction and adequate available memory. Change policy in the correct Redis account only after owner confirmation (do not issue CONFIG SET against shared/live Redis blindly). If INFO memory denied, verify in provider dashboard. See https://docs.bullmq.io/guide/going-to-production.
- After backfill finishes, install deploy/campusnotes-ingestion.service to /etc/systemd/system/campusnotes-ingestion.service, daemon-reload, enable --now; only if worker flags and staging destination confirmed. Ensure old PM2 ingestion process absent and transient service not active. Keep PM2 website saved and startup configured separately. Verify actual worker heartbeat, stable service status, memory peak, restart and reboot persistence.
- Dashboard Check health / refresh shows observed heartbeats, scheduler registration, last scheduled run, candidate counts, fingerprint errors and Redis eviction policy; no paid API calls. Not observed/stale is not healthy. The footer is not an ingestion health guarantee.
- Acceptance: no concurrent scanner workers, noeviction confirmed, no OOM, healthy website during scan, worker survives reboot, heartbeats update.

### F. 48-hour scheduler and release (final gates)
- Only after A-E pass, enable INGESTION_SCHEDULER_ENABLED=true with discovery enabled. Confirm the registered BullMQ scheduler and nextAt. Observe an actual scheduled execution (manual Run now proves the worker, not the scheduler). Verify queue pause/resume, quota counters and no duplicate scheduler across restart. Do not compress live schedule to test without isolation.
- Full npm run test:ingestion must pass at final commit. Run targeted EJS rendering and public-route smoke checks; no exposure of pending resources. Record staging logs and explicit acceptance for A-F.
- Merge only on owner approval. Backup DB, preserve existing env credentials/session secret and all URL paths; install HTTPS reverse proxy, verify Nginx, canonical and sitemap, then Cloudflare DNS cutover. Stop competing live workers, avoid double processing. Keep Render rollback until EC2 health verified. No DNS change before merge and release decision.

## Single consolidated staging execution
1. Stop only if an old backfill/processor is actually active; do not interrupt an active scan to pull. Confirm staging DB/Redis and backup. Pull feat/content-ingestion and run npm run test:ingestion.
2. Run node scripts/ingestion-preflight.js (nonzero means blockers, not a server crash); review its output once. Restart PM2 website only with scheduler and publication still disabled.
3. Run the existing memory-limited backfill once using systemd-run --unit=campusnotes-backfill --uid=ubuntu --working-directory=/home/ubuntu/CampusNotes -p MemoryMax=1250M -p MemorySwapMax=1G -p TasksMax=64 --setenv=INGESTION_COMMUNITY_FINGERPRINT_ENABLED=true /usr/bin/node scripts/backfill-fingerprints.js --apply-all. Check dashboard/report after completion. An incomplete exit is expected if unresolved files remain; do not repeatedly restart it.
4. In parallel with backfill, use dashboard discovery only after staging confirmed; review real metadata-backed candidate. Resolve only reported blockers, then install persistent processor and use Process reviewed PDFs. Keep approval and scheduler disabled until respective gates pass.
5. Complete one licensed fixture through pending and approval in staging, then scheduler test, then explicit merge decision.

No claim of live API availability, successful Drive access, full fingerprint coverage, AI success, Redis policy change, reboot or publication until observed on the target environment.

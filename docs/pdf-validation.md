# Phase 3 — secure PDF validation and fingerprinting

Private staging only. No automatic fetch, public note creation, approval or storage upload is enabled. Phase 4/6 must not create Note records until the visibility predicate and pending schema are safe across every public route.

## Requirements and configuration
Use a staging database that supports MongoDB transactions (replica set; Atlas supports this). Use an isolated worker with updated free ClamAV signatures, qpdf (JSON support) and Poppler pdftotext installed, non-root user, bounded CPU/memory and no network for inspection subprocesses at deployment level. The implementation uses time/output limits and strips environment secrets; this is not an OS sandbox. Standard Render image availability has not been verified; if these binaries or isolation are unavailable, keep processing disabled. No paid scanner fallback.
- INGESTION_PDF_VALIDATION_ENABLED=true only after security/runtime review (default off).
- INGESTION_APPROVED_FETCH_SOURCES=... explicitly authorize reviewed source access terms/robots policy, independently of discovery registry. Empty by default. Current policy rejects link-only sources.
- Candidate must have verified rightsStatus, reviewerId, reviewedAt within 30 days, explicit fetchAllowed and redistributionAllowed, exact item license ID and canonical license URL, evidence URL and excerpt, author unless CC0. Only CC0-1.0, CC-BY-4.0 and CC-BY-SA-4.0 supported in this stage. No implied permission from metadata. NC/ND/unknown remain external/review only. Do not set review fields without real rights evidence.
- The authenticated review UI/workflow to populate rightsReview belongs to a later phase. No production record should be manually marked verified merely to make a test pass.
- npm run ingest:validate -- <candidate-id> processes one reviewed candidate. No scheduler, no cloud uploads. Default disabled.

## Security and integrity
HTTPS only, exact host allowlist, IPv4-only DNS pinning with all resolved addresses checked against reserved ranges, redirects manually checked within the same approved source, no forwarded credentials/proxy, bounded DNS and request times, no compressed responses, strict content type and PDF magic. Temporary directory mode 0700 and file mode 0600; finally cleanup. Hard 10 MiB streaming cap regardless of headers; 10 MiB + 1 fails. qpdf structural and active-content checks, ClamAV and bounded pdftotext extraction; parser/scanner failure rejects. Scanner/heuristics cannot guarantee zero malicious content. Require isolated worker before production.
- SHA-256 byte hash and normalized Unicode text hash (only meaningful text); scanned/short documents flag manual review instead of guessing.
- Exact hashes checked against existing Note fingerprints and atomically reserved in ContentFingerprint registry, using Mongo transaction with candidate transition. Concurrent conflicting hash owners are duplicates. Rejected fingerprints remain for suppression. Processing lease allows recovery after interruption.
- Existing notes must be fingerprinted through a separately reviewed backfill path before dedupe is complete. Validation explicitly flags missing coverage. No existing Note downloads or modifications in this phase. Keep this flag a review blocker before pending-note automation is enabled; exact duplicate detection is only as complete as backfill. Semantic/near duplicate detection is not implemented.
- Successful status is validated on DiscoveryCandidate, NOT approved or published on Note. Only safe metadata/hashes stored; extracted sample stays transient. On later approval re-fetch and compare exact bytes; changes require re-review. See upload contract.

## Tests
npm run test:ingestion (mocked network, commands, and DB operations; live scanner and Atlas transactions need staging verification).

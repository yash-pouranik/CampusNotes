# Phase 2 — private metadata discovery

This phase does NOT download PDFs, upload files, create Notes, call AI, schedule jobs or publish anything. It writes only private discovery candidates when explicitly requested.

## Configuration
Use existing MONGODB_URI. Do not commit secrets.
- INGESTION_DISCOVERY_ENABLED=true (default off)
- TAVILY_API_KEY (optional)
- TAVILY_FREE_PLAN_CONFIRMED=true only after owner verifies provider free plan, disables PAYG and dedicates/limits account usage. Internal cap is not a provider billing guarantee.
- INGESTION_ZENODO_ENABLED=true (optional; no key required for public metadata)
- INGESTION_DISABLED_SOURCES=mit-ocw,zenodo (comma-separated IDs)

Check current provider terms and allowed metadata discovery before enabling. The static registry is NOT redistribution or crawl authorization. Unknown hosts are denied. No source PDFs fetched in this phase.

## Commands
- npm run ingest:content -- --plan : local database query plan only; no external calls or candidate/history writes (Mongoose may initialize indexes).
- npm run ingest:content -- --dry-run : real metadata API calls; consumes quota, writes private quota/history/run documents, no candidates or notes saved.
- npm run ingest:content -- --discover : same bounded search, persist up to 20 new private candidates.
Use a staging DB first. A run lease prevents ordinary concurrent runs; Phase 5 will integrate a heartbeat/fencing and the 48h BullMQ scheduler. Manual CLI commands do not imply automatic scheduling.

## Guardrails
20 queries total/run, 10 results/query, 20 new candidates/run; Tavily 320 reserved basic requests per UTC calendar month and Zenodo 80 requests/month. No hidden retries, auto_parameters off, 2 seconds between calls, stop provider on billing/auth/rate-limit/server errors. Query history cooldown 30 days. Exact normalized URLs checked against existing Notes and DiscoveryCandidates, deterministic SHA-256 candidate IDs. Rights review is pending for every result, including open-access metadata. Generic notes have subject hints only, never fabricated semester/university/unit. Query ranking is by approved note count and cooldown, not actual syllabus-unit coverage yet. Curriculum mapping, requested-note prioritization and more dedicated source adapters remain follow-ups.

## References
- https://docs.tavily.com/documentation/api-reference/endpoint/search
- https://www.tavily.com/pricing
- https://developers.zenodo.org/
- https://help.zenodo.org/guides/search/

## Next phase
Follow docs/content-ingestion-upload-contract.md: secure streamed 10 MiB hard cap, item-level license evidence, content hashing, temporary processing, pending-only Note creation, no Cloudinary upload before explicit approval.

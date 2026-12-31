# Phase 4 — academic classification

## Models (owner selected)
- Groq primary: openai/gpt-oss-120b, low reasoning, strict JSON schema.
- Gemini fallback: gemini-3.1-flash-lite, minimal thinking, structured JSON.
- Existing services/ai.js chat and community description paths remain unchanged. New classifyAcademicResource method uses existing credentials with dedicated request options and no tools/grounding.
- No dependency upgrades or paid fallback.

## Safety and configuration
Default OFF. Set INGESTION_AI_ENABLED=true, INGESTION_AI_DATA_POLICY_CONFIRMED=true, and each approved provider's INGESTION_GROQ_FREE_CONFIRMED=true / INGESTION_GEMINI_FREE_CONFIRMED=true only after verifying actual account/project free tier and provider data-processing terms. Existing GROQ_API_KEY / GEMINI_API_KEY reused. Internal limits cannot guarantee zero bills on a paid account. Account limits are shared with other applications and may change. Free Gemini may use submitted content to improve products. Only public licensed educational excerpts explicitly approved for AI processing; no student-uploaded notes, student records, API secrets, author metadata, source URLs, or rights evidence sent. Basic contact redaction is not comprehensive PII detection. Reviewer must set rightsReview.aiProcessingAllowed on verified public material after data-policy review.

## Execution
npm run ingest:classify -- <validated-candidate-id>
The CLI re-fetches and scans a validated candidate using Phase 3 guardrails, compares file/text hashes, and defers if changed or incomplete. Text remains transient; no raw excerpt or prompt stored/logged. Classification is private on DiscoveryCandidate, not a Note approval. Scheduler later invokes this service with stable run IDs; can optimize same-run validated text handoff later to avoid extra download. Cache keyed by content hash, sanitized sample, subject hint and prompt version; 30-day lifetime.

AI suggests title, description, topics, resource type, language, relevance/confidence, and explicit source unit number (nullable). Topics and evidence validated against excerpt. No inferred semester, course, university, license or permission. AI descriptions still require human factual review; scores not calibrated probabilities. Unit labels not curriculum mappings. Do not use generated text as HTML. No publication even on high confidence.

## Quotas and monitoring
Atomic reservation across both providers, 10 attempts/run, 10/day UTC, 160/month UTC. Each failed or invalid response, retry and fallback consumes an attempt. Groq gets at most one retry after 5 seconds for HTTP 408/5xx or recognized transient network/timeout errors. A longer or invalid Retry-After skips the retry. HTTP 429, authentication/billing/client errors and invalid model JSON go directly to Gemini fallback without a same-provider retry. Gemini gets one attempt. A quota denial stops all further requests; the candidate remains deferred. No hidden retry. Output budget 1200 tokens, text excerpt 10000 chars. 10/day is an extra conservative guard for manual runs; scheduler runs every 48h in Phase 5. Attempts record status and provider-reported input/output/reasoning/total tokens; unknown usage flagged; not invoice amounts. MQ dashboard Dev/Admin only. Existing Campus AI usage not tracked by this feature and can still exhaust shared provider quota.
 
## Outstanding prerequisites
Phase 3 scanner isolation and legacy note fingerprint backfill (resumable batches of 20, no reuploads/deletions or status changes, report duplicates) are still pending implementation/runtime verification. Do not enable production ingestion before these, authenticated rights review, curriculum mapping, pending-only Note creation, visibility gates, and staging tests are complete.

## Docs
https://console.groq.com/docs/model/openai/gpt-oss-120b
https://console.groq.com/docs/rate-limits
https://console.groq.com/docs/structured-outputs
https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite
https://ai.google.dev/gemini-api/docs/pricing

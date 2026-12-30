# Ingestion integration CI

The PR workflow runs the existing focused tests first, then runs this independent integration test with a disposable Redis database (DB 15, initially empty) and a local MongoDB single-node replica set. It uses a unique MongoDB database and drops only that database after the run. Do not point it at production or a shared Redis DB.

The test runs the real BullMQ processors, MongoDB transactions, discovery metadata parsing, rights-review routes, PDF streaming/byte hashes, fingerprint ownership transfer, AI validation/budgets/fallback, pending visibility and approved download routes. It checks scheduler registration/removal, duplicate PDF suppression, quota denial with no upload, and successful explicit approval.

Zenodo, DNS/PDF transport, Groq, Gemini and Cloudinary responses are deterministic mocks; no provider keys, live network calls or actual storage writes are needed. ClamAV, qpdf and pdftotext run on an original generated PDF with a test-only signature database. The fixture command adapter never scans external content and does not establish production bubblewrap isolation, current antivirus signatures, real provider behavior, live fingerprint coverage or Cloudinary quota. Those remain separate release checks.

For local runs, provide dedicated services on the exact loopback endpoints below, install `clamav`, `qpdf`, and `poppler-utils`, then run:

```sh
CAMPUSNOTES_INTEGRATION=1 \
MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true' \
REDIS_URL='redis://127.0.0.1:6379/15' \
npm run test:ingestion:integration
```

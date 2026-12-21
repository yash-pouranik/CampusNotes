# Upload and moderation contract (owner-approved scope)

This supersedes earlier ingestion proposals, especially automatic publishing and upload-before-review for imported PDFs.

## Existing community flow
Student creates a note, selects subject/course/semester, uploads a PDF (existing Cloudinary cap: 10 × 1024 × 1024 bytes), and the Note is stored unverified. Admin/Dev review is required before public Explore visibility. Preserve existing legitimate Moderator access unless explicitly changed. The intended rejection behavior is retained, hidden records.

## Automated flow
1. Discovery adapters return private candidates, not public notes.
2. Validate rights, source, relevance, PDF structure and actual file size (maximum 10 MiB), scan and deduplicate. Use temporary bounded processing only; no permanent Cloudinary upload during the job.
3. Gemini/Groq may classify eligible content, never approve it.
4. Create a Note in MongoDB with status: "pending", isVerified: false, origin: "imported", original source URL, rights evidence, file size and fingerprints. Use a service uploader identity, not a real student's identity. Make fileUrl optional for pending imports; original source URL is distinct from hosted fileUrl. No external publication or public note URL access yet.
5. Admin/Dev reviews through the existing verification workflow. Review previews must be authorized; never expose an unreviewed PDF publicly through CampusNotes.
6. Explicit accept triggers fresh source/rights/size/hash validation. If bytes changed, return to pending review. Upload the verified unchanged PDF to the existing Cloudinary account only after approval and quota check, then atomically set status: "approved", isVerified: true and hosted fileUrl. If hosting is disallowed or unavailable, leave pending, or approve a clearly marked original-source link only where permitted. On upload/DB failure keep note hidden and reconcile orphan asset. No paid fallback.
7. Reject sets status: "rejected", isVerified: false, reason/reviewer/time; retain DB record and dedupe suppression. No Cloudinary upload for rejected imports. For existing community files, separate storage cleanup/takedown policy from the retained record.
8. No automatic publication, including for high-confidence AI classifications.

## Hard rules
- Shared MAX_NOTE_BYTES = 10 * 1024 * 1024; validate actual streamed bytes, not only Content-Length. A smaller operational cap is allowed but not larger. Reject oversized files; no split/compression to bypass cap.
- Job-created notes never appear in Explore, search, related notes, most-downloaded, profile/rankings, public detail/download endpoints, API or sitemap until approved. Central visibility predicate; pending/rejected private routes noindex/no-store. Existing public Cloudinary links can bypass application checks for community uploads; address separately using access-controlled storage where supported.
- Current code in routes/notes.js actually deletes rejected notes and tries to delete the Cloudinary file; change to retained rejected state in moderation phase. Current detail/download and related-note queries also lack consistent approval checks. Existing Explore/sitemap uses isVerified != false; migrate safely before tightening.
- Existing client-side PDF/10 MiB validation is in views/notes/upload.ejs; require trusted server-side asset validation as part of integration. Keep existing approved notes/URLs working.
- Existing isModerator middleware accepts Moderator or Dev; explicit isAdmin has been introduced on the feature branch. MQ monitor remains Dev/Admin only; review role migration must not silently revoke existing legitimate reviewers.
- License/source labels reflect actual rights and contributor consent, not blanket CampusNotes ownership.
- Discovery records in Phase 2 are candidates only. Creation of pending Note records belongs to the validated ingestion phase. No scheduler/production enable until tests and owner review.

## Acceptance tests
10 MiB accepted if otherwise valid, 10 MiB + 1 rejected; chunked oversized stream rejected; no paid storage or Cloudinary upload before accept; no public visibility of pending/rejected via any path; rejection retained; retry does not duplicate pending notes; changed upstream PDF must be re-reviewed; failed approval/upload remains hidden; verified accepted note appears in Explore; old approved notes remain accessible; unauthorized review denied.

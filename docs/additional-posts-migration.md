# Additional posts recovery — 28 October 2026

The five newer posts in `src/migration/additional_posts/` and their **39 comments** were appended to the existing production DynamoDB tables in account 523185248252, Region us-east-1. The production API and frontend routing were unchanged. The public catalog now reports **150 posts**.

## Completed checks

- [x] Validated all five API response envelopes, including the JSON-formatted `post.txt`, using the existing migration schemas. Original post/comment/section IDs, Bengali content, dates, image filenames, counters and ordering were preserved. Historical missing statuses default to published; absent comment replies default to empty strings.
- [x] Detected the initial duplicate September comments in the July folder. The owner replaced the July export before import. The corrected batch has 39 unique comments, valid parent references and no warnings or validation issues.
- [x] Preserved all ten original files locally under `.recovery/additional-059c00b8cc48509a965c/`, verifying SHA-256 hashes. Also copied and round-trip verified exact object versions in private encrypted/versioned S3 storage under `batayan-recovery-523185248252-prod/additional-posts/059c00b8cc48509a965c/`. A source manifest is stored with them. Production post/comment PITR was confirmed enabled before importing.
- [x] Imported **44 new records**, with conditional inserts only. Checked all batch keys for conflicts before writing; existing production posts, comments, users, series and jobs were not overwritten or reconciled. The importer makes no catalog-wide scans and does not dispatch AI jobs or modify S3 images.
- [x] Independently verified all 44 records by consistent reads and exact canonical hashes before public detail requests.
- [x] Verified all five posts on the latest catalog page and through `/api/posts/{id}`, including original section IDs and all stored content. Verified every supplied comment through `/api/posts/{id}/comments`. All ten unique referenced images returned HTTP 200 to HEAD requests.
- [x] Passed 30 migration tests, including seven new append-specific cases, and TypeScript checking. Tests cover duplicate-file handling, mismatched IDs/orphan comments, live unrelated data preservation, conflict preflight before writes, repeat imports without changes, verification without writes, and concurrent insert protection.

The batch fingerprint is `059c00b8cc48509a965c`. Private validation/import/verify/public reports are in `migration-reports/additional-059c00b8cc48509a965c-*.json`. All 44 records were newly imported, with zero preexisting matches. The public tests make normal detail GET requests, so visit counters subsequently increased; the first post was read twice during acceptance and each other post once. Public computed `isSeries: false` is checked separately from stored content. No original counters were reset after testing.

The next-day operational/billing review also ran at 8:58 AM America/Chicago on 28 October. Published metrics since cutover reported no Lambda errors/throttles or DynamoDB throttle events. Account spending was $0.019 in the available billing snapshot, subject to billing delays; the $1–$5 budget thresholds and configured email subscriptions were verified again. Normal production capacity was unchanged.

## Commands and live-data precautions

```powershell
# Local source validation; safe after cutover:
node scripts/run-additional-migration.mjs validate

# Only for a reviewed additional batch, before public detail tests:
node scripts/run-additional-migration.mjs import
node scripts/run-additional-migration.mjs verify

# Public acceptance reads increment normal post visits:
node scripts/test-additional-public.mjs
```

The importer targets only the production account/Region/stage above and never overwrites conflicting keys. It preserves and verifies source backups before conditional inserts. An unchanged batch can resume without duplicating exact existing records. If a post has since been read or edited, its visit/version or content fields differ from the source and rerunning import/verification correctly refuses that conflict. **Do not force the source state over live changes.** These scripts are recovery tools, not a synchronization service. If a later batch includes already-live posts, review conflicts and scope the new import deliberately.

The original full-backup recovery commands must not be used to append this batch: they expect an isolated exact recovery baseline and would reject legitimate production data. The new append path reuses validation, identity checks, conditional writes and capacity pacing, but scopes reads/writes to the additional records only. The folder is ignored by Git, including the text export, and excluded from Lambda deployment archives. Runtime application code was unchanged and no deployment was required.

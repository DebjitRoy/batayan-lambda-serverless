# Phase 4: production recovery

Recovery owner: project owner. Source recovery point: **3 June 2026**. Deployment prepared 27 October 2026 from the working tree based on Git revision `e18af5a`; operational changes and dependency updates are in the working tree, not a new commit. Generated manifests contain private information and stay outside Git.

## Deployment

| Resource | Value |
| --- | --- |
| AWS account / Region | 523185248252 / us-east-1 |
| Stack | batayan-serverless-prod |
| Existing public API base | https://d2ou81s2ipgc0n.cloudfront.net/api |
| Recovery gateway | https://7kr60cpdt5.execute-api.us-east-1.amazonaws.com |
| CloudFront | E1SKIR1J0X07R |
| Tables | batayan-serverless-prod-{posts,comments,users,series,jobs} |
| Recovery baseline | 145 posts, 1,344 comments, 4 users; no series/jobs backup |
| Read/write allocation | Posts 15/15, comments 2/2, users 1/1, series 1/1, jobs 3/3; total 22/22 |
| Source backups | Private/versioned/AES256 S3 bucket batayan-recovery-523185248252-prod |
| Ongoing recovery | PITR enabled for 35 days on all five tables |
| Budget | $5/month account-wide; actual spending alerts at $1, $2, $3, $4, $5 to the configured email |

On 28 October, an additional five posts and 39 comments were recovered using conditional append-only imports. The catalog now contains 150 posts. The table above retains the original cutover baseline; see the [additional recovery record](additional-posts-migration.md) for the newer batch and verification.

**Cutover completed 27 October 2026, about 8:15 PM America/Chicago (28 October UTC).** All 1,493 records passed final canonical verification with zero missing/extras/conflicts. PITR restored all 145 posts with matching hashes into a separate table, and that temporary table was deleted. All private and public smoke checks passed and synthetic data was removed. One original post visit was incremented normally by public acceptance testing.

CloudFront's `/api/*` origin is now `7kr60cpdt5.execute-api.us-east-1.amazonaws.com`; the distribution is Deployed. The temporary IAM gate has been removed from all 25 routes, restoring the application's normal Bearer authentication requirements. The existing frontend uses relative `/api` paths. Its default origin, SPA rewrite function, and other behaviors were preserved; `/api/*` caching stays disabled. Existing JWT signing configuration was preserved. The initial public list request completed in 1,446 ms; this single sample is not a production latency percentile.

Initial post-cutover metrics and budget checks are recorded in `monitor.json`. At about 8:17 PM America/Chicago, published samples included seven public Lambda invocations and 779 consumed DynamoDB read units, with no reported Lambda errors/throttles or DynamoDB throttle events. Reported account spending was $0.015 at that billing snapshot; billing data can lag. All five budget thresholds and the configured email recipient were verified. Observation through the first normal traffic period and the next-day account billing review remain operational follow-ups; run the monitor command below again after usage and billing data have arrived.

The next-day review completed at 8:58 AM America/Chicago on 28 October: published metrics since cutover still showed no reported Lambda errors/throttles or DynamoDB throttle events, and the available account spending snapshot was $0.019. All five budget thresholds and the configured email recipient were verified again. Continue ordinary monitoring as real traffic changes; billing data can lag. The private `monitor.json` now contains this later review.

## Execution and evidence

The scripts are one-time recovery operations, not a routine redeployment pipeline. They assume this exact account, stack and distribution. Inspect their private reports before resuming interrupted work. **Do not repeat a backup import, private smoke, freeze or recovery deployment after public writes begin.**

1. `node scripts/phase4-snapshot.mjs`: preserves existing configuration and code; does not overwrite an existing baseline.
2. `node scripts/phase4-deploy.mjs private`: deploys empty production resources, then explicitly locks and verifies all 25 routes with AWS IAM before any real data import.
3. `node scripts/phase4-backup.mjs`: checks source pins, private bucket controls and all-table PITR; uploads originals and verifies exact S3 object versions by SHA-256 round trip.
4. `node scripts/phase4-freeze.mjs`: pauses all 26 legacy Lambda functions. `node scripts/phase4-capacity.mjs import` temporarily reallocates write capacity for import without exceeding 25 write units.
5. Import with explicit account/Region/stage; `import.json` must be complete with 1,493 records and zero missing/extras/issues. The importer refuses conflicts and never overwrites them.
6. `node scripts/phase4-smoke.mjs`: privately tests deployed APIs, migrated-user login, image uploads and actual worker dispatch. Temporary records/object versions are cleaned up; the worker's original environment is restored after testing without paid AI calls.
7. Independently verify after cleanup:

   ```powershell
   npm.cmd run migration:verify -- --source src/migration --account-id 523185248252 --region us-east-1 --stage prod --out migration-reports/phase4/verify.json
   ```

8. `node scripts/phase4-restore-check.mjs`: restores a saved PITR point (after all posts were imported) into a uniquely named temporary on-demand table, compares all 145 post hashes, then deletes that table. It waits for AWS's restorable-point delay. Requires the recorded `restore-point.json` from the controlled import; never invent a point after live changes.
9. `node scripts/phase4-capacity.mjs restore`: restores the normal 22/22 total allocation. `node scripts/phase4-cors.mjs` preserves existing image CORS rules and adds an upload rule scoped to the site's origin; verifies browser preflight.
10. `node scripts/phase4-deploy.mjs public`: requires successful import, final verification, private smoke, private backups and completed restore/cleanup before restoring normal API application authentication.
11. `node scripts/phase4-cutover.mjs`: changes only the existing `/api/*` target, waits for CloudFront deployment and invalidates that path. The legacy stack remains paused and retained because its SPA rewrite CloudFront function is still referenced by the frontend's default behavior.
12. `node scripts/phase4-public-smoke.mjs`: verifies public list/query forwarding, real migrated-user login, authenticated synthetic create/update/delete, original post/section IDs and comments, and frontend deep links. A real detail GET increments visits normally; the report records that increment. All synthetic public records are removed.

Private evidence lives under `migration-reports/phase4/`: `baseline.json`, `backup.json`, `import.json`, `verify.json`, `smoke.json`, `restore-check.json`, `capacity-restore.json`, `image-cors.json`, `api-unlock.json`, `cutover.json`, `public-smoke.json`, `production-release.json`, and `monitor.json`. The release report records deployed code SHA-256 values for all 26 production functions and the source base revision. Baseline/configuration reports can contain secrets. Do not publish them. Windows ACLs restrict the phase4 directory to the executing user and SYSTEM. The unchanged source files and restricted `.recovery/originals/` remain preserved locally as well.

## Testing after cutover

1. Open the site's post list and an existing post; check Bengali content, section order, images and comments. Confirm an old post link opens directly and after refresh.
2. Log in with a recovered account. Create a temporary draft, edit its gist, publish it, upload a cover and section image, and add/reply to a temporary comment. Delete temporary data when finished. Real summary/grammar requests can incur OpenAI charges; the automated worker tests verified dispatch/failure/polling with paid AI disabled.
3. For repeatable synthetic HTTP testing, run `node scripts/phase4-public-smoke.mjs` with the private `MIGRATION_TEST_EMAIL` and `MIGRATION_TEST_PASSWORD` in `.env`. It changes only its own synthetic post, plus one normal visit on an original post. Do not share credentials or test reports containing real records.
4. After normal traffic and again the next day, run `node scripts/phase4-monitor.mjs`. It reads post-cutover Lambda errors/throttles/invocations, DynamoDB consumption/throttles, actual account spending and the five configured budget/email subscriptions. Empty or delayed metrics are not proof of zero activity. Review the private `monitor.json` and AWS Billing console. Billing notifications can lag and do not stop spending.
5. Keep full-catalog list traffic below the declared one request/minute. A single scan measured about 770 strong-read units; the 15 post RCU allocation budgets roughly 12.83 RCU on average at one list/minute. Other reads and bursts consume the remaining capacity. Watch throttles and latency before raising traffic or allocation.

Do not run canonical source verification as a live health check: legitimate visits, comments and edits diverge from the June 3 baseline. Do not rerun the importer to remove those differences. New records are protected by ongoing PITR; the original exports cannot recover them. For an incident, restore into **new** tables, verify and reconcile post-restore writes, then switch application configuration. Fix forward or use a known DynamoDB-compatible application build; the old MongoDB gateway remains unusable without its database.

Runtime dependencies passed `npm audit --omit=dev` after the Zod update. Development tooling still has audit findings. $5 is a budget target, not a guaranteed bill: other account usage, PITR, S3, gateway, CloudFront, logs and AI can incur additional charges. Initial cutover checks do not replace the next-day billing review.

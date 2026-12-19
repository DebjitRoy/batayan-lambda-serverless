# Recovery implementation record

Updated 28 October 2026. Earlier phase sections are historical verification records. See the Phase 4 section and [production runbook](phase4-recovery-runbook.md) for current deployment status.

## Recovery inputs

| Input | Recorded value |
| --- | --- |
| Backup date | **3 June 2026**, confirmed by the owner |
| Recovery-point acceptance | Owner authorized Phase 4 after the readiness review disclosed the June 3 recovery point and missing later changes |
| Monthly budget | **USD 5**, confirmed by the owner |
| Spending alerts | Production budget deployed: actual monthly account spending over $1, $2, $3, $4, and $5; recipient configured in the ignored local `.env` file |
| AWS account and Region | Default profile verified in account 523185248252; owner confirmed existing service Region `us-east-1` |
| Image bucket and access | `bengali-blog-static-uploads`; all 1,123 legacy image URLs accessible; actual synthetic direct/presigned uploads verified |
| Known migrated-user password | Verified successfully using private .env credentials; password is not recorded here |
| Production origin mapping | Distribution E1SKIR1J0X07R is Deployed; /api/* now targets 7kr60cpdt5.execute-api.us-east-1.amazonaws.com / batayan-serverless-prod. Legacy dev origin/configuration retained in the restricted baseline snapshot. |

Phase 2 has restored the supplied backup records into isolated local rehearsal tables; the API's dev tables were not changed. No production deployment/import or real spending alert has been performed. Phase 3 deployed temporary synthetic AWS test resources and removed them after testing. AWS budget notifications use delayed billing data, are not a hard spending cap, and do not guarantee immediate alerts at a dollar boundary. The configured thresholds cover $1 through the agreed $5 budget. Configure additional thresholds if the budget changes. The budget is account-wide, so it includes AWS services beyond this project. See [AWS budget notification behavior](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html).

## Preserved inputs

The three source files were copied to `.recovery/originals/` and verified against the SHA-256 values in the migration plan. The recovery directory is ignored by Git. On Windows, the preservation script restricts directory access to the executing identity and SYSTEM and grants that identity read-only access to the backup copies. It does not overwrite existing copies; differing checksums stop the operation. Original files in `src/migration/` remain unchanged.

Run `npm run recovery:preserve` to recheck. A second local destination can be supplied with `npm run recovery:preserve -- <destination>`. Phase 4 also preserved all three originals in private, encrypted, versioned S3 storage (`batayan-recovery-523185248252-prod/recovery-2026-06-03/sources/`) and verified downloaded object versions against the pinned SHA-256 values. All public access is blocked. These originals do not contain subsequent DynamoDB writes; production tables have continuous point-in-time recovery enabled.

Raw exports and generated private reports are excluded by `.gitignore`. They contain user identifiers and password hashes; synthetic test fixtures contain no copied account records or real password hashes. Ignore rules do not erase previously committed data.

## Contract baseline and implementation

Before persistence replacement, two characterization tests passed against mocked Mongoose handlers: historical post list fields/numbered envelope and comment envelope/parent existence. Their expected shapes are retained in `tests/fixtures/legacy.ts` and the DynamoDB contract suite. Source routes and handler behavior, rather than the older README alone, established the endpoint inventory in the migration plan.

Phase 1 replaces MongoDB in all routed handlers and the asynchronous worker with five tables, IAM-scoped data access, explicit entities, public serializers, conditional updates, version-checked post writes, and transactional series membership. Imported users may retain the legacy `user` role; new registration choices are unchanged. New post statuses remain draft. ID generation/validation remains compatible with 24-hex public identifiers.

Tables use DynamoDB's default encryption with AWS owned keys, avoiding the additional KMS charges associated with selecting AWS managed/customer managed keys. See [AWS encryption options](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/EncryptionAtRest.html).

The live HTTP rehearsal exposed an existing Zod 4 issue: optional fields with defaults were being filled on partial updates. Update schemas now remove top-level create defaults, so changing a gist/title preserves omitted tags, content, counters, replies, and descriptions. Regression tests cover this correction.

Post list search remains a literal case-insensitive substring match over tags. Series search uses Snowball English stemming, stop words, phrases/exclusions, and Unicode tokenization. Representative search tests pass, but exhaustive MongoDB `$text` tokenizer parity has **not** been established against a real MongoDB fixture; this remains a phase 3 release gate. Equal sort keys now use an explicit `_id` tie-break; title ordering uses UTF-8 binary comparison, corresponding to MongoDB's default simple collation. A custom original collection collation, if any, cannot be inferred from the exports.

## Verification

- Baseline: 2 characterization tests passed before replacement.
- Current local verification: **31 tests passed**, including nine DynamoDB Local integration scenarios; `npm run typecheck` passed. Serverless packages for both dev and prod built successfully. The generated production template was checked for retained/protected tables, scoped IAM, table outputs, and the $1–$5 budget thresholds.
- Live HTTP smoke passed for authentication, post/status CRUD, list filtering, comment CRUD/reply, series membership/deletion checks, and actual asynchronous local worker dispatch/polling with paid AI disabled. Synthetic records were removed. The local API is available at `http://localhost:4100`, backed by in-memory DynamoDB Local on port 8000; local worker invocation uses port 4102.
- The deployment archive was inspected: raw backups, `.recovery`, `.local`, and environment files are absent. Explicit package exclusions also protect these paths from future packaging changes.
- The owner supplied the alert recipient, now saved as `BUDGET_ALERT_EMAIL` in the ignored local `.env` file. Production packaging is checked against that recipient; notifications remain inactive until production deployment.
- Integration uses synthetic data in temporary local tables and deletes those tables afterward. S3, Lambda invocation, and OpenAI are mocked; no paid AI calls or production writes occur.
- Production IAM, S3 object accessibility, migrated-user login, missing post-backup changes, and AWS capacity/latency costs remain staging/cutover checks.
- The existing dependency tree has npm audit findings (1 low, 3 moderate, 8 high, 1 critical on inspection), including existing OpenAI and development-tool dependencies. They are not introduced by importing the backup data. A separate dependency/security update is still needed; this change does not silently apply unrelated major SDK upgrades.

## Remaining phase 0 operations

Closed during Phase 4: owner authorization after the recovery-point disclosure, independent off-device backup, production mapping snapshot, and production account/budget review. Account-wide billing still requires review after normal traffic.

## Phase 2 verification

The importer, validator, and canonical verifier are implemented. All 1,493 records passed preflight and consistent-read verification in local stage `rehearsal-1793143176918`. A controlled stop after 37 imports resumed with 1,456 imports/37 matches; subsequent runs imported zero records and matched all 1,493. Separate fixture tables proved edited records and unexpected jobs are refused without overwrites. The public CLI import/verify commands were also exercised successfully.

The full suite now passes **54 tests**, including 23 migration tests; typecheck and Serverless packaging pass. The [Phase 2 runbook](phase2-migration-runbook.md) records the import rules and private report locations. Explicit null section fields and 1,343 empty historical comment titles are preserved rather than converted to new-record defaults. These compatibility rules do not loosen API request validation.

The verified local tables are retained in the in-memory database for inspection and later acceptance tests. They disappear if DynamoDB Local stops; the unchanged source files and private manifests remain on disk. No recovery-point acceptance or AWS/image/password prerequisite is implied by this local rehearsal.

## Phase 3 acceptance

The [Phase 3 testing guide](phase3-testing-guide.md) provides repeatable local, image-audit, AWS-smoke and release-check commands. Regression tests passed 83 cases, and the temporary MongoDB reference passed 32 search/sort comparisons. Restored-data HTTP acceptance checks all imported records, public contracts, auth/error boundaries, concurrency, asynchronous local workers, and logs for leaked credentials.

The owner approved the read-only backup-derived image audit; all 1,123 URLs were accessible. Real AWS tests passed using synthetic data in account 523185248252/us-east-1, unique S3 prefixes, and temporary stacks. Direct/presigned uploads and asynchronous Lambda dispatch were exercised with paid AI disabled. Both the initial diagnostic resources and successful test resources were cleaned up; independent inventory checks found no remaining temporary stacks/tables/Lambdas.

Phase 3 fixed missing-target uploads causing S3 side effects and presigned uploads omitting the public-read ACL used by direct uploads. Packaging excludes all migration inputs, local binaries, reports and development-only reference fixtures. Existing production APIs have not been redeployed.

Measured local list p95 was approximately 0.52 seconds at concurrency four. Each full catalog scan consumed approximately 770 strong-read units. The owner updated the expected traffic to fewer than 1 list request/minute; using 1 as a conservative upper bound averages 12.83 RCU. The proposed post-table read allocation was increased from 10 to 15 RCU (22 read/22 write total across all five tables), without deploying changes. Other reads and burst latency are not covered by that estimate, and actual account billing still requires monitoring.

The owner updated the private test password and the real backed-up-user login passed. The test verified the original user ID/role, rejected an invalid password with 401, and found no password/hash/token leakage. All seven test:release-gates checks now pass with exit code 0. Backup password hashes were not modified. Phase 3 automated acceptance is complete; production cutover remains a separate phase with the manual recovery prerequisites still open.

## Phase 4 readiness review

All seven automated release gates pass. The live CloudFront /api/* origin and existing dev stack were verified read-only. Current us-east-1 DynamoDB metadata shows zero existing provisioned read/write units (five other tables use on-demand billing); the proposed Batayan allocation is 22 read/22 write units. Free-tier eligibility and other service charges still require account-level billing review.

Phase 4 preparation can begin. Public cutover still requires confirmation that the June 3 recovery point is acceptable, verification of an independent off-device backup, a backup/restore method for new DynamoDB writes, and review of the existing dependency-audit findings. These are operational prerequisites, not failures of the automated migration/API tests. No deployment, data import to AWS, or traffic switch was performed during this readiness review.

## Phase 4 execution

The owner authorized Phase 4 if all release gates passed; all seven passed again before production recovery. The old deployment configuration, code artifact, CloudFront routing and Lambda concurrency settings were saved in the ignored, restricted `migration-reports/phase4/` directory. The previous gateway and CloudFront API returned 500 before recovery. All 26 legacy Lambda functions were paused with reserved concurrency zero; the old stack was retained.

The separate `batayan-serverless-prod` stack is deployed in account 523185248252/us-east-1. Its 25 API routes were explicitly set to AWS IAM authorization and verified before importing real records. Runtime DynamoDB access is restricted to the five production tables. The source import completed with 145 posts, 1,344 comments and four users, zero missing/extra/conflicting records. Series and jobs started empty because no backups were supplied.

Private production tests passed real migrated-user login, post/status/section/series/comment CRUD, direct and presigned S3 uploads, and actual asynchronous job dispatch/polling. Paid AI was disabled only during the worker checks, and the original worker configuration was restored. All synthetic records and uploaded object versions were removed. A final independent consistent-read canonical verification runs after that cleanup and before public writes. Normal provisioned capacity is 22 read/22 write units; the temporary import write allocation was removed.

All five tables have 35-day point-in-time recovery enabled and production deletion protection. A restore test targets a new temporary on-demand table, compares all 145 post hashes against the originals, and deletes the temporary table; successful completion is required before the API can be opened. The three source backups were independently read back from private S3 and verified. PITR and S3 storage have separate charges; shortening PITR retention does not reduce its storage billing basis. See [DynamoDB point-in-time recovery](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Point-in-time-recovery.html).

The production dependency vulnerability found in Zod was fixed by updating the locked version. The full Phase 3 local suite passed again (83 regression/integration tests and 32 MongoDB reference comparisons), typecheck passed, and `npm audit --omit=dev` reported zero vulnerabilities. Development-tool audit findings remain separate. The existing image bucket now has an additional site-scoped browser CORS rule for Content-Type on uploads; the original rules were preserved.

Public cutover completed successfully at approximately 8:15 PM America/Chicago on 27 October (28 October UTC). Final verification matched all 1,493 records; the PITR restore matched all 145 post hashes and its temporary table was deleted. Public CloudFront tests passed list/query forwarding, known-user login, authenticated create/update/delete, original post/section IDs and comments, and the existing frontend deep link. The synthetic public post was removed; one real detail visit increment is recorded. The production service is running through the same public URLs. Initial list latency was 1,446 ms for one request, not a percentile benchmark.

Initial published CloudWatch samples showed seven public Lambda invocations with no reported Lambda errors/throttles or DynamoDB throttle events. The $1–$5 notifications and configured recipient were verified; the account spend snapshot was $0.015, subject to billing delays. Observation through normal traffic and the next-day billing review remain follow-ups in the [Phase 4 runbook](phase4-recovery-runbook.md). Never replay the June 3 import over live production writes. Restore to new tables, reconcile later writes, and verify before changing application table configuration. The old MongoDB deployment is not a working rollback target. Keep its stack while CloudFront's default frontend behavior still references its SPA rewrite function.

## Additional recovery — 28 October 2026

The owner supplied five newer API post exports and comment responses. A duplicate July comments file was detected and replaced by the owner before importing. The corrected batch contains **five posts and 39 comments**. All 44 new records were conditionally appended and independently verified by consistent reads; existing production records were not overwritten. Originals were preserved locally and in private versioned/encrypted S3, with SHA-256 round-trip verification. Public API checks passed for every post, section ID and supplied comment, and all ten referenced images were accessible. The public catalog now contains **150 posts**. See the [additional recovery record](additional-posts-migration.md) for source fingerprints, test results and repeat-run precautions.

The next-day billing/operational review completed at 8:58 AM America/Chicago on 28 October. Published metrics since cutover reported no Lambda errors/throttles or DynamoDB throttle events. Available account spending was $0.019, subject to billing delays. The five budget thresholds and configured email subscriptions were verified again. Continue normal monitoring as production traffic changes.

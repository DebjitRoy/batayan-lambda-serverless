# Batayan Serverless APIs

TypeScript AWS Lambda APIs for the Batayan Blog application. The service uses DynamoDB through AWS SDK v3, validates requests with Zod, and stores post images in S3.

## Requirements

- Node.js 22 or newer
- AWS credentials configured for deployment
- DynamoDB Local for local development, or deployed DynamoDB tables
- S3 bucket for blog images

## Setup

```bash
npm ci --legacy-peer-deps
cp .env.example .env
```

Set these values in `.env` or in your deployment environment:

- `POSTS_TABLE`, `COMMENTS_TABLE`, `USERS_TABLE`, `SERIES_TABLE`, `JOBS_TABLE`
- `JWT_SECRET`
- `S3_BUCKET`
- `S3_PUBLIC_BASE_URL`
- `OPENAI_API_KEY`
- `AWS_REGION`
- `DYNAMODB_ENDPOINT` (loopback URL for local development only)
- `BUDGET_ALERT_EMAIL` (optional recipient for production spending alerts)

The existing OpenAI 5 SDK declares an optional Zod 3 peer dependency while this project uses Zod 4 for its own validation. Use `--legacy-peer-deps` to install the locked dependency tree; the OpenAI Zod helper is not used.

MongoDB and `MONGODB_URI` are no longer required. See the [migration plan](docs/dynamodb-migration-plan.md) and [recovery record](docs/recovery-record.md). Data import is a separate phase; deploying this code creates empty tables.

Production recovery and repeatable public API checks are documented in the [Phase 4 runbook](docs/phase4-recovery-runbook.md). Routine deployments must preserve the existing production tables and JWT configuration; do not replay the original backup import over live writes.

## Backup Migration

The [Phase 2 runbook](docs/phase2-migration-runbook.md) describes the validated import mapping, local rehearsal, resumable import, private manifests, and AWS target checks.

The [additional posts recovery record](docs/additional-posts-migration.md) documents the five newer posts and 39 comments appended on 28 October, with commands and safeguards for importing additional exports into live tables.

```bash
npm run migration:validate -- --source src/migration --out migration-reports/validation.json
npm run migration:rehearse
```

Validation needs no database. Rehearsal requires DynamoDB Local on port 8000 and uses isolated tables, leaving the API's dev tables untouched. Import and verification require explicit target account/Region/stage and output-report arguments; use `npm run migration:import -- --help` for details. The importer never overwrites conflicting records or invokes AI jobs.

## Local Development

For the local smoke-test configuration, start DynamoDB Local on port 8000, then run:

```bash
npm run dev:local
```

This command creates the local tables and starts the API on port 4100 with the worker on port 4102. It explicitly selects a loopback database endpoint even when `DYNAMODB_ENDPOINT` is unset or empty, and disables paid OpenAI calls. In a second terminal, run `node scripts/smoke-local.mjs`. Keep both DynamoDB Local and the API running. The endpoint settings apply only to this process, so they do not change AWS deployment configuration.

For manually configured development with other ports or AI enabled, follow the steps below.

Start DynamoDB Local (Docker example):

```bash
docker run --rm -p 127.0.0.1:8000:8000 amazon/dynamodb-local -jar DynamoDBLocal.jar -sharedDb -inMemory
```

Alternatively, download DynamoDB Local from AWS and run its JAR using Java 17 or newer. Keep the loopback port private. The in-memory database is discarded when the process stops.

Create the five local tables, set the values from `.env.example`, then start the API:

```bash
npm run db:local:setup
npm run dev
```

`db:local:setup` accepts only a loopback endpoint and never creates AWS tables. For offline background jobs, `serverless.yml` supplies the worker function name. Summary/grammar requests require an OpenAI key; omit it to test the failed-job path without paid calls. S3 upload tests still require a reachable test bucket unless mocked.

When changing the Offline Lambda port, also set `LAMBDA_ENDPOINT` to match it. For example, use `http://localhost:4102` with `--lambdaPort=4102`. On Windows PowerShell, use `npm.cmd run dev -- --httpPort=4100 --lambdaPort=4102` to forward these options.

Serverless Offline serves the API at:

```text
http://localhost:4000
```

## Test and Build

For the full Phase 3 workflow, see the [acceptance testing guide](docs/phase3-testing-guide.md). With DynamoDB Local running, `npm run test:phase3` runs regression tests, MongoDB reference comparisons, restored-data HTTP acceptance and typecheck. `npm run test:release-gates` reports remaining automated release checks; the real migrated-user login needs private test credentials.

```bash
npm test
npm run test:integration
npm run typecheck
npm run build
```

The integration command requires DynamoDB Local on port 8000 (or `DYNAMODB_ENDPOINT`), creates isolated synthetic-data tables, and deletes them afterward. It tests all handler groups, concurrency, and multi-page reads; S3, Lambda dispatch, and OpenAI are mocked. Unit tests skip this suite unless an endpoint is supplied. Serverless packaging may need its existing login refreshed over the network.

## Deploy

Unset `DYNAMODB_ENDPOINT` (including in `.env`) before packaging/deploying to AWS. Only local/offline use permits an endpoint override. Preserve the production `JWT_SECRET` if existing tokens should remain valid. Use secure deployment environment variables or parameter-store resolution for secrets; do not commit them.

```bash
npm run deploy -- --stage dev
```

CloudFormation provisions five DynamoDB Standard tables and exports their names. Production stage `prod` uses 22 read/22 write capacity units in total; other stages use 5/5 in total. Include all active stages and other account usage when checking free-tier availability. Tables have retention policies, encryption, production deletion protection and production-only 35-day PITR. Production also provisions a private, encrypted, versioned source-backup bucket with all public access blocked. PITR and backup storage have separate charges. Runtime IAM permits data operations only on these five tables and has no access to the recovery bucket; deploy/import credentials are separate.

One dev stage plus prod allocates 27 read and 27 write units, exceeding the plan's 25-unit free allowance assumption. Prefer local development and remove unneeded AWS stages; verify the account's actual allowance before deploying.

For the agreed $5 monthly budget, set `BUDGET_ALERT_EMAIL` and deploy `--stage prod` to create an account-wide AWS Budget with actual-spend alerts over $1, $2, $3, $4, and $5. Without the email, the budget resource is omitted. AWS billing data and email alerts can lag; alerts do not stop spending. Backup/PITR, S3, Lambda, API Gateway, logs, CloudFront, and OpenAI costs must be budgeted separately. No cloud resources or alerts are activated by local setup or packaging.

Remove the stack:

```bash
npm run remove -- --stage dev
```

Removal retains DynamoDB tables. Retained tables can continue to incur provisioned-capacity charges; inspect them explicitly before cleaning up temporary stages. Do not delete production data as part of routine stack cleanup.

The legacy `batayan-serverless-dev` stack is paused following recovery and must remain while the live frontend's default CloudFront behavior references its SPA rewrite function. Follow the Phase 4 runbook before changing that routing or removing the old stack.

## CloudFront SPA Routes

Direct browser links such as:

```text
https://d2ou81s2ipgc0n.cloudfront.net/post/5f942ac89de18f001783af45
```

must load React's `index.html` first. Otherwise CloudFront asks S3 for `/post/5f942ac89de18f001783af45`, and S3 returns `AccessDenied` because that object does not exist.

This project creates a CloudFront Function in `serverless.yml`:

```text
batayan-serverless-dev-spa-rewrite
```

The function rewrites non-API, non-asset browser routes to `/index.html`:

```js
function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (
    uri === '/' ||
    uri.startsWith('/api/') ||
    uri.includes('.')
  ) {
    return request;
  }

  request.uri = '/index.html';
  return request;
}
```

Deploy or update the function:

```bash
npm run deploy -- --stage dev
```

Attach it in AWS Console:

```text
CloudFront -> Distributions -> E1SKIR1J0X07R -> Behaviors
```

Behavior order should be:

```text
/api/*  -> API Gateway origin, no SPA rewrite function
*       -> S3 origin, Viewer request CloudFront Function attached
```

Edit the default `*` behavior:

```text
Function associations -> Viewer request
Function type -> CloudFront Functions
Function -> batayan-serverless-dev-spa-rewrite
```

Save the behavior and wait until the distribution status is `Deployed`.

Then invalidate CloudFront:

```bash
aws cloudfront create-invalidation --distribution-id E1SKIR1J0X07R --paths "/*"
```

Test:

```text
https://d2ou81s2ipgc0n.cloudfront.net/post/5f942ac89de18f001783af45
```

Expected result: CloudFront serves `/index.html`, then React Router renders the post page. API requests such as `/api/posts` are not rewritten.

## Authentication

Register or log in to receive a bearer token. Post mutations and image uploads require:

```text
Authorization: Bearer <token>
```

## Endpoints

### Auth

- `POST /api/auth/register`
- `POST /api/auth/login`

Register body:

```json
{
  "name": "Admin",
  "email": "admin@example.com",
  "password": "change-me-strong",
  "role": "admin"
}
```

Login body:

```json
{
  "email": "admin@example.com",
  "password": "change-me-strong"
}
```

Register / login response:

```json
{
  "user": {
    "id": "user-id",
    "name": "Admin",
    "email": "admin@example.com",
    "role": "admin",
    "createdAt": "2026-06-07T00:00:00.000Z"
  },
  "token": "<jwt-token>"
}
```

### Posts

- `GET /api/posts`
- `GET /api/posts/{postId}`
- `POST /api/posts`
- `PUT /api/posts/{postId}`
- `DELETE /api/posts/{postId}`
- `PUT /api/posts/{postId}/upload`
- `PUT /api/posts/{postId}/sectionupload/{sectionId}`

Protected endpoints require:

```text
Authorization: Bearer <token>
```

#### List posts

Query parameters:

- `search` (string)
- `expanded` (`true` or `false`)
- `sortBy` (`createdAt`, `title`, `visited`, `liked`)
- `sortOrder` (`asc` or `desc`)
- `page` (number)
- `limit` (number)

Response:

```json
{
  "items": [
    {
      "_id": "post-id",
      "title": "A day in Kolkata",
      "postType": "travel",
      "gist": "A short summary",
      "createdAt": "2026-06-07T00:00:00.000Z",
      "visited": 0,
      "liked": 0,
      "photoHero": "no-photo.jpg",
      "gallery": [],
      "content": [],
      "series": null,
      "searchBy": ["kolkata", "travel"],
      "additionalInfo": "",
      "isSeries": false
    }
  ],
  "page": 1,
  "limit": 10,
  "total": 1,
  "totalPages": 1,
  "expanded": false
}
```

#### Get post

Response includes hydrated series data when the post belongs to a series.

```json
{
  "_id": "post-id",
  "title": "A day in Kolkata",
  "postType": "travel",
  "gist": "A short summary",
  "createdAt": "2026-06-07T00:00:00.000Z",
  "visited": 1,
  "liked": 0,
  "photoHero": "https://.../image.jpg",
  "gallery": [],
  "content": [
    {
      "_id": "section-id",
      "header": "Morning",
      "content": "Walked through the old streets.",
      "image": "",
      "imgDescription": "",
      "video": "",
      "videoDescription": ""
    }
  ],
  "series": {
    "seriesId": "507f1f77bcf86cd799439011",
    "title": "Kolkata Travel Notes",
    "part": 1,
    "totalParts": 5,
    "posts": [
      {
        "postId": "post-id",
        "title": "A day in Kolkata",
        "part": 1
      }
    ]
  },
  "searchBy": ["kolkata", "travel"],
  "additionalInfo": ""
}
```

#### Create post body

```json
{
  "title": "A day in Kolkata",
  "postType": "travel",
  "gist": "A short summary",
  "content": [
    {
      "header": "Morning",
      "content": "Walked through the old streets.",
      "image": "",
      "imgDescription": "",
      "video": "",
      "videoDescription": ""
    }
  ],
  "series": {
    "seriesId": "507f1f77bcf86cd799439011",
    "part": 1
  },
  "searchBy": ["kolkata", "travel"],
  "additionalInfo": ""
}
```

Create / update post response: same as get post response above.

#### Delete post response

```json
{
  "deleted": true,
  "id": "post-id"
}
```

#### Upload hero image body

```json
{
  "fileName": "cover.jpg",
  "contentType": "image/jpeg",
  "dataBase64": "<base64-image-data>"
}
```

#### Upload section image body

```json
{
  "fileName": "section.jpg",
  "contentType": "image/jpeg",
  "dataBase64": "<base64-image-data>"
}
```

If `dataBase64` is omitted, the request returns an upload URL and the expected public image URL.

Upload response:

```json
{
  "imageUrl": "https://.../posts/post-id/hero/<uuid>.jpg",
  "uploadUrl": "https://...",
  "post": {
    "_id": "post-id",
    "title": "A day in Kolkata",
    "photoHero": "https://.../posts/post-id/hero/<uuid>.jpg",
    "...": "..."
  }
}
```

### Series

- `GET /api/series`
- `GET /api/series/{seriesId}`
- `POST /api/series`
- `PUT /api/series/{seriesId}`
- `DELETE /api/series/{seriesId}`

Query parameters for list:

- `search` (string)
- `sortBy` (`createdAt`, `title`)
- `sortOrder` (`asc` or `desc`)
- `page` (number)
- `limit` (number)

Create / update series body:

```json
{
  "title": "Kolkata Travel Notes",
  "description": "A five part travel journal.",
  "postType": "travel",
  "searchBy": ["kolkata", "travel"]
}
```

List / get series response:

```json
{
  "items": [
    {
      "_id": "series-id",
      "title": "Kolkata Travel Notes",
      "description": "A five part travel journal.",
      "postType": "travel",
      "searchBy": ["kolkata", "travel"],
      "createdAt": "2026-06-07T00:00:00.000Z",
      "totalParts": 5,
      "posts": [
        {
          "postId": "post-id",
          "title": "A day in Kolkata",
          "part": 1
        }
      ]
    }
  ],
  "page": 1,
  "limit": 10,
  "total": 1,
  "totalPages": 1
}
```

Delete series response:

```json
{
  "deleted": true,
  "id": "series-id"
}
```

### Summary

- `POST /api/summary`

Request body:

```json
{
  "content": "আপনার লেখার পুরো বিষয়বস্তু"
}
```

Response:

```json
{
  "jobId": "job-id",
  "status": "pending"
}
```

### Grammar Check

- `POST /api/grammer-check`
- `GET /api/grammer-check/{jobId}`

Protected endpoint. Requires:

```text
Authorization: Bearer <token>
```

Request body:

```json
{
  "sections": ["আসছে কাল", "তুমি একজন বাংলা ভাষা সম্পাদক।", "হইতেছে"]
}
```

Submit response returns immediately. OpenAI runs in the background.

```json
{
  "jobId": "grammar-check-job-id",
  "status": "pending"
}
```

Poll for status:

```text
GET /api/worker/{jobId}
```

Alias:

```text
GET /api/grammer-check/{jobId}
```

Pending or processing response:

```json
{
  "jobId": "grammar-check-job-id",
  "status": "processing",
  "result": null,
  "error": null,
  "createdAt": "2026-06-27T00:00:00.000Z",
  "updatedAt": "2026-06-27T00:00:00.000Z"
}
```

Completed response has one result item per section. If there is no suggestion for a section, the item is `null`.

```json
{
  "jobId": "grammar-check-job-id",
  "status": "completed",
  "result": [
    {
      "suggestion": "আগামীকাল",
      "reason": "শব্দ হিসেবে বেশি প্রচলিত"
    },
    null,
    {
      "suggestion": "হচ্ছে",
      "reason": "শব্দ হিসেবে বেশি প্রচলিত"
    }
  ],
  "error": null,
  "createdAt": "2026-06-27T00:00:00.000Z",
  "updatedAt": "2026-06-27T00:00:00.000Z"
}
```

### Comments

- `GET /api/posts/{postId}/comments`
- `GET /api/posts/{postId}/comments/{commentId}`
- `POST /api/posts/{postId}/comments`
- `PUT /api/posts/{postId}/comments/{commentId}`
- `PUT /api/posts/{postId}/comments/{commentId}/reply`
- `DELETE /api/posts/{postId}/comments/{commentId}`

Create comment body:

```json
{
  "username": "Reader",
  "title": "Loved this",
  "description": "Thanks for the thoughtful post.",
  "reply": ""
}
```

Reply to comment body:

```json
{
  "reply": "Thanks for reading."
}
```

Get comments response:

```json
{
  "items": [
    {
      "_id": "comment-id",
      "username": "Reader",
      "title": "Loved this",
      "description": "Thanks for the thoughtful post.",
      "createdAt": "2026-06-07T00:00:00.000Z",
      "reply": "",
      "post": "post-id"
    }
  ]
}
```

Get comment response:

```json
{
  "_id": "comment-id",
  "username": "Reader",
  "title": "Loved this",
  "description": "Thanks for the thoughtful post.",
  "createdAt": "2026-06-07T00:00:00.000Z",
  "reply": "",
  "post": "post-id"
}
```

Update comment response: same as get comment response.

Delete comment response:

```json
{
  "deleted": true,
  "id": "comment-id"
}
```
## deployed API url
Serverless deployed in following gateway:
https://us-east-1.console.aws.amazon.com/apigateway/main/develop/routes?api=tch4co3oq4&region=us-east-1&routes=jilrd5m&url=https%3A%2F%2Fus-east-1.console.aws.amazon.com%2Fapigateway%2Fhome%3Fregion%3Dus-east-1%23
 
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/auth/register
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/auth/login
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/series
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/series/{seriesId}
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/series
  PUT - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/series/{seriesId}
  DELETE - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/series/{seriesId}
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts
  PUT - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}
  DELETE - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}
  PUT - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/upload
  PUT - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/sectionupload/{sectionId}
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/comments
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/comments/{commentId}
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/comments
  PUT - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/comments/{commentId}
  PUT - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/comments/{commentId}/reply
  DELETE - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/posts/{postId}/comments/{commentId}
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/summary
  POST - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/grammer-check
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/worker/{jobId}
  GET - https://tch4co3oq4.execute-api.us-east-1.amazonaws.com/api/grammer-check/{jobId}
functions:
  authRegister: batayan-serverless-dev-authRegister (10 MB)
  authLogin: batayan-serverless-dev-authLogin (10 MB)
  listSeries: batayan-serverless-dev-listSeries (10 MB)
  getSeries: batayan-serverless-dev-getSeries (10 MB)
  createSeries: batayan-serverless-dev-createSeries (10 MB)
  updateSeries: batayan-serverless-dev-updateSeries (10 MB)
  deleteSeries: batayan-serverless-dev-deleteSeries (10 MB)
  listPosts: batayan-serverless-dev-listPosts (10 MB)
  getPost: batayan-serverless-dev-getPost (10 MB)
  createPost: batayan-serverless-dev-createPost (10 MB)
  updatePost: batayan-serverless-dev-updatePost (10 MB)
  deletePost: batayan-serverless-dev-deletePost (10 MB)
  uploadPostHero: batayan-serverless-dev-uploadPostHero (10 MB)
  uploadPostSection: batayan-serverless-dev-uploadPostSection (10 MB)
  listComments: batayan-serverless-dev-listComments (10 MB)
  getComment: batayan-serverless-dev-getComment (10 MB)
  createComment: batayan-serverless-dev-createComment (10 MB)
  updateComment: batayan-serverless-dev-updateComment (10 MB)
  replyComment: batayan-serverless-dev-replyComment (10 MB)
  deleteComment: batayan-serverless-dev-deleteComment (10 MB)
  createSummary: batayan-serverless-dev-createSummary (10 MB)
  createGrammerCheck: batayan-serverless-dev-createGrammerCheck (10 MB)
  getGrammerCheck: batayan-serverless-dev-getGrammerCheck (10 MB)
  getWorkerByJobId: batayan-serverless-dev-getWorkerByJobId (10 MB)
  backgroundJobWorker: batayan-serverless-dev-backgroundJobWorker

### Reader contacts
Deploy the contacts function and ContactsTable before enabling sharing. For local development run npm run db:local:setup with DynamoDB Local running. Bearer-authenticated /api/contacts supports GET, POST (name and international phone with +), PUT (also previousPhone) and DELETE (phone in JSON body). Ownership comes from the signed token. No messages are sent by the API.

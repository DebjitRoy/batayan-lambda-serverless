import assert from "node:assert/strict";
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { S3Client, GetPublicAccessBlockCommand, GetBucketVersioningCommand, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient, DescribeContinuousBackupsCommand } from "@aws-sdk/client-dynamodb";
import { loadAdditionalBackup, appendAdditional } from "./migration/additional.js";
import { sha256 } from "./migration/backup.js";
import { DynamoTarget } from "./migration/target.js";

export async function main(args: string[]): Promise<number> {
  const mode = args[0] ?? "validate";
  assert(["validate", "import", "verify"].includes(mode), "Choose validate, import or verify");
  const source = "src/migration/additional_posts", backup = loadAdditionalBackup(source);
  mkdirSync("migration-reports", { recursive: true });
  const output = `migration-reports/additional-${backup.batch}-${mode}.json`;
  const report = { startedAt: new Date().toISOString(), mode, source, batch: backup.batch, status: "running", target: { accountId: "523185248252", region: "us-east-1", stage: "prod" }, files: backup.files, warnings: backup.warnings, issues: backup.issues, posts: backup.records.filter(record => record.collection === "posts").length, comments: backup.records.filter(record => record.collection === "comments").length, imported: 0, matched: 0, verified: 0, preserved: false, offDeviceBackup: false, failure: "", finishedAt: "" };
  const save = () => writeFileSync(output, JSON.stringify(report, null, 2), { mode: 0o600 });
  const target = new DynamoTarget(report.target);
  try {
    assert.equal(backup.issues.length, 0, "Source validation failed; see private report");
    if (mode === "validate") report.status = "validated";
    else {
      await target.inspect(); // Check STS, account, Region, all table identities and keys before any mutation.
      if (mode === "import") {
        const local = `.recovery/additional-${backup.batch}`;
        mkdirSync(local, { recursive: true, mode: 0o700 });
        for (const file of backup.files) {
          const destination = join(local, file.file); mkdirSync(join(local, file.file.split("/")[0]!), { recursive: true, mode: 0o700 });
          if (!existsSync(destination)) copyFileSync(join(source, file.file), destination, constants.COPYFILE_EXCL);
          assert.equal(sha256(readFileSync(destination)), file.sha256);
        }
        report.preserved = true;
        const s3 = new S3Client({ region: report.target.region }), ddb = new DynamoDBClient({ region: report.target.region });
        try {
          const Bucket = "batayan-recovery-523185248252-prod", ExpectedBucketOwner = report.target.accountId;
          const access = await s3.send(new GetPublicAccessBlockCommand({ Bucket, ExpectedBucketOwner }));
          assert(Object.values(access.PublicAccessBlockConfiguration!).every(value => value === true));
          assert.equal((await s3.send(new GetBucketVersioningCommand({ Bucket, ExpectedBucketOwner }))).Status, "Enabled");
          for (const collection of ["posts", "comments"]) {
            const result = await ddb.send(new DescribeContinuousBackupsCommand({ TableName: `batayan-serverless-prod-${collection}` }));
            assert.equal(result.ContinuousBackupsDescription!.PointInTimeRecoveryDescription!.PointInTimeRecoveryStatus, "ENABLED");
          }
          for (const file of backup.files) {
            const bytes = readFileSync(join(local, file.file)), Key = `additional-posts/${backup.batch}/sources/${file.file}`;
            const uploaded = await s3.send(new PutObjectCommand({ Bucket, Key, ExpectedBucketOwner, Body: bytes, ServerSideEncryption: "AES256", ChecksumAlgorithm: "SHA256", Metadata: { sha256: file.sha256 } }));
            const downloaded = await s3.send(new GetObjectCommand({ Bucket, Key, ExpectedBucketOwner, VersionId: uploaded.VersionId }));
            assert.equal(sha256(Buffer.from(await downloaded.Body!.transformToByteArray())), file.sha256);
          }
          await s3.send(new PutObjectCommand({ Bucket, ExpectedBucketOwner, Key: `additional-posts/${backup.batch}/manifest.json`, Body: JSON.stringify({ batch: backup.batch, files: backup.files, warnings: backup.warnings }), ServerSideEncryption: "AES256", ContentType: "application/json" }));
          report.offDeviceBackup = true;
        } finally { s3.destroy(); ddb.destroy(); }
      }
      Object.assign(report, await appendAdditional(backup, target, mode === "import", (imported, matched) => { report.imported = imported; report.matched = matched; save(); }));
      report.status = "complete";
    }
  } catch (error) { report.status = "failed"; report.failure = error instanceof Error ? error.message : "ADDITIONAL_MIGRATION_FAILED"; }
  finally { target.close(); report.finishedAt = new Date().toISOString(); save(); }
  console.log(`Additional migration ${mode}: ${report.status}; posts=${report.posts}; comments=${report.comments}; imported=${report.imported}; matched=${report.matched}; verified=${report.verified}. Report: ${output}`);
  return ["complete", "validated"].includes(report.status) ? 0 : 1;
}

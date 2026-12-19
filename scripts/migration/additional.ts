import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { decodeExtended, itemHash, MigrationError, sha256, validateRecords, type Backup, type Document } from "./backup.js";
import { type MigrationTarget } from "./target.js";

export type AdditionalBackup = Backup & { warnings: string[]; batch: string };
export function loadAdditionalBackup(directory: string): AdditionalBackup {
  const posts: unknown[] = [], comments = new Map<string, Document>(), files: Backup["files"] = [], warnings: string[] = [];
  for (const folder of readdirSync(directory).sort()) {
    if (!/^[a-f\d]{24}$/.test(folder)) throw new MigrationError("INVALID_ADDITIONAL_FOLDER");
    const postFiles = readdirSync(join(directory, folder)).filter(file => /^post\.(json|txt)$/.test(file));
    if (postFiles.length !== 1) throw new MigrationError("ONE_POST_FILE_REQUIRED");
    for (const name of [postFiles[0]!, "comments.json"]) {
      const file = `${folder}/${name}`, bytes = readFileSync(join(directory, file));
      const envelope = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
      if (envelope.success !== true) throw new MigrationError("SOURCE_API_RESPONSE_UNSUCCESSFUL");
      const collection = name === "comments.json" ? "comments" : "posts";
      files.push({ file, collection, count: collection === "posts" ? 1 : envelope.data?.length, bytes: bytes.length, sha256: sha256(bytes) });
      if (collection === "posts") {
        const post = decodeExtended(envelope.data) as Document;
        if (post._id !== folder) throw new MigrationError("POST_FOLDER_ID_MISMATCH");
        posts.push(post);
      } else {
        if (!Array.isArray(envelope.data) || envelope.count !== envelope.data.length) throw new MigrationError("COMMENT_COUNT_MISMATCH");
        for (const raw of envelope.data) {
          const comment = decodeExtended(raw) as Document;
          if (typeof comment._id !== "string") throw new MigrationError("INVALID_COMMENT_ID");
          const previous = comments.get(comment._id);
          if (previous && itemHash(previous) !== itemHash(comment)) throw new MigrationError("CONFLICTING_DUPLICATE_COMMENT");
          if (previous) warnings.push(`Duplicate comment ${comment._id} imported once`);
          else comments.set(comment._id, comment);
          if (comment.post !== folder) warnings.push(`Comment ${comment._id} in ${folder} retains parent ${comment.post}`);
        }
      }
    }
  }
  if (!posts.length) throw new MigrationError("EMPTY_ADDITIONAL_BATCH");
  const validated = validateRecords({ users: [], posts, comments: [...comments.values()] });
  for (const post of validated.records.filter(record => record.collection === "posts")) {
    if (![...comments.values()].some(comment => comment.post === post.id)) warnings.push(`No recovered comments for post ${post.id}`);
  }
  return { ...validated, files, warnings, batch: sha256(JSON.stringify(files.map(file => [file.file, file.sha256]))).slice(0, 20) };
}

// Scope reads and writes to this batch only. Production-wide recovery scans
// would incorrectly treat legitimate live records as extras or conflicts.
export async function appendAdditional(backup: AdditionalBackup, target: MigrationTarget, write: boolean, progress: (imported: number, matched: number) => void = () => {}) {
  if (backup.issues.length) throw new MigrationError("BACKUP_VALIDATION_FAILED");
  await target.inspect();
  const pending = [];
  let imported = 0, matched = 0;
  // Resolve every existing-key conflict before making any new write.
  for (const record of backup.records) {
    const existing = await target.get(record);
    if (!existing) pending.push(record);
    else if (itemHash(existing) !== record.hash) throw new MigrationError("EXISTING_ADDITIONAL_RECORD_CONFLICT");
    else matched++;
  }
  if (!write && pending.length) throw new MigrationError("ADDITIONAL_RECORDS_MISSING");
  for (const record of pending) {
    try { await target.put(record); imported++; }
    catch (error) {
      if (!(error instanceof Error) || error.name !== "ConditionalCheckFailedException") throw error;
      const existing = await target.get(record);
      if (!existing || itemHash(existing) !== record.hash) throw new MigrationError("CONCURRENT_ADDITIONAL_RECORD_CONFLICT");
      matched++;
    }
    progress(imported, matched);
  }
  let verified = 0;
  for (const record of backup.records) {
    const existing = await target.get(record);
    if (!existing || itemHash(existing) !== record.hash) throw new MigrationError("ADDITIONAL_VERIFICATION_FAILED");
    verified++;
  }
  return { imported, matched, verified };
}

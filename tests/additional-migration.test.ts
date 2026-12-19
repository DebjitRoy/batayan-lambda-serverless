import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAdditionalBackup, appendAdditional, type AdditionalBackup } from "../scripts/migration/additional.js";
import { validateRecords, type Document, type RecordToImport } from "../scripts/migration/backup.js";
import { type MigrationTarget } from "../scripts/migration/target.js";
import { post, comment } from "./fixtures/legacy.js";

const temporary: string[] = [];
afterEach(() => { for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function folder(directory: string, value: typeof post, comments: unknown[], extension = "json") {
  const path = join(directory, value._id); mkdirSync(path);
  writeFileSync(join(path, `post.${extension}`), JSON.stringify({ success: true, data: value }));
  writeFileSync(join(path, "comments.json"), JSON.stringify({ success: true, count: comments.length, data: comments }));
}
function directory() { const path = mkdtempSync(join(tmpdir(), "batayan-additional-test-")); temporary.push(path); return path; }
function backup(): AdditionalBackup { return { ...validateRecords({ posts: [post], comments: [comment], users: [] }), files: [], warnings: [], batch: "synthetic" }; }
class Target implements MigrationTarget {
  rows = new Map<string, Document>();
  inspect = vi.fn(async () => {});
  close = vi.fn();
  scan = vi.fn(async function* () { throw new Error("A live append must not scan or validate unrelated production data"); });
  get = vi.fn(async (record: RecordToImport) => this.rows.get(`${record.collection}:${record.id}`));
  put = vi.fn(async (record: RecordToImport) => {
    if (this.rows.has(`${record.collection}:${record.id}`)) throw Object.assign(new Error(), { name: "ConditionalCheckFailedException" });
    this.rows.set(`${record.collection}:${record.id}`, structuredClone(record.item));
  });
}
describe("additional API exports", () => {
  it("loads JSON and txt envelopes, preserving embedded IDs and explicit comment parents while deduplicating exact copies", () => {
    const path = directory(), second = { ...post, _id: "507f1f77bcf86cd799439099" };
    folder(path, post, [comment]); folder(path, second, [comment], "txt");
    const loaded = loadAdditionalBackup(path);
    expect(loaded.issues).toEqual([]);
    expect(loaded.records).toHaveLength(3);
    expect(loaded.records.find(record => record.collection === "comments")?.item.post).toBe(post._id);
    expect(loaded.warnings.some(warning => warning.includes("imported once"))).toBe(true);
    expect(loaded.warnings.some(warning => warning.includes("No recovered comments"))).toBe(true);
    expect(loadAdditionalBackup(path).batch).toBe(loaded.batch);
  });
  it("rejects duplicate comment IDs with different content", () => {
    const path = directory(); folder(path, post, [comment, { ...comment, description: "Conflicting copy" }]);
    expect(() => loadAdditionalBackup(path)).toThrow("CONFLICTING_DUPLICATE_COMMENT");
  });
  it("refuses folder-ID mismatches and orphan parent references", () => {
    const path = directory(); folder(path, post, [{ ...comment, post: "507f1f77bcf86cd799439099" }]);
    expect(loadAdditionalBackup(path).issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "ORPHAN_COMMENT" })]));
    writeFileSync(join(path, post._id, "post.json"), JSON.stringify({ success: true, data: { ...post, _id: comment._id } }));
    expect(() => loadAdditionalBackup(path)).toThrow("POST_FOLDER_ID_MISMATCH");
  });
});
describe("append-only production migration", () => {
  it("imports and verifies only new keys, keeps live unrelated records intact, and reruns without writes", async () => {
    const target = new Target(), live = { _id: "live", visited: 999, title: "Live edited post" };
    target.rows.set("posts:live", structuredClone(live));
    expect(await appendAdditional(backup(), target, true)).toEqual({ imported: 2, matched: 0, verified: 2 });
    expect(target.rows.get("posts:live")).toEqual(live); expect(target.scan).not.toHaveBeenCalled();
    target.put.mockClear();
    expect(await appendAdditional(backup(), target, true)).toEqual({ imported: 0, matched: 2, verified: 2 });
    expect(target.put).not.toHaveBeenCalled();
  });
  it("checks all conflicts before any writes, including a conflict after a missing record", async () => {
    const target = new Target(), records = backup();
    target.rows.set(`comments:${comment._id}`, { ...records.records[1]!.item, reply: "Live reply" });
    await expect(appendAdditional(records, target, true)).rejects.toThrow("EXISTING_ADDITIONAL_RECORD_CONFLICT");
    expect(target.put).not.toHaveBeenCalled();
  });
  it("does not write during verification or after source validation fails", async () => {
    const target = new Target();
    await expect(appendAdditional(backup(), target, false)).rejects.toThrow("ADDITIONAL_RECORDS_MISSING");
    const invalid = backup(); invalid.issues.push({ collection: "comments", code: "ORPHAN_COMMENT" });
    await expect(appendAdditional(invalid, target, true)).rejects.toThrow("BACKUP_VALIDATION_FAILED");
    expect(target.put).not.toHaveBeenCalled();
  });
  it("never overwrites a concurrent insertion between preflight and conditional write", async () => {
    const target = new Target();
    target.put.mockImplementationOnce(async record => {
      target.rows.set(`posts:${record.id}`, { ...record.item, gist: "Concurrent live edit" });
      throw Object.assign(new Error(), { name: "ConditionalCheckFailedException" });
    });
    await expect(appendAdditional(backup(), target, true)).rejects.toThrow("CONCURRENT_ADDITIONAL_RECORD_CONFLICT");
    expect(target.rows.get(`posts:${post._id}`)?.gist).toBe("Concurrent live edit");
  });
});

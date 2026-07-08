import { describe, it, expect } from "bun:test";
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { diffFileVersions, batchDiff } from "../src/diff-parser";

let testId = 0;
async function tmpDir() {
  const d = path.join("/tmp", `test-diff-${++testId}`);
  await rm(d, { recursive: true, force: true });
  await mkdir(d, { recursive: true });
  return d;
}

describe("diffFileVersions", () => {
  it("returns null for identical files", async () => {
    const base = await tmpDir();
    await writeFile(path.join(base, "a.txt"), "line1\nline2\n");
    await writeFile(path.join(base, "b.txt"), "line1\nline2\n");
    const result = await diffFileVersions(
      path.join(base, "a.txt"),
      path.join(base, "b.txt"),
      "rel/path.txt",
    );
    expect(result).toBeNull();
  });

  it("detects added lines", async () => {
    const base = await tmpDir();
    await writeFile(path.join(base, "a.txt"), "line1\n");
    await writeFile(path.join(base, "b.txt"), "line1\nline2\nline3\n");
    const result = await diffFileVersions(
      path.join(base, "a.txt"),
      path.join(base, "b.txt"),
      "rel/path.txt",
    );
    expect(result).toEqual({ path: "rel/path.txt", added: 2, removed: 0 });
  });

  it("detects removed lines", async () => {
    const base = await tmpDir();
    await writeFile(path.join(base, "a.txt"), "line1\nline2\nline3\n");
    await writeFile(path.join(base, "b.txt"), "line1\n");
    const result = await diffFileVersions(
      path.join(base, "a.txt"),
      path.join(base, "b.txt"),
      "rel/path.txt",
    );
    expect(result).toEqual({ path: "rel/path.txt", added: 0, removed: 2 });
  });

  it("treats missing file as empty", async () => {
    const base = await tmpDir();
    await writeFile(path.join(base, "existing.txt"), "hello\nworld\n");
    const result = await diffFileVersions(
      path.join(base, "nonexistent.txt"),
      path.join(base, "existing.txt"),
      "path.txt",
    );
    expect(result).toEqual({ path: "path.txt", added: 2, removed: 0 });
  });
});

describe("batchDiff", () => {
  it("returns diffs for multiple file pairs", async () => {
    const base = await tmpDir();
    await writeFile(path.join(base, "a1.txt"), "old1\n");
    await writeFile(path.join(base, "a2.txt"), "old2\n");
    await writeFile(path.join(base, "b1.txt"), "new1\nnew2\n");
    await writeFile(path.join(base, "b2.txt"), "new2\n");

    const results = await batchDiff([
      {
        before: path.join(base, "a1.txt"),
        after: path.join(base, "b1.txt"),
        relPath: "f1.txt",
      },
      {
        before: path.join(base, "a2.txt"),
        after: path.join(base, "b2.txt"),
        relPath: "f2.txt",
      },
    ]);

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ path: "f1.txt", added: 1, removed: 0 });
  });
});

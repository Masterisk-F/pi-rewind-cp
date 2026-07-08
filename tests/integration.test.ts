import { describe, it, expect } from "bun:test";
import { mkdir, writeFile, readFile, rm, readdir } from "node:fs/promises";
import path from "node:path";
import { SnapshotManager } from "../src/snapshot-manager";

let testId = 0;
async function testDir() {
  const d = path.join("/tmp", `test-integration-${++testId}`);
  await rm(d, { recursive: true, force: true });
  await mkdir(d, { recursive: true });
  return d;
}

/**
 * Simulate a single turn's event cycle:
 *   1. tool_call → saveFileVersion (pre-write)
 *   2. (tool modifies file externally)
 *   3. agent_end → finalizeTurn
 */
async function simulateTurn(
  cwd: string,
  sm: SnapshotManager,
  seedsDir: string,
  seedId: number,
  edits: { relPath: string; preWrite: string | null; postWrite: string }[],
): Promise<void> {
  const tmpDir = path.join(await path.dirname(seedsDir), `.tmp-${seedId}`);

  for (const { relPath, preWrite } of edits) {
    const absPath = path.join(cwd, relPath);
    await mkdir(path.dirname(absPath), { recursive: true });

    if (preWrite !== null) {
      await writeFile(absPath, preWrite);
    }

    await sm.saveFileVersion(absPath, path.join(tmpDir, relPath));
  }

  // Apply post-write contents
  for (const { relPath, postWrite } of edits) {
    const absPath = path.join(cwd, relPath);
    await mkdir(path.dirname(absPath), { recursive: true });
    await writeFile(absPath, postWrite);
  }

  await sm.finalizeTurn(tmpDir, seedsDir, seedId, cwd);
}

describe("event cycle simulation", () => {
  it("write existing file: pre-write saved, diff correct", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });
    await writeFile(path.join(cwd, "a.ts"), "line1\nline2\n");

    // tool_call
    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(path.join(cwd, "a.ts"), path.join(tmp, "a.ts"));

    // tool modifies
    await writeFile(path.join(cwd, "a.ts"), "line1\nline2\nline3\n");

    // agent_end
    const changes = await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    expect(changes).toHaveLength(1);
    expect(changes[0]!.path).toBe("a.ts");
    expect(changes[0]!.added).toBe(1);
    expect(changes[0]!.removed).toBe(0);

    // seed preserves pre-write content
    const seedContent = await readFile(path.join(seedsDir, "1", "a.ts"), "utf8");
    expect(seedContent).toBe("line1\nline2\n");

    // .tmp cleaned up
    await expect(readdir(tmp)).rejects.toThrow();
  });

  it("write new file: .deleted marker created", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });

    // tool_call for new file (doesn't exist yet)
    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(path.join(cwd, "new.ts"), path.join(tmp, "new.ts"));

    // tool creates it
    await writeFile(path.join(cwd, "new.ts"), "created\n");

    const changes = await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    expect(changes).toHaveLength(1);
    expect(changes[0]!.path).toBe("new.ts");
    expect(changes[0]!.added).toBe(1);

    // .deleted marker in seeds
    const seedEntries = await readdir(path.join(seedsDir, "1"));
    expect(seedEntries).toContain("new.ts.deleted");
  });

  it("same file called multiple times: first pre-write preserved", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });
    await writeFile(path.join(cwd, "f.ts"), "original\n");

    // First tool_call (tracked by index.ts via Set<string>)
    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(path.join(cwd, "f.ts"), path.join(tmp, "f.ts"));

    // First tool_call modifies to v2
    await writeFile(path.join(cwd, "f.ts"), "v2\nv2b\n");

    // Second tool_call on same file — skipped (already saved)
    // Only the first tool_call matters

    // Second tool modifies to v3
    await writeFile(path.join(cwd, "f.ts"), "v3\nv3b\nv3c\n");

    await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    // seed should have the pre-write from before v2 (which is "original")
    const seedContent = await readFile(path.join(seedsDir, "1", "f.ts"), "utf8");
    expect(seedContent).toBe("original\n");
  });

  it("no changes: nothing saved, no seed dir", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });
    await writeFile(path.join(cwd, "same.txt"), "unchanged\n");

    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(path.join(cwd, "same.txt"), path.join(tmp, "same.txt"));

    // File content didn't change
    const changes = await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    expect(changes).toEqual([]);
    await expect(readdir(seedsDir)).rejects.toThrow();
  });

  it("linear undo: three turns undone correctly", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });

    // Turn 1: create foo.ts
    await simulateTurn(cwd, sm, seedsDir, 1, [
      { relPath: "x.ts", preWrite: null, postWrite: "x1\n" },
    ]);

    // Turn 2: modify x.ts, create y.ts
    await simulateTurn(cwd, sm, seedsDir, 2, [
      { relPath: "x.ts", preWrite: "x1\n", postWrite: "x2\n" },
      { relPath: "y.ts", preWrite: null, postWrite: "y2\n" },
    ]);

    // Turn 3: modify both
    await simulateTurn(cwd, sm, seedsDir, 3, [
      { relPath: "x.ts", preWrite: "x2\n", postWrite: "x3\n" },
      { relPath: "y.ts", preWrite: "y2\n", postWrite: "y3\n" },
    ]);

    // Current state should be x3, y3
    expect(await readFile(path.join(cwd, "x.ts"), "utf8")).toBe("x3\n");
    expect(await readFile(path.join(cwd, "y.ts"), "utf8")).toBe("y3\n");

    // Undo to seed 1 (pre-turn-1 state = nothing exists)
    await sm.undoToSeed(seedsDir, 1, cwd);

    // Undo desc: seed 3 (x.ts=v2, y.ts=v2)
    //           seed 2 (x.ts=v1, y.ts.deleted)
    //           seed 1 (x.ts.deleted, y.ts.deleted) ← now included with >=
    // Final: both files deleted (pre-turn-1 state)

    await expect(readFile(path.join(cwd, "x.ts"))).rejects.toThrow();
    await expect(readFile(path.join(cwd, "y.ts"))).rejects.toThrow();
  });
});

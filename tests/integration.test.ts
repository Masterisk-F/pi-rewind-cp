import { describe, it, expect } from "bun:test";
import { mkdir, writeFile, readFile, rm, readdir } from "node:fs/promises";
import path from "node:path";
import { SnapshotManager } from "../src/snapshot-manager";
import extension from "../src/index";
import { handleRewind } from "../src/commands/rewind";
import { resolveTreeNavigation, getBranchCheckpointEntries } from "../src/utils/branch-checkpoints";
import { buildBranchToEntry } from "../src/utils/tree-entry";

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
    const absPath = path.isAbsolute(relPath) ? relPath : path.join(cwd, relPath);
    await mkdir(path.dirname(absPath), { recursive: true });

    if (preWrite !== null) {
      await writeFile(absPath, preWrite);
    }

    await sm.saveFileVersion(absPath, path.join(tmpDir, absPath));
  }

  // Apply post-write contents
  for (const { relPath, postWrite } of edits) {
    const absPath = path.isAbsolute(relPath) ? relPath : path.join(cwd, relPath);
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
    const aAbs = path.join(cwd, "a.ts");
    await writeFile(aAbs, "line1\nline2\n");

    // tool_call
    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(aAbs, path.join(tmp, aAbs));

    // tool modifies
    await writeFile(aAbs, "line1\nline2\nline3\n");

    // agent_end
    const changes = await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    expect(changes).toHaveLength(1);
    expect(changes[0]!.path).toBe("a.ts");
    expect(changes[0]!.added).toBe(1);
    expect(changes[0]!.removed).toBe(0);

    // seed preserves pre-write content
    const seedContent = await readFile(path.join(seedsDir, "1", aAbs), "utf8");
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
    const newAbs = path.join(cwd, "new.ts");
    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(newAbs, path.join(tmp, newAbs));

    // tool creates it
    await writeFile(newAbs, "created\n");

    const changes = await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    expect(changes).toHaveLength(1);
    expect(changes[0]!.path).toBe("new.ts");
    expect(changes[0]!.added).toBe(1);

    // .deleted marker in seeds
    const seedDeleted = path.join(seedsDir, "1", newAbs + ".deleted");
    const seedDeletedContent = await readFile(seedDeleted, "utf8");
    expect(seedDeletedContent).toBe("");
  });

  it("same file called multiple times: first pre-write preserved", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });
    const fAbs = path.join(cwd, "f.ts");
    await writeFile(fAbs, "original\n");

    // First tool_call (tracked by index.ts via Set<string>)
    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(fAbs, path.join(tmp, fAbs));

    // First tool_call modifies to v2
    await writeFile(fAbs, "v2\nv2b\n");

    // Second tool_call on same file — skipped (already saved)
    // Only the first tool_call matters

    // Second tool modifies to v3
    await writeFile(fAbs, "v3\nv3b\nv3c\n");

    await sm.finalizeTurn(tmp, seedsDir, 1, cwd);

    // seed should have the pre-write from before v2 (which is "original")
    const seedContent = await readFile(path.join(seedsDir, "1", fAbs), "utf8");
    expect(seedContent).toBe("original\n");
  });

  it("no changes: nothing saved, no seed dir", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });
    const sameAbs = path.join(cwd, "same.txt");
    await writeFile(sameAbs, "unchanged\n");

    const tmp = path.join(base, ".tmp");
    await mkdir(tmp, { recursive: true });
    await sm.saveFileVersion(sameAbs, path.join(tmp, sameAbs));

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

    await expect(readFile(path.join(cwd, "x.ts"))).rejects.toThrow();
    await expect(readFile(path.join(cwd, "y.ts"))).rejects.toThrow();
  });

  it("same-branch undo then redo: forward replay restores intermediate and latest states", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });

    // Turn 1: create x.ts = "v1"
    await simulateTurn(cwd, sm, seedsDir, 1, [
      { relPath: "x.ts", preWrite: null, postWrite: "v1\n" },
    ]);

    // Turn 2: update x.ts = "v2", create y.ts = "y1"
    await simulateTurn(cwd, sm, seedsDir, 2, [
      { relPath: "x.ts", preWrite: "v1\n", postWrite: "v2\n" },
      { relPath: "y.ts", preWrite: null, postWrite: "y1\n" },
    ]);

    // Turn 3: update x.ts = "v3", update y.ts = "y2"
    await simulateTurn(cwd, sm, seedsDir, 3, [
      { relPath: "x.ts", preWrite: "v2\n", postWrite: "v3\n" },
      { relPath: "y.ts", preWrite: "y1\n", postWrite: "y2\n" },
    ]);

    // Undo from 3 down to seed 2 (undo seed 3 and 2 -> back to seed 1 state)
    await sm.undoToSeed(seedsDir, 2, cwd);
    expect(await readFile(path.join(cwd, "x.ts"), "utf8")).toBe("v1\n");
    await expect(readFile(path.join(cwd, "y.ts"))).rejects.toThrow();

    // Redo seed 2 (forward to turn 2 state)
    await sm.redoFromSeed(seedsDir, 2, 2, cwd);
    expect(await readFile(path.join(cwd, "x.ts"), "utf8")).toBe("v2\n");
    expect(await readFile(path.join(cwd, "y.ts"), "utf8")).toBe("y1\n");

    // Redo seed 3 (forward to turn 3 state)
    await sm.redoFromSeed(seedsDir, 3, 3, cwd);
    expect(await readFile(path.join(cwd, "x.ts"), "utf8")).toBe("v3\n");
    expect(await readFile(path.join(cwd, "y.ts"), "utf8")).toBe("y2\n");
  });

  it("cross-branch navigation: undo branch A and redo branch B", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });

    // Turn 1 (Common ancestor): create shared.ts = "initial\n"
    await simulateTurn(cwd, sm, seedsDir, 1, [
      { relPath: "shared.ts", preWrite: null, postWrite: "initial\n" },
    ]);

    // Turn 2 (Branch A): create branchA.ts = "A\n"
    await simulateTurn(cwd, sm, seedsDir, 2, [
      { relPath: "branchA.ts", preWrite: null, postWrite: "A\n" },
    ]);

    // Undo seed 2 (back to common ancestor state) to simulate branch switch
    await sm.undoToSeed(seedsDir, 2, cwd);
    expect(await readFile(path.join(cwd, "shared.ts"), "utf8")).toBe("initial\n");
    await expect(readFile(path.join(cwd, "branchA.ts"))).rejects.toThrow();

    // Turn 3 (Branch B): create branchB.ts = "B\n"
    await simulateTurn(cwd, sm, seedsDir, 3, [
      { relPath: "branchB.ts", preWrite: null, postWrite: "B\n" },
    ]);

    // Currently at Branch B: shared.ts and branchB.ts exist
    expect(await readFile(path.join(cwd, "shared.ts"), "utf8")).toBe("initial\n");
    expect(await readFile(path.join(cwd, "branchB.ts"), "utf8")).toBe("B\n");
    await expect(readFile(path.join(cwd, "branchA.ts"))).rejects.toThrow();

    // Navigate back to Branch A:
    // 1. Undo Branch B (seed 3)
    await sm.undoToSeed(seedsDir, 3, cwd);
    await expect(readFile(path.join(cwd, "branchB.ts"))).rejects.toThrow();

    // 2. Redo Branch A (seed 2)
    await sm.redoFromSeed(seedsDir, 2, 2, cwd);
    expect(await readFile(path.join(cwd, "branchA.ts"), "utf8")).toBe("A\n");
    expect(await readFile(path.join(cwd, "shared.ts"), "utf8")).toBe("initial\n");
  });

  it("rewind command end-to-end: user selects checkpoint -> tree navigation applies file undo", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });

    // Turn 1: create file1.ts = "v1"
    await simulateTurn(cwd, sm, seedsDir, 1, [
      { relPath: "file1.ts", preWrite: null, postWrite: "v1\n" },
    ]);

    // Turn 2: create file2.ts = "v2"
    await simulateTurn(cwd, sm, seedsDir, 2, [
      { relPath: "file2.ts", preWrite: null, postWrite: "v2\n" },
    ]);

    // Construct session entries and branch
    const entries = [
      { id: "u1", parentId: null, type: "message", message: { role: "user", content: "turn 1" } },
      {
        type: "custom",
        customType: "pi-checkpoint",
        data: {
          v: 3,
          kind: "checkpoint",
          turnId: "t1",
          userEntryId: "u1",
          toolEntryId: "tool1",
          seedId: 1,
          prompt: "turn 1",
          fileCount: 1,
          fileChanges: [{ path: "file1.ts", added: 1, removed: 0 }],
          createdAt: "2024-01-01T00:00:00Z",
        },
      },
      { id: "tool1", parentId: "u1", type: "message", message: { role: "toolResult" } },
      { id: "u2", parentId: "tool1", type: "message", message: { role: "user", content: "turn 2" } },
      {
        type: "custom",
        customType: "pi-checkpoint",
        data: {
          v: 3,
          kind: "checkpoint",
          turnId: "t2",
          userEntryId: "u2",
          toolEntryId: "tool2",
          seedId: 2,
          prompt: "turn 2",
          fileCount: 1,
          fileChanges: [{ path: "file2.ts", added: 1, removed: 0 }],
          createdAt: "2024-01-01T00:00:01Z",
        },
      },
      { id: "tool2", parentId: "u2", type: "message", message: { role: "toolResult" } },
    ];

    const branch = buildBranchToEntry(entries, "tool2");
    expect(branch.map((e) => e.id)).toEqual(["u1", "tool1", "u2", "tool2"]);

    // Currently both files exist
    expect(await readFile(path.join(cwd, "file1.ts"), "utf8")).toBe("v1\n");
    expect(await readFile(path.join(cwd, "file2.ts"), "utf8")).toBe("v2\n");

    // Execute handleRewind with user choosing first checkpoint (turn 1)
    let navigatedEntryId = "";
    await handleRewind({
      entries,
      branch,
      select: async (_title, options) => options[0], // selects turn 1 checkpoint (u1)
      navigateTree: async (targetId) => {
        navigatedEntryId = targetId;

        // Simulate session_tree hook execution
        const targetBranch = buildBranchToEntry(entries, targetId);
        const plan = resolveTreeNavigation(entries, branch, targetBranch);

        if (plan.undoTargetSeedId !== undefined) {
          await sm.undoToSeed(seedsDir, plan.undoTargetSeedId, cwd);
        }
        if (plan.redoStartSeedId !== undefined && plan.redoEndSeedId !== undefined) {
          await sm.redoFromSeed(seedsDir, plan.redoStartSeedId, plan.redoEndSeedId, cwd);
        }
      },
    });

    // Verify navigateTree target was u1 (user message, restoring before turn 1)
    expect(navigatedEntryId).toBe("u1");

    // Verify workspace files: both file1.ts and file2.ts were undone (deleted, state before turn 1)
    await expect(readFile(path.join(cwd, "file1.ts"))).rejects.toThrow();
    await expect(readFile(path.join(cwd, "file2.ts"))).rejects.toThrow();
  });

  it("conversational turn: extension records zero-change checkpoint at agent_end", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    await mkdir(cwd, { recursive: true });

    const appendedEntries: { customType: string; data: any }[] = [];
    const eventHandlers = new Map<string, (event: any, ctx: any) => Promise<void>>();

    const mockPi = {
      on: (event: string, handler: any) => {
        eventHandlers.set(event, handler);
      },
      registerCommand: () => {},
      appendEntry: (customType: string, data: any) => {
        appendedEntries.push({ customType, data });
      },
    };

    extension(mockPi as any);

    const sessionFile = path.join(base, "session.jsonl");
    const userEntry = { id: "u1", type: "message", message: { role: "user", content: "Hello world" } };
    const branch = [userEntry];
    const entries = [userEntry];

    const mockCtx = {
      cwd,
      sessionManager: {
        getSessionFile: () => sessionFile,
        getSessionId: () => "session-1",
        getEntries: () => entries,
        getBranch: () => branch,
        getLeafId: () => "u1",
      },
      ui: {
        notify: () => {},
        select: async () => undefined,
      },
    };

    // 1. session_start
    await eventHandlers.get("session_start")?.({} as any, mockCtx);

    // 2. message_start (assistant starts responding)
    await eventHandlers.get("message_start")?.(
      { message: { role: "assistant" } },
      mockCtx,
    );

    // 3. agent_end (no tool calls executed)
    await eventHandlers.get("agent_end")?.({}, mockCtx);

    expect(appendedEntries).toHaveLength(1);
    expect(appendedEntries[0]!.customType).toBe("pi-checkpoint");
    expect(appendedEntries[0]!.data.fileCount).toBe(0);
    expect(appendedEntries[0]!.data.fileChanges).toEqual([]);
    expect(appendedEntries[0]!.data.userEntryId).toBe("u1");
    expect(appendedEntries[0]!.data.prompt).toBe("Hello world");

    // Verify it appears in /rewind options
    const fullEntries = [
      userEntry,
      { type: "custom", customType: "pi-checkpoint", data: appendedEntries[0]!.data },
    ];
    const cps = getBranchCheckpointEntries(fullEntries, branch);
    expect(cps).toHaveLength(1);
    expect(cps[0]!.fileCount).toBe(0);

    let selectedTitle = "";
    let selectedOptions: string[] = [];
    let navigatedId = "";

    await handleRewind({
      entries: fullEntries,
      branch,
      select: async (title, options) => {
        selectedTitle = title;
        selectedOptions = options;
        return options[0];
      },
      navigateTree: async (id) => {
        navigatedId = id;
      },
    });

    expect(selectedTitle).toBe("Rewind to checkpoint:");
    expect(selectedOptions[0]).toContain("No code changes");
    expect(navigatedId).toBe("u1");
  });

  it("external file write: no directory traversal and undo restores file outside cwd", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    const outsideDir = path.join(base, "outside");
    const seedsDir = path.join(base, "seeds");
    const sm = new SnapshotManager();

    await mkdir(cwd, { recursive: true });
    await mkdir(outsideDir, { recursive: true });

    const outsideFile = path.join(outsideDir, "external.txt");

    // Turn 1: Write to an external path outside cwd
    await simulateTurn(cwd, sm, seedsDir, 1, [
      { relPath: outsideFile, preWrite: null, postWrite: "external v1\n" },
    ]);

    // Check that seedsDir contains the mirrored full path, not an escaped path
    expect(await readFile(outsideFile, "utf8")).toBe("external v1\n");

    // Verify .deleted tombstone is in seeds/1/<outsideFile>.deleted
    const seedDeleted = path.join(seedsDir, "1", outsideFile + ".deleted");
    expect(await readFile(seedDeleted, "utf8")).toBe("");

    // Undo seed 1 -> outside file should be removed (created in turn 1)
    await sm.undoToSeed(seedsDir, 1, cwd);
    await expect(readFile(outsideFile)).rejects.toThrow();
  });

  it("parallel writes in one turn: finalized individually per tool_result without duplicate checkpoints or deleted seeds", async () => {
    const base = await testDir();
    const cwd = path.join(base, "cwd");
    await mkdir(cwd, { recursive: true });

    const appendedEntries: { customType: string; data: any }[] = [];
    const eventHandlers = new Map<string, (event: any, ctx: any) => Promise<void>>();

    const mockPi = {
      on: (event: string, handler: any) => {
        eventHandlers.set(event, handler);
      },
      registerCommand: () => {},
      appendEntry: (customType: string, data: any) => {
        appendedEntries.push({ customType, data });
      },
    };

    extension(mockPi as any);

    const sessionFile = path.join(base, "session.jsonl");
    const userEntry = { id: "u1", type: "message", message: { role: "user", content: "write two files" } };
    const branch = [userEntry];
    const entries = [userEntry];

    const mockCtx = {
      cwd,
      sessionManager: {
        getSessionFile: () => sessionFile,
        getSessionId: () => "session-parallel",
        getEntries: () => entries,
        getBranch: () => branch,
        getLeafId: () => "u1",
      },
      ui: {
        notify: () => {},
        select: async () => undefined,
      },
    };

    // 1. session_start
    await eventHandlers.get("session_start")?.({} as any, mockCtx);

    // 2. message_start (assistant starts turn)
    await eventHandlers.get("message_start")?.(
      { message: { role: "assistant" } },
      mockCtx,
    );

    // 3. Two parallel write tool_call events (fired synchronously in prepareToolCall loop)
    await eventHandlers.get("tool_call")?.(
      { toolName: "write", toolCallId: "call_t2", input: { path: "test2.txt", content: "two\n" } } as any,
      mockCtx,
    );
    await eventHandlers.get("tool_call")?.(
      { toolName: "write", toolCallId: "call_t3", input: { path: "test3.txt", content: "three\n" } } as any,
      mockCtx,
    );

    // 4. Tools execute and create files on disk
    await writeFile(path.join(cwd, "test2.txt"), "two\n");
    await writeFile(path.join(cwd, "test3.txt"), "three\n");

    // 5. Fire both tool_result events concurrently (simulates parallel completion race)
    const writeResultEvent = (toolCallId: string, pathStr: string) => ({
      toolName: "write",
      toolCallId,
      input: { path: pathStr },
      content: [{ type: "text", text: "ok" }],
      details: undefined,
      isError: false,
    });

    const p1 = eventHandlers.get("tool_result")!(writeResultEvent("call_t2", "test2.txt") as any, mockCtx);
    const p2 = eventHandlers.get("tool_result")!(writeResultEvent("call_t3", "test3.txt") as any, mockCtx);
    await Promise.all([p1, p2]);

    // 6. Verify: exactly 2 distinct checkpoints (1 per file), no empty duplicate
    const checkpoints = appendedEntries.filter((e) => e.customType === "pi-checkpoint");
    expect(checkpoints).toHaveLength(2);

    expect(checkpoints[0]!.data.fileCount).toBe(1);
    expect(checkpoints[0]!.data.fileChanges[0]!.path).toBe("test2.txt");
    expect(checkpoints[0]!.data.toolCallId).toBe("call_t2");

    expect(checkpoints[1]!.data.fileCount).toBe(1);
    expect(checkpoints[1]!.data.fileChanges[0]!.path).toBe("test3.txt");
    expect(checkpoints[1]!.data.toolCallId).toBe("call_t3");

    // Checkpoint seeds are distinct
    expect(checkpoints[0]!.data.seedId).not.toBe(checkpoints[1]!.data.seedId);
  });
});

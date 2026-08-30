import { describe, it, expect } from "bun:test";
import {
  getBranchCheckpointEntries,
  resolveTreeNavigation,
} from "../src/utils/branch-checkpoints";

describe("getBranchCheckpointEntries", () => {
  it("returns checkpoints matching branch user entries and merges same user entry", () => {
    const entries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "p1", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      // The following two checkpoints share the same userEntryId (u2) so they should be merged
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2", userEntryId: "u2", seedId: 2, prompt: "p2", fileCount: 1, fileChanges: [{ path: "a.ts", added: 2, removed: 0 }], createdAt: "2024-01-01T00:00:01Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t3", userEntryId: "u2", seedId: 3, prompt: "p2", fileCount: 2, fileChanges: [{ path: "a.ts", added: 1, removed: 1 }, { path: "b.ts", added: 5, removed: 0 }], createdAt: "2024-01-01T00:00:02Z" } },
    ];
    const branch = [
      { id: "u1", type: "message", message: { role: "user", content: "hi" } },
      { id: "u2", type: "message", message: { role: "user", content: "hi2" } },
    ];
    const cps = getBranchCheckpointEntries(entries as any, branch);
    
    // 3 raw entries merged into 2
    expect(cps).toHaveLength(2);
    
    expect(cps[0]!.prompt).toBe("p1");
    expect(cps[0]!.seedId).toBe(1);

    const mergedCp = cps[1]!;
    expect(mergedCp.prompt).toBe("p2");
    // Should retain the first seedId of the group (2)
    expect(mergedCp.seedId).toBe(2);
    expect(mergedCp.fileCount).toBe(2);
    expect(mergedCp.fileChanges).toEqual([
      { path: "a.ts", added: 3, removed: 1 },
      { path: "b.ts", added: 5, removed: 0 }
    ]);
  });
});

describe("resolveTreeNavigation", () => {
  const entries = [
    { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", toolEntryId: "tool1", seedId: 1, prompt: "p1", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
    { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2", userEntryId: "u2", toolEntryId: "tool2", seedId: 2, prompt: "p2", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:01Z" } },
    { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t3", userEntryId: "u3", toolEntryId: "tool3", seedId: 3, prompt: "p3", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:02Z" } },
    { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t4", userEntryId: "u4", toolEntryId: "tool4", seedId: 4, prompt: "p4", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:03Z" } },
  ];

  it("linear undo: navigating back on same branch", () => {
    const oldBranch = [{ id: "u1" }, { id: "tool1" }, { id: "u2" }, { id: "tool2" }, { id: "u3" }, { id: "tool3" }];
    const targetBranch = [{ id: "u1" }, { id: "tool1" }];

    const plan = resolveTreeNavigation(entries, oldBranch, targetBranch);
    // Should undo down to seed 2 (seeds 3, 2 are undone)
    expect(plan.undoTargetSeedId).toBe(2);
    expect(plan.redoStartSeedId).toBeUndefined();
    expect(plan.redoEndSeedId).toBeUndefined();
  });

  it("linear redo: navigating forward on same branch", () => {
    const oldBranch = [{ id: "u1" }, { id: "tool1" }];
    const targetBranch = [{ id: "u1" }, { id: "tool1" }, { id: "u2" }, { id: "tool2" }, { id: "u3" }, { id: "tool3" }];

    const plan = resolveTreeNavigation(entries, oldBranch, targetBranch);
    expect(plan.undoTargetSeedId).toBeUndefined();
    expect(plan.redoStartSeedId).toBe(2);
    expect(plan.redoEndSeedId).toBe(3);
  });

  it("cross branch: undo to LCA and redo to target", () => {
    // Branch A: root -> tool1 (seed1) -> tool2 (seed2)
    // Branch B: root -> tool1 (seed1) -> tool4 (seed4)
    const oldBranch = [{ id: "u1" }, { id: "tool1" }, { id: "u2" }, { id: "tool2" }];
    const targetBranch = [{ id: "u1" }, { id: "tool1" }, { id: "u4" }, { id: "tool4" }];

    const plan = resolveTreeNavigation(entries, oldBranch, targetBranch);
    // LCA is seed 1
    // Undo seed 2 (targetSeedId = 2)
    // Redo seed 4 (start = 2, end = 4)
    expect(plan.undoTargetSeedId).toBe(2);
    expect(plan.redoStartSeedId).toBe(2);
    expect(plan.redoEndSeedId).toBe(4);
  });

  it("no-op when navigating to same checkpoint", () => {
    const branch = [{ id: "u1" }, { id: "tool1" }, { id: "u2" }, { id: "tool2" }];
    const plan = resolveTreeNavigation(entries, branch, branch);
    expect(plan).toEqual({});
  });

  it("handles conversational checkpoints without toolEntryId", () => {
    const mixedEntries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "chat 1", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2", userEntryId: "u2", seedId: 2, prompt: "chat 2", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:01Z" } },
    ];
    const oldBranch = [{ id: "u1" }, { id: "a1" }, { id: "u2" }, { id: "a2" }];
    const targetBranch = [{ id: "u1" }, { id: "a1" }];

    const plan = resolveTreeNavigation(mixedEntries, oldBranch, targetBranch);
    expect(plan.undoTargetSeedId).toBe(2);
  });

  it("mid-turn navigation: toolCallId matching distinguishes checkpoints within same turn", () => {
    // Turn 1: chat (seed 1)
    // Turn 2: write file A (call_A, seed 2) + write file B (call_B, seed 3) in same turn
    const sameTurnEntries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "chat 1", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2a", userEntryId: "u2", toolCallId: "call_A", seedId: 2, prompt: "multi write", fileCount: 1, fileChanges: [{ path: "a.txt", added: 1, removed: 0 }], createdAt: "2024-01-01T00:00:01Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2b", userEntryId: "u2", toolCallId: "call_B", seedId: 3, prompt: "multi write", fileCount: 1, fileChanges: [{ path: "b.txt", added: 1, removed: 0 }], createdAt: "2024-01-01T00:00:02Z" } },
    ];

    // Branch currently at the end of turn 2 (both toolResults present)
    const oldBranch = [
      { id: "u1" },
      { id: "a1" },
      { id: "u2" },
      { id: "a2" },
      { id: "trA", type: "message", message: { role: "toolResult", toolCallId: "call_A" } },
      { id: "trB", type: "message", message: { role: "toolResult", toolCallId: "call_B" } },
    ];

    // Target branch is at write #1 only (trA is present, trB is not)
    const targetBranch = [
      { id: "u1" },
      { id: "a1" },
      { id: "u2" },
      { id: "a2" },
      { id: "trA", type: "message", message: { role: "toolResult", toolCallId: "call_A" } },
    ];

    const plan = resolveTreeNavigation(sameTurnEntries, oldBranch, targetBranch);

    // Old branch has seed 1, seed 2, seed 3
    // Target branch has seed 1, seed 2 (seed 3's toolCallId call_B is NOT on target)
    // LCA is seed 2. Undo target is seed 3 (only seed 3 / file B is undone, file A / seed 2 stays)
    expect(plan.undoTargetSeedId).toBe(3);
    expect(plan.redoStartSeedId).toBeUndefined();
  });
});

import { describe, it, expect } from "bun:test";
import { getBranchCheckpointEntries, findLatestBranchCheckpoint } from "../src/utils/branch-checkpoints";

describe("getBranchCheckpointEntries", () => {
  it("returns checkpoints matching branch user entries", () => {
    const entries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "p1", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2", userEntryId: "u2", seedId: 2, prompt: "p2", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:01Z" } },
    ];
    const branch = [
      { id: "u1", type: "message", message: { role: "user", content: "hi" } },
    ];
    const cps = getBranchCheckpointEntries(entries as any, branch);
    expect(cps).toHaveLength(1);
    expect(cps[0]!.prompt).toBe("p1");
  });
});

describe("findLatestBranchCheckpoint", () => {
  it("returns the last matching checkpoint", () => {
    const entries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "p1", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2", userEntryId: "u2", seedId: 2, prompt: "p2", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:02Z" } },
    ];
    const branch = [
      { id: "u1", type: "message", message: { role: "user", content: "h1" } },
      { id: "u2", type: "message", message: { role: "user", content: "h2" } },
    ];
    const cp = findLatestBranchCheckpoint(entries as any, branch);
    expect(cp?.prompt).toBe("p2");
  });
});

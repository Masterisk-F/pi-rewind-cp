import { describe, it, expect } from "bun:test";
import {
  extractCheckpointData,
  filterCheckpointEntries,
  getCheckpointEntries,
  type CheckpointEntry,
} from "../src/checkpoint-entry";

describe("extractCheckpointData", () => {
  it("extracts pi-checkpoint custom entries", () => {
    const entries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "test", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      { type: "message", role: "user", content: "hello" },
    ];
    const data = extractCheckpointData(entries as any);
    expect(data).toHaveLength(1);
  });

  it("returns empty for no checkpoint entries", () => {
    expect(extractCheckpointData([])).toEqual([]);
  });
});

describe("filterCheckpointEntries", () => {
  const valid: CheckpointEntry = {
    v: 3,
    kind: "checkpoint",
    turnId: "t1",
    userEntryId: "u1",
    seedId: 1,
    prompt: "test",
    fileCount: 0,
    fileChanges: [],
    createdAt: "2024-01-01T00:00:00Z",
  };

  it("passes valid checkpoint entry with toolEntryId", () => {
    expect(filterCheckpointEntries([{ ...valid, toolEntryId: "tool-entry-1" }])).toHaveLength(1);
  });

  it("rejects entry with non-string toolEntryId", () => {
    expect(filterCheckpointEntries([{ ...valid, toolEntryId: 123 as any }])).toHaveLength(0);
  });

  it("rejects entry with wrong version (v=2)", () => {
    expect(filterCheckpointEntries([{ ...valid, v: 2 }])).toHaveLength(0);
  });

  it("rejects entry with missing turnId", () => {
    const { turnId, ...rest } = valid;
    expect(filterCheckpointEntries([rest])).toHaveLength(0);
  });

  it("rejects entry with non-number seedId", () => {
    expect(filterCheckpointEntries([{ ...valid, seedId: "1" as any }])).toHaveLength(0);
  });

  it("rejects non-record entries", () => {
    expect(filterCheckpointEntries(["string" as any])).toHaveLength(0);
  });
});

describe("getCheckpointEntries", () => {
  it("extracts and filters checkpoint entries from session entries", () => {
    const entries = [
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t1", userEntryId: "u1", seedId: 1, prompt: "test", fileCount: 0, fileChanges: [], createdAt: "2024-01-01T00:00:00Z" } },
      { type: "custom", customType: "pi-checkpoint", data: { v: 3, kind: "checkpoint", turnId: "t2", userEntryId: "u2", seedId: 2, prompt: "test2", fileCount: 1, fileChanges: [{ path: "a.txt", added: 1, removed: 0 }], createdAt: "2024-01-01T00:00:01Z" } },
      { type: "message", content: "hello" },
    ];
    const cps = getCheckpointEntries(entries as any);
    expect(cps).toHaveLength(2);
  });
});

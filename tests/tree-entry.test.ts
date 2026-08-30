import { describe, it, expect } from "bun:test";
import {
  getTreeEventRecord,
  isTreeEntryRecord,
  buildBranchToEntry,
} from "../src/utils/tree-entry";

describe("getTreeEventRecord", () => {
  it("extracts tree event from simple event", () => {
    const r = getTreeEventRecord({ targetId: "t1", oldLeafId: "o1", newLeafId: "n1" });
    expect(r?.targetId).toBe("t1");
    expect(r?.oldLeafId).toBe("o1");
    expect(r?.newLeafId).toBe("n1");
  });
  it("extracts from preparation object", () => {
    const r = getTreeEventRecord({ preparation: { targetId: "t2", oldLeafId: "o2", userWantsSummary: true } });
    expect(r?.targetId).toBe("t2");
    expect(r?.userWantsSummary).toBe(true);
  });
  it("returns undefined for non-record", () => {
    expect(getTreeEventRecord(null)).toBeUndefined();
  });
});

describe("isTreeEntryRecord", () => {
  it("returns true for object with id", () => {
    expect(isTreeEntryRecord({ id: "e1" })).toBe(true);
    expect(isTreeEntryRecord({ id: "e1", parentId: null })).toBe(true);
  });
  it("returns false for non-records or without id", () => {
    expect(isTreeEntryRecord(null)).toBe(false);
    expect(isTreeEntryRecord({ other: 1 })).toBe(false);
  });
});

describe("buildBranchToEntry", () => {
  it("builds root-to-leaf path correctly", () => {
    const entries = [
      { id: "root", parentId: null },
      { id: "child1", parentId: "root" },
      { id: "child2", parentId: "child1" },
      { id: "fork1", parentId: "root" },
    ];
    const branch = buildBranchToEntry(entries, "child2");
    expect(branch.map((e) => e.id)).toEqual(["root", "child1", "child2"]);
  });

  it("handles empty or missing entry gracefully", () => {
    expect(buildBranchToEntry([], "missing")).toEqual([]);
  });
});

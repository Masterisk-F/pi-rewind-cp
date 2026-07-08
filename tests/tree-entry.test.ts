import { describe, it, expect } from "bun:test";
import { getTreeEventRecord, toTreeEntryRecords } from "../src/utils/tree-entry";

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

describe("toTreeEntryRecords", () => {
  it("filters entries with IDs", () => {
    const result = toTreeEntryRecords([{ id: "1" }, { noId: true }, { id: "2" }]);
    expect(result).toHaveLength(2);
  });
});

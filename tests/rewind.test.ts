import { describe, it, expect, mock } from "bun:test";
import { handleRewind, buildCheckpointItem } from "../src/commands/rewind";
import type { CheckpointEntry } from "../src/checkpoint-entry";

describe("buildCheckpointItem", () => {
  it("formats entry with no changes", () => {
    const cp: CheckpointEntry = {
      v: 3,
      kind: "checkpoint",
      turnId: "t1",
      userEntryId: "u1",
      seedId: 1,
      prompt: "first prompt",
      fileCount: 0,
      fileChanges: [],
      createdAt: "2024-01-01T00:00:00Z",
    };
    expect(buildCheckpointItem(cp)).toContain("No code changes");
  });

  it("formats entry with 1 file change", () => {
    const cp: CheckpointEntry = {
      v: 3,
      kind: "checkpoint",
      turnId: "t1",
      userEntryId: "u1",
      seedId: 1,
      prompt: "edit prompt",
      fileCount: 1,
      fileChanges: [{ path: "src/a.ts", added: 3, removed: 1 }],
      createdAt: "2024-01-01T00:00:00Z",
    };
    const item = buildCheckpointItem(cp);
    expect(item).toContain("src/a.ts");
    expect(item).toContain("+3");
    expect(item).toContain("-1");
  });

  it("formats entry with multiple file changes", () => {
    const cp: CheckpointEntry = {
      v: 3,
      kind: "checkpoint",
      turnId: "t1",
      userEntryId: "u1",
      seedId: 1,
      prompt: "multi prompt",
      fileCount: 2,
      fileChanges: [
        { path: "src/a.ts", added: 3, removed: 0 },
        { path: "src/b.ts", added: 2, removed: 5 },
      ],
      createdAt: "2024-01-01T00:00:00Z",
    };
    const item = buildCheckpointItem(cp);
    expect(item).toContain("2 files changed");
    expect(item).toContain("+5");
    expect(item).toContain("-5");
  });
});

describe("handleRewind", () => {
  const branch = [
    { id: "u1", type: "message", message: { role: "user", content: "first" } },
    { id: "u2", type: "message", message: { role: "user", content: "second" } },
  ];

  const entries = [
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
        prompt: "first prompt",
        fileCount: 1,
        fileChanges: [{ path: "a.ts", added: 1, removed: 0 }],
        createdAt: "2024-01-01T00:00:00Z",
      },
    },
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
        prompt: "second prompt",
        fileCount: 1,
        fileChanges: [{ path: "b.ts", added: 2, removed: 0 }],
        createdAt: "2024-01-01T00:00:01Z",
      },
    },
  ];

  it("notifies warning when no checkpoints are available", async () => {
    let notifiedMsg = "";
    let notifiedType = "";
    await handleRewind({
      entries: [],
      branch: [],
      notify: (msg, type) => {
        notifiedMsg = msg;
        notifiedType = type ?? "info";
      },
      navigateTree: async () => {},
    });
    expect(notifiedMsg).toBe("No checkpoints available");
    expect(notifiedType).toBe("warning");
  });

  it("notifies error when select UI is missing", async () => {
    let notifiedMsg = "";
    let notifiedType = "";
    await handleRewind({
      entries,
      branch,
      notify: (msg, type) => {
        notifiedMsg = msg;
        notifiedType = type ?? "info";
      },
      navigateTree: async () => {},
    });
    expect(notifiedMsg).toBe("No UI available for selection");
    expect(notifiedType).toBe("error");
  });

  it("does nothing when user cancels selection", async () => {
    let navigated = false;
    await handleRewind({
      entries,
      branch,
      select: async () => undefined,
      navigateTree: async () => {
        navigated = true;
      },
    });
    expect(navigated).toBe(false);
  });

  it("calls navigateTree with userEntryId even when toolEntryId is present", async () => {
    let targetId = "";
    await handleRewind({
      entries,
      branch,
      select: async (_title, options) => options[0], // selects first checkpoint (u1 / tool1)
      navigateTree: async (id) => {
        targetId = id;
      },
    });
    expect(targetId).toBe("u1");
  });

  it("calls navigateTree with userEntryId if toolEntryId is absent", async () => {
    const entriesWithoutTool = [
      {
        type: "custom",
        customType: "pi-checkpoint",
        data: {
          v: 3,
          kind: "checkpoint",
          turnId: "t1",
          userEntryId: "u1",
          seedId: 1,
          prompt: "prompt without tool",
          fileCount: 0,
          fileChanges: [],
          createdAt: "2024-01-01T00:00:00Z",
        },
      },
    ];
    let targetId = "";
    await handleRewind({
      entries: entriesWithoutTool,
      branch,
      select: async (_title, options) => options[0],
      navigateTree: async (id) => {
        targetId = id;
      },
    });
    expect(targetId).toBe("u1");
  });

  it("ensures navigation target is semantically a user message entry on branch", async () => {
    let navigatedId = "";
    await handleRewind({
      entries,
      branch,
      select: async (_title, options) => options[0],
      navigateTree: async (id) => {
        navigatedId = id;
      },
    });

    const targetEntry = branch.find(
      (e) => (e as Record<string, unknown>).id === navigatedId,
    ) as Record<string, unknown> | undefined;

    expect(targetEntry).toBeDefined();
    expect(targetEntry?.type).toBe("message");
    expect((targetEntry?.message as Record<string, unknown>)?.role).toBe("user");
  });

  it("notifies error when navigateTree throws", async () => {
    let notifiedMsg = "";
    let notifiedType = "";
    await handleRewind({
      entries,
      branch,
      select: async (_title, options) => options[0],
      notify: (msg, type) => {
        notifiedMsg = msg;
        notifiedType = type ?? "info";
      },
      navigateTree: async () => {
        throw new Error("tree error");
      },
    });
    expect(notifiedMsg).toContain("Navigation failed: tree error");
    expect(notifiedType).toBe("error");
  });
});

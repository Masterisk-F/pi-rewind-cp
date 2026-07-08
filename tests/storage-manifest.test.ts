import { describe, it, expect } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { writeCheckpointStorageManifest, readCheckpointStorageManifest, isCheckpointStorageManifest } from "../src/storage-manifest";
import { getManifestPath } from "../src/resolver";

const TEST_ROOT = path.join(os.homedir(), ".pi", "agent", "pi-rewind-cow", "test", "manifest");

async function clean() {
  await rm(TEST_ROOT, { recursive: true, force: true });
  await mkdir(TEST_ROOT, { recursive: true });
}

describe("write/read manifest", () => {
  it("writes and reads manifest", async () => {
    await clean();
    const sessionDir = path.join(TEST_ROOT, "session-1");
    const manifest = {
      version: 3,
      sessionId: "sid-1",
      sessionFile: "/path/to/session.jsonl",
      cwd: "/home/tatu/project",
      firstUserMessage: "add tests",
      createdAt: "2024-01-01T00:00:00Z",
      updatedAt: "2024-01-01T01:00:00Z",
    };
    await writeCheckpointStorageManifest(sessionDir, manifest);
    const read = await readCheckpointStorageManifest(sessionDir);
    expect(read).toBeDefined();
    expect(read!.sessionId).toBe("sid-1");
    expect(read!.firstUserMessage).toBe("add tests");
  });

  it("returns undefined for non-existent manifest", async () => {
    await clean();
    const result = await readCheckpointStorageManifest(path.join(TEST_ROOT, "non-existent"));
    expect(result).toBeUndefined();
  });
});

describe("isCheckpointStorageManifest", () => {
  it("validates correct manifest", () => {
    expect(isCheckpointStorageManifest({
      version: 3,
      sessionId: "s",
      sessionFile: "f",
      cwd: "d",
      firstUserMessage: "m",
      createdAt: "2024-01-01",
      updatedAt: "2024-01-01",
    })).toBe(true);
  });

  it("rejects wrong version", () => {
    expect(isCheckpointStorageManifest({
      version: 1,
      sessionId: "s",
      sessionFile: "f",
      cwd: "d",
      firstUserMessage: "m",
      createdAt: "2024-01-01",
      updatedAt: "2024-01-01",
    } as any)).toBe(false);
  });

  it("rejects missing fields", () => {
    expect(isCheckpointStorageManifest({ version: 3 })).toBe(false);
  });
});

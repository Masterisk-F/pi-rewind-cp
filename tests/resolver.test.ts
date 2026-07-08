import { describe, it, expect } from "bun:test";
import path from "node:path";
import {
  getCheckpointRoot,
  getSessionDir,
  getSeedPath,
  getManifestPath,
  getLockDir,
  getTmpDir,
} from "../src/resolver";

describe("resolver", () => {
  const sessionFile = "/home/tatu/.pi/agent/sessions/some-session-id.jsonl";

  it("getCheckpointRoot returns pi-rewind-cow directory", () => {
    const root = getCheckpointRoot();
    expect(root).toContain(".pi");
    expect(root).toContain("pi-rewind-cow");
    expect(root).toContain("seeds");
  });

  it("getSessionDir extracts session id from file path", () => {
    const dir = getSessionDir(sessionFile);
    expect(dir).toContain("some-session-id");
    expect(dir.startsWith(getCheckpointRoot())).toBe(true);
  });

  it("getSeedPath builds path for a given seed ID", () => {
    const sessionDir = getSessionDir(sessionFile);
    const seedPath = getSeedPath(sessionDir, 5);
    expect(seedPath).toBe(path.join(sessionDir, "5"));
  });

  it("getManifestPath returns path under session dir", () => {
    const sessionDir = getSessionDir(sessionFile);
    const manifestPath = getManifestPath(sessionDir);
    expect(manifestPath).toBe(path.join(sessionDir, "manifest.json"));
  });

  it("getLockDir returns lock dir under session dir", () => {
    const sessionDir = getSessionDir(sessionFile);
    const lockDir = getLockDir(sessionDir);
    expect(lockDir).toBe(path.join(sessionDir, ".pi-rewind-cow-lock"));
  });

  it("getTmpDir returns .tmp under session dir", () => {
    const sessionDir = getSessionDir(sessionFile);
    const tmpDir = getTmpDir(sessionDir);
    expect(tmpDir).toBe(path.join(sessionDir, ".tmp"));
  });
});

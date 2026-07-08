import { mkdir } from "node:fs/promises";
import { execSync } from "node:child_process";
import path from "node:path";
import { SnapshotManager } from "./snapshot-manager";
import { getSessionDir, getCheckpointRoot } from "./resolver";

/** Provider interface for managing SnapshotManager instances by session id. */
export interface SnapshotProvider {
  getSnapshot(sessionId: string): SnapshotManager | undefined;
  setSnapshot(sessionId: string, sm: SnapshotManager): void;
  deleteSnapshot(sessionId: string): void;
}

/** Default production adapter backed by an in-memory Map. */
export function createDefaultSnapshotProvider(): SnapshotProvider {
  const snapshots = new Map<string, SnapshotManager>();
  return {
    getSnapshot(id: string) { return snapshots.get(id); },
    setSnapshot(id: string, sm: SnapshotManager) { snapshots.set(id, sm); },
    deleteSnapshot(id: string) { snapshots.delete(id); },
  };
}

/** Bind a session to a SnapshotManager, creating or retrieving existing. */
export async function bindSessionSnapshotManager(
  sessionId: string,
  sessionFile: string,
  cwd: string,
  providers: SnapshotProvider,
): Promise<SnapshotManager | undefined> {
  const existing = providers.getSnapshot(sessionId);
  if (existing) return existing;

  const sessionDir = getSessionDir(sessionFile);
  await mkdir(sessionDir, { recursive: true });

  const sm = new SnapshotManager();
  providers.setSnapshot(sessionId, sm);
  return sm;
}

/** Clone a session's seed directory to a new session (for fork/clone). */
export async function cloneSessionSeeds(
  sourceSessionFile: string,
  targetSessionFile: string,
): Promise<void> {
  const sourceDir = getSessionDir(sourceSessionFile);
  const targetDir = getSessionDir(targetSessionFile);
  await mkdir(path.dirname(targetDir), { recursive: true });
  execSync(`cp -r --reflink=auto ${shellEscape(sourceDir)} ${shellEscape(targetDir)}`, {
    stdio: "pipe",
  });
}

/** Remove a session's seed directory entirely. */
export async function deleteSessionSeeds(sessionFile: string): Promise<void> {
  const sessionDir = getSessionDir(sessionFile);
  const { rm } = await import("node:fs/promises");
  await rm(sessionDir, { recursive: true, force: true });
}

function shellEscape(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

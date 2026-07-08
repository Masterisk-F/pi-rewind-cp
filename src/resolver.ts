import path from "node:path";
import os from "node:os";

const LOCK_DIR_NAME = ".pi-rewind-cow-lock";

const SESSIONS_ROOT_DIR = "seeds";

/** Root directory for all session checkpoint seeds. */
export function getCheckpointRoot(): string {
  return path.join(os.homedir(), ".pi", "agent", "pi-rewind-cow", SESSIONS_ROOT_DIR);
}

/** Resolve the session directory for a given session file. */
export function getSessionDir(sessionFile: string): string {
  const base = path.basename(sessionFile, ".jsonl");
  return path.join(getCheckpointRoot(), base);
}

/** Resolve the seed path for a given session directory and seed ID. */
export function getSeedPath(sessionDir: string, seedId: number): string {
  return path.join(sessionDir, String(seedId));
}

/** Resolve the manifest path for a given session directory. */
export function getManifestPath(sessionDir: string): string {
  return path.join(sessionDir, "manifest.json");
}

/** Resolve the lock directory for a given session directory. */
export function getLockDir(sessionDir: string): string {
  return path.join(sessionDir, LOCK_DIR_NAME);
}

/** Resolve the temporary pre-write directory for a given session directory. */
export function getTmpDir(sessionDir: string): string {
  return path.join(sessionDir, ".tmp");
}

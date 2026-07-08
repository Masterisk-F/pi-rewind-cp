import { mkdir, rmdir, stat, rm, utimes } from "node:fs/promises";
import path from "node:path";

const LOCK_DIR_NAME = ".pi-rewind-cow-lock";
const STALE_MS = 30_000;
const POLL_INTERVAL_MS = 50;
const LOCK_ACQUIRE_TIMEOUT_MS = 60_000;
const LOCK_HEARTBEAT_MS = 10_000;

function isNodeError(value: unknown): value is Error & { code: string } {
  return value instanceof Error && "code" in value;
}

function lockTimeoutMessage(lockPath: string, timeoutMs: number): string {
  return `Timed out after ${timeoutMs}ms waiting for lock at ${lockPath}`;
}

/**
 * Acquire an exclusive filesystem lock using atomic mkdir.
 * If the lock is stale (older than 30s), it is broken automatically.
 */
export async function acquire(lockPath: string, timeoutMs: number): Promise<void> {
  const startedAt = Date.now();
  while (true) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error(lockTimeoutMessage(lockPath, timeoutMs));
    }
    try {
      await mkdir(lockPath);
      return;
    } catch (err) {
      if (!isNodeError(err) || (err.code !== "EEXIST" && err.code !== "EPERM")) throw err;

      let s;
      try {
        s = await stat(lockPath);
      } catch (statErr) {
        if (isNodeError(statErr) && statErr.code === "ENOENT") continue;
        throw statErr;
      }

      if (Date.now() - s.mtimeMs > STALE_MS) {
        await rm(lockPath, { recursive: true, force: true });
        continue;
      }

      const remainingMs = Math.max(0, timeoutMs - (Date.now() - startedAt));
      await new Promise((r) => setTimeout(r, Math.min(POLL_INTERVAL_MS, remainingMs)));
    }
  }
}

/**
 * Execute `fn` while holding an exclusive filesystem lock on `dir`.
 * The lock is released in a `finally` block.
 */
export async function withDirLock<T>(dir: string, fn: () => Promise<T>, options?: { acquireTimeoutMs?: number }): Promise<T> {
  const lockPath = path.join(dir, LOCK_DIR_NAME);
  await acquire(lockPath, options?.acquireTimeoutMs ?? LOCK_ACQUIRE_TIMEOUT_MS);

  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(lockPath, now, now).catch(() => {});
  }, LOCK_HEARTBEAT_MS);
  heartbeat.unref?.();

  try {
    return await fn();
  } finally {
    clearInterval(heartbeat);
    await rmdir(lockPath).catch(() => {});
  }
}

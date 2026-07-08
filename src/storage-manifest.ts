import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { getStringField, isRecord } from "./guards";
import { getCheckpointRoot, getManifestPath } from "./resolver";

export interface CheckpointStorageManifest {
  version: 3;
  sessionId: string;
  sessionFile: string;
  cwd: string;
  firstUserMessage: string;
  createdAt: string;
  updatedAt: string;
}

/** Type guard for CheckpointStorageManifest. */
export function isCheckpointStorageManifest(value: unknown): value is CheckpointStorageManifest {
  return isRecord(value)
    && value.version === 3
    && getStringField(value, "sessionId") !== undefined
    && getStringField(value, "sessionFile") !== undefined
    && getStringField(value, "cwd") !== undefined
    && getStringField(value, "firstUserMessage") !== undefined
    && getStringField(value, "createdAt") !== undefined
    && getStringField(value, "updatedAt") !== undefined;
}

/** Read manifest from a session directory. */
export async function readCheckpointStorageManifest(sessionDir: string): Promise<CheckpointStorageManifest | undefined> {
  try {
    const raw = await readFile(getManifestPath(sessionDir), "utf8");
    const parsed = JSON.parse(raw);
    return isCheckpointStorageManifest(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Write manifest atomically to a session directory. */
export async function writeCheckpointStorageManifest(sessionDir: string, manifest: CheckpointStorageManifest): Promise<void> {
  const manifestPath = getManifestPath(sessionDir);
  await mkdir(path.dirname(manifestPath), { recursive: true });
  const tempPath = path.join(
    path.dirname(manifestPath),
    `${path.basename(manifestPath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  await writeFile(tempPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  try {
    await rename(tempPath, manifestPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

/** List all session directories that have valid manifests. */
export async function listCheckpointStorageManifests(): Promise<{ sessionDir: string; modifiedAt: string; manifest: CheckpointStorageManifest }[]> {
  const root = getCheckpointRoot();
  let entries: Dirent[];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const manifests = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sessionDir = path.join(root, entry.name);
    const manifest = await readCheckpointStorageManifest(sessionDir);
    if (!manifest) continue;
    const modifiedAt = await stat(sessionDir).then((s) => s.mtime.toISOString()).catch(() => manifest.updatedAt);
    manifests.push({ sessionDir, modifiedAt, manifest });
  }
  manifests.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return manifests;
}

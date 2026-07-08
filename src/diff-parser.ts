import { readFile } from "node:fs/promises";

export interface FileChange {
  path: string;
  added: number;
  removed: number;
}

/**
 * Compute line-based diff between two files.
 * Returns FileChange if different, null if identical.
 *
 * A missing file is treated as empty (0 lines).
 */
export async function diffFileVersions(
  beforePath: string,
  afterPath: string,
  relPath: string,
): Promise<FileChange | null> {
  const beforeLines = await countLines(beforePath);
  const afterLines = await countLines(afterPath);

  const added = Math.max(0, afterLines - beforeLines);
  const removed = Math.max(0, beforeLines - afterLines);

  if (added === 0 && removed === 0) return null;

  return { path: relPath, added, removed };
}

/**
 * Compute diffs for multiple file pairs in parallel.
 */
export async function batchDiff(
  files: { before: string; after: string; relPath: string }[],
): Promise<FileChange[]> {
  const results = await Promise.all(
    files.map((f) => diffFileVersions(f.before, f.after, f.relPath)),
  );
  return results.filter((r): r is FileChange => r !== null);
}

/** Count lines git-style (no extra line for trailing newline). */
async function countLines(filePath: string): Promise<number> {
  try {
    const content = await readFile(filePath, "utf8");
    if (content.length === 0) return 0;
    const lines = content.split("\n");
    return lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  } catch {
    return 0;
  }
}

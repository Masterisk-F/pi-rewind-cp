import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { withDirLock } from "./lock";
import type { FileChange } from "./diff-parser";

/**
 * SnapshotManager — per-file reflink-based undo engine.
 *
 * Each seed directory stores pre-write snapshots of files that were about to
 * be modified by write/edit tools. Undo restores by replaying seeds in
 * descending order (latest → target+1).
 */
export class SnapshotManager {
  /**
   * Save a single file version via `cp --reflink=auto`.
   * If the source file doesn't exist, creates a `.deleted` tombstone marker
   * to indicate the file was newly created in the upcoming tool call.
   */
  async saveFileVersion(srcPath: string, destPath: string): Promise<void> {
    await mkdir(path.dirname(destPath), { recursive: true });

    try {
      await stat(srcPath);
      // File exists — reflink copy
      execSync(
        `cp --reflink=auto ${shellEscape(srcPath)} ${shellEscape(destPath)}`,
        { stdio: "pipe" },
      );
    } catch (err: unknown) {
      if (isErrnoException(err) && err.code === "ENOENT") {
        // Source doesn't exist — create .deleted tombstone marker
        await writeFile(destPath + ".deleted", "", "utf8");
      } else {
        throw err;
      }
    }
  }

  /**
   * Undo (restore) from the latest seed down to target+1 (descending).
   *
   * For each seed entry:
   * - `.deleted` marker → `rm <cwd>/<path>` (file was created in that turn)
   * - regular file → `cp --reflink=auto <seed>/<path> <cwd>/<path>` (put back pre-write)
   *
   * Partial failures are tolerated: errors on individual files are skipped,
   * remaining files continue processing.
   */
  async undoToSeed(
    seedsDir: string,
    targetSeedId: number,
    cwd: string,
  ): Promise<void> {
    // Scan for all seed directories to find the latest
    let entries: string[];
    try {
      entries = await readdir(seedsDir, { withFileTypes: false });
    } catch {
      return; // no seeds directory
    }

    const seedIds = entries
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .filter((n) => n >= targetSeedId)
      .sort((a, b) => b - a); // descending

    for (const seedId of seedIds) {
      const seedDir = path.join(seedsDir, String(seedId));
      await this._applySeedUndo(seedDir, cwd);
    }
  }

  /**
   * Apply a single seed's undo operations to cwd.
   * Ignores the 'post/' sub-directory which is used for redo.
   */
  private async _applySeedUndo(seedDir: string, cwd: string): Promise<void> {
    let seedFiles: string[];
    try {
      seedFiles = await walkDir(seedDir, ["post"]);
    } catch {
      return;
    }

    for (const absPath of seedFiles) {
      const relPath = path.relative(seedDir, absPath);

      if (relPath.endsWith(".deleted")) {
        // Tombstone marker — file was created in this turn, undo = remove it
        const targetPath = path.join(
          cwd,
          relPath.slice(0, -".deleted".length),
        );
        try {
          await rm(targetPath, { force: true });
        } catch {
          // continue with remaining files
        }
      } else {
        // Regular file — this is the pre-write state, restore it
        const targetPath = path.join(cwd, relPath);
        try {
          await mkdir(path.dirname(targetPath), { recursive: true });
          execSync(
            `cp --reflink=auto ${shellEscape(absPath)} ${shellEscape(targetPath)}`,
            { stdio: "pipe" },
          );
        } catch {
          // continue with remaining files
        }
      }
    }
  }

  /**
   * Redo (forward-apply) from startSeedId up to endSeedId (ascending).
   *
   * For each seed's `post/` directory:
   * - `.deleted` marker → `rm <cwd>/<path>` (file was deleted in that turn)
   * - regular file → `cp --reflink=auto <seed>/post/<path> <cwd>/<path>` (put back post-write)
   */
  async redoFromSeed(
    seedsDir: string,
    startSeedId: number,
    endSeedId: number,
    cwd: string,
  ): Promise<void> {
    let entries: string[];
    try {
      entries = await readdir(seedsDir, { withFileTypes: false });
    } catch {
      return;
    }

    const seedIds = entries
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .filter((n) => n >= startSeedId && n <= endSeedId)
      .sort((a, b) => a - b); // ascending

    for (const seedId of seedIds) {
      const postDir = path.join(seedsDir, String(seedId), "post");
      await this._applySeedRedo(postDir, cwd);
    }
  }

  /**
   * Apply a single seed's post/ directory forward to cwd.
   */
  private async _applySeedRedo(postDir: string, cwd: string): Promise<void> {
    let postFiles: string[];
    try {
      postFiles = await walkDir(postDir);
    } catch {
      return;
    }

    for (const absPath of postFiles) {
      const relPath = path.relative(postDir, absPath);

      if (relPath.endsWith(".deleted")) {
        // Tombstone marker — file was deleted in this turn, redo = remove it
        const targetPath = path.join(
          cwd,
          relPath.slice(0, -".deleted".length),
        );
        try {
          await rm(targetPath, { force: true });
        } catch {
          // continue with remaining files
        }
      } else {
        // Regular file — this is the post-write state, apply it
        const targetPath = path.join(cwd, relPath);
        try {
          await mkdir(path.dirname(targetPath), { recursive: true });
          execSync(
            `cp --reflink=auto ${shellEscape(absPath)} ${shellEscape(targetPath)}`,
            { stdio: "pipe" },
          );
        } catch {
          // continue with remaining files
        }
      }
    }
  }

  /**
   * Compute line-based diff between two files.
   * Returns FileChange if different, null if identical.
   *
   * When line counts match, MD5 hash of the full content is compared to detect
   * same-line-count content changes.
   */
  async computeFileDiff(
    beforePath: string,
    afterPath: string,
  ): Promise<FileChange | null> {
    const beforeContent = await safeReadFile(beforePath);
    const afterContent = await safeReadFile(afterPath);

    // If both are empty, they're identical
    if (beforeContent === "" && afterContent === "") return null;

    const beforeLines = contentLineCount(beforeContent);
    const afterLines = contentLineCount(afterContent);

    if (beforeLines === afterLines) {
      // Same line count — check content hash
      const hashBefore = hashContent(beforeContent);
      const hashAfter = hashContent(afterContent);
      if (hashBefore === hashAfter) return null;
    }

    const added = Math.max(0, afterLines - beforeLines);
    const removed = Math.max(0, beforeLines - afterLines);

    return { path: afterPath, added, removed };
  }

  /**
   * Finalize a turn: scan .tmp/, compute diffs, move contents to seeds/<N>/,
   * clean up .tmp/, and return FileChange[].
   *
   * Returns an empty array when no files were effectively changed.
   */
  async finalizeTurn(
    tmpDir: string,
    seedsDir: string,
    seedId: number,
    cwd: string,
  ): Promise<FileChange[]> {
    let tmpFiles: string[];
    try {
      tmpFiles = await walkDir(tmpDir);
    } catch {
      return [];
    }

    const seedDir = path.join(seedsDir, String(seedId));
    const postDir = path.join(seedDir, "post");
    const changes: FileChange[] = [];

    for (const absPath of tmpFiles) {
      const relPath = path.relative(tmpDir, absPath);

      if (relPath.endsWith(".deleted")) {
        // Tombstone marker: file was NEWLY CREATED by the tool
        const actualRel = relPath.slice(0, -".deleted".length);
        const cwdPath = path.join(cwd, actualRel);

        try {
          await stat(cwdPath);
          // File exists in cwd → tool created it, record as addition
          const lines = await countLines(cwdPath);
          changes.push({ path: actualRel, added: lines, removed: 0 });
          // Move pre-write marker to seeds dir
          await mkdir(path.dirname(path.join(seedDir, relPath)), {
            recursive: true,
          });
          await rename(absPath, path.join(seedDir, relPath));
          // Save post-write version to seeds/<N>/post/<path>
          const postPath = path.join(postDir, actualRel);
          await mkdir(path.dirname(postPath), { recursive: true });
          execSync(
            `cp --reflink=auto ${shellEscape(cwdPath)} ${shellEscape(postPath)}`,
            { stdio: "pipe" },
          );
        } catch {
          // File doesn't exist in cwd → tool didn't create it (error?), skip
          await rm(absPath, { force: true });
        }
      } else {
        // Regular pre-write file
        const cwdPath = path.join(cwd, relPath);

        try {
          await stat(cwdPath);
          // File exists in cwd → compare with pre-write
          const diff = await this.computeFileDiff(absPath, cwdPath);
          if (diff) {
            changes.push({ path: relPath, added: diff.added, removed: diff.removed });
            // Move pre-write to seeds dir
            await mkdir(path.dirname(path.join(seedDir, relPath)), {
              recursive: true,
            });
            await rename(absPath, path.join(seedDir, relPath));
            // Save post-write version to seeds/<N>/post/<path>
            const postPath = path.join(postDir, relPath);
            await mkdir(path.dirname(postPath), { recursive: true });
            execSync(
              `cp --reflink=auto ${shellEscape(cwdPath)} ${shellEscape(postPath)}`,
              { stdio: "pipe" },
            );
          } else {
            // No change — discard pre-write
            await rm(absPath, { force: true });
          }
        } catch {
          // File doesn't exist in cwd → tool deleted it
          const lines = await countLines(absPath);
          changes.push({ path: relPath, added: 0, removed: lines });
          // Keep pre-write in seeds dir for undo (re-creation)
          await mkdir(path.dirname(path.join(seedDir, relPath)), {
            recursive: true,
          });
          await rename(absPath, path.join(seedDir, relPath));
          // Save .deleted marker in post-write for redo
          const postDeletedPath = path.join(postDir, relPath + ".deleted");
          await mkdir(path.dirname(postDeletedPath), { recursive: true });
          await writeFile(postDeletedPath, "", "utf8");
        }
      }
    }

    // If no changes, remove empty seed dir
    if (changes.length === 0) {
      await rm(seedDir, { recursive: true, force: true });
    }

    // Clean up .tmp/ directory
    await rm(tmpDir, { recursive: true, force: true });

    return changes;
  }

  /**
   * Execute fn under a filesystem lock for the given session directory.
   */
  async withLock<T>(sessionDir: string, fn: () => Promise<T>): Promise<T> {
    return withDirLock(sessionDir, fn);
  }
}

/** Walk all files in a directory recursively, returning absolute paths. */
async function walkDir(dir: string, excludeDirs: string[] = []): Promise<string[]> {
  const results: string[] = [];
  const stack = [dir];
  const excludeSet = new Set(excludeDirs);
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".pi-rewind-cow-lock")) continue;
      if (entry.isDirectory() && excludeSet.has(entry.name) && current === dir) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

/** Count lines in a file, git-style (no extra line for trailing newline). */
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

/** Shell-escape: wrap in single quotes, escape internal single quotes. */
function shellEscape(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

function isErrnoException(
  err: unknown,
): err is NodeJS.ErrnoException {
  return err instanceof Error && "code" in err;
}

/** Read file content as UTF-8, return empty string on error. */
async function safeReadFile(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

/** Count lines in content, git-style (no extra line for trailing newline). */
function contentLineCount(content: string): number {
  if (content.length === 0) return 0;
  const lines = content.split("\n");
  return lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
}

/** MD5 hash of content. */
function hashContent(content: string): string {
  return createHash("md5").update(content).digest("hex");
}

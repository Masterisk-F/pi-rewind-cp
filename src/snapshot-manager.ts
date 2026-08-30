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
      await this._applyFiles(seedDir, cwd, ["post"]);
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
      await this._applyFiles(postDir, cwd);
    }
  }

  /**
   * Apply files from a source directory (undo pre-write or redo post-write) to cwd.
   */
  private async _applyFiles(sourceDir: string, _cwd: string = "", excludeDirs: string[] = []): Promise<void> {
    let files: string[];
    try {
      files = await walkDir(sourceDir, excludeDirs);
    } catch {
      return;
    }

    for (const absPath of files) {
      const relPath = path.relative(sourceDir, absPath);

      if (relPath.endsWith(".deleted")) {
        const cleanRel = relPath.slice(0, -".deleted".length);
        const targetPath = path.resolve("/", cleanRel);
        try {
          await rm(targetPath, { force: true });
        } catch {
          // continue with remaining files
        }
      } else {
        const targetPath = path.resolve("/", relPath);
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
   * Finalize a single file: process its pre-write from .tmp/, move to seeds/<N>/,
   * save post-write version, and return FileChange[].
   *
   * Only the specified file is processed; other files in .tmp/ remain untouched.
   */
  async finalizeFile(
    tmpDir: string,
    seedsDir: string,
    seedId: number,
    cwd: string,
    filePath: string,
  ): Promise<FileChange[]> {
    const seedDir = path.join(seedsDir, String(seedId));
    const postDir = path.join(seedDir, "post");
    const relPath = path.relative("/", filePath);
    const tmpPrePath = path.join(tmpDir, filePath);
    const tmpDeletedPath = tmpPrePath + ".deleted";

    const changes: FileChange[] = [];

    if (await pathExists(tmpDeletedPath)) {
      const change = await this._finalizeOneFile(tmpDeletedPath, relPath + ".deleted", seedDir, postDir, cwd);
      if (change) changes.push(change);
    } else if (await pathExists(tmpPrePath)) {
      const change = await this._finalizeOneFile(tmpPrePath, relPath, seedDir, postDir, cwd);
      if (change) changes.push(change);
    }

    // If no changes produced, remove the empty seed dir.
    if (changes.length === 0) {
      await rm(seedDir, { recursive: true, force: true });
    }

    return changes;
  }

  /**
   * Finalize a single pre-write file entry (regular file or .deleted tombstone).
   * Moves pre-write to seedDir, saves post-write to postDir, returns FileChange or null.
   */
  private async _finalizeOneFile(
    absPath: string,
    relPath: string,
    seedDir: string,
    postDir: string,
    cwd: string,
  ): Promise<FileChange | null> {
    if (relPath.endsWith(".deleted")) {
      // Tombstone marker: file was NEWLY CREATED by the tool
      const actualRel = relPath.slice(0, -".deleted".length);
      const targetPath = path.resolve("/", actualRel);
      const displayPath = getDisplayPath(targetPath, cwd);

      try {
        await stat(targetPath);
        // File exists in cwd → tool created it, record as addition
        const lines = await countLines(targetPath);
        await moveFile(absPath, path.join(seedDir, relPath));
        await copyFileReflink(targetPath, path.join(postDir, actualRel));
        return { path: displayPath, added: lines, removed: 0 };
      } catch {
        // File doesn't exist in cwd → tool didn't create it, skip
        await rm(absPath, { force: true });
        return null;
      }
    } else {
      // Regular pre-write file
      const targetPath = path.resolve("/", relPath);
      const displayPath = getDisplayPath(targetPath, cwd);

      try {
        await stat(targetPath);
        // File exists in cwd → compare with pre-write
        const diff = await this.computeFileDiff(absPath, targetPath);
        if (diff) {
          await moveFile(absPath, path.join(seedDir, relPath));
          await copyFileReflink(targetPath, path.join(postDir, relPath));
          return { path: displayPath, added: diff.added, removed: diff.removed };
        } else {
          // No change — discard pre-write
          await rm(absPath, { force: true });
          return null;
        }
      } catch {
        // File doesn't exist in cwd → tool deleted it
        const lines = await countLines(absPath);
        await moveFile(absPath, path.join(seedDir, relPath));
        const postDeletedPath = path.join(postDir, relPath + ".deleted");
        await mkdir(path.dirname(postDeletedPath), { recursive: true });
        await writeFile(postDeletedPath, "", "utf8");
        return { path: displayPath, added: 0, removed: lines };
      }
    }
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
      const change = await this._finalizeOneFile(absPath, relPath, seedDir, postDir, cwd);
      if (change) changes.push(change);
    }

    // If no changes, remove empty seed dir (only if we actually processed files).
    if (changes.length === 0 && tmpFiles.length > 0) {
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

/** Move file ensuring destination directory exists. */
async function moveFile(srcPath: string, destPath: string): Promise<void> {
  await mkdir(path.dirname(destPath), { recursive: true });
  await rename(srcPath, destPath);
}

/** Copy file via cp --reflink=auto ensuring destination directory exists. */
async function copyFileReflink(srcPath: string, destPath: string): Promise<void> {
  await mkdir(path.dirname(destPath), { recursive: true });
  execSync(`cp --reflink=auto ${shellEscape(srcPath)} ${shellEscape(destPath)}`, { stdio: "pipe" });
}

/** Check if a file exists on disk. */
async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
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
      if (entry.name.startsWith(".pi-rewind-cp-lock")) continue;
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

/** Get relative display path for files inside cwd, or absolute path for files outside cwd. */
function getDisplayPath(targetAbsPath: string, cwd?: string): string {
  if (!cwd) return targetAbsPath;
  const rel = path.relative(cwd, targetAbsPath);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    return rel;
  }
  return targetAbsPath;
}

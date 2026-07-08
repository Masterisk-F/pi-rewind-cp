import { SnapshotManager } from "../snapshot-manager";
import type { CheckpointEntry } from "../checkpoint-entry";
import { getBranchCheckpointEntries } from "../utils/branch-checkpoints";

export interface RestoreOptions {
  sm: SnapshotManager;
  seedsDir: string;
  cwd: string;
  targetCp: CheckpointEntry;
  latestCp: CheckpointEntry;
  mode: "Restore conversation" | "Restore code" | "Restore code and conversation";
  notify?: (msg: string, type?: "info" | "warning" | "error") => void;
  onNavigateTree?: (entryId: string) => Promise<void>;
}

/** Format a single file change line for terminal display. */
function formatChangeLine(change: { path: string; added: number; removed: number }): string {
  return `\x1b[38;5;245m${change.path} \x1b[38;5;2m+${change.added}\x1b[38;5;245m \x1b[38;5;1m-${change.removed}\x1b[0m`;
}

/** Build a display string for a checkpoint entry. */
export function buildCheckpointItem(cp: CheckpointEntry): string {
  const header = cp.prompt;
  if (cp.fileCount === 0) return `${header}\n   \x1b[38;5;245mNo code changes\x1b[0m\n`;
  if (cp.fileChanges.length === 0) return `${header}\n   \x1b[38;5;245m${cp.fileCount} file${cp.fileCount > 1 ? "s" : ""} changed\x1b[0m\n`;
  if (cp.fileChanges.length === 1) {
    const change = cp.fileChanges[0]!;
    return `${header}\n   ${formatChangeLine(change)}\n`;
  }
  const totalAdded = cp.fileChanges.reduce((sum, change) => sum + change.added, 0);
  const totalRemoved = cp.fileChanges.reduce((sum, change) => sum + change.removed, 0);
  return `${header}\n   \x1b[38;5;245m${cp.fileCount} files changed  \x1b[38;5;2m+${totalAdded}\x1b[38;5;245m \x1b[38;5;1m-${totalRemoved}\x1b[0m\n`;
}

/** Restore a checkpoint — undo per-file from latest down to target. */
export async function runRestoreMode(options: RestoreOptions): Promise<void> {
  const notify = options.notify ?? (() => {});

  const restoreCode = options.mode === "Restore code" || options.mode === "Restore code and conversation";
  const restoreConversation = options.mode === "Restore conversation" || options.mode === "Restore code and conversation";

  if (restoreCode) {
    try {
      await options.sm.undoToSeed(options.seedsDir, options.targetCp.seedId, options.cwd);
    } catch (err) {
      notify(`Restore failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      return;
    }
  }

  if (restoreConversation && options.onNavigateTree) {
    try {
      await options.onNavigateTree(options.targetCp.userEntryId);
    } catch (err) {
      notify(`Conversation restore failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      return;
    }
  }

  notify("Rewind completed", "info");
}

import { getBranchCheckpointEntries } from "../utils/branch-checkpoints";
import type { CheckpointEntry, FileChange } from "../checkpoint-entry";

export interface RewindOptions {
  entries: unknown[];
  branch: unknown[];
  notify?: (msg: string, type?: "info" | "warning" | "error") => void;
  select?: (title: string, options: string[]) => Promise<string | undefined>;
  navigateTree: (entryId: string) => Promise<unknown>;
}

/** Format a single file change line for terminal display. */
function formatChangeLine(change: FileChange): string {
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

export async function handleRewind(options: RewindOptions): Promise<void> {
  const notify = options.notify ?? (() => {});
  const select = options.select;
  const cps = getBranchCheckpointEntries(options.entries, options.branch);

  if (cps.length === 0) {
    notify("No checkpoints available", "warning");
    return;
  }

  // Build checkpoint labels
  const items = cps.map((cp) => buildCheckpointItem(cp));
  items.push("(current)\n");

  if (!select) {
    notify("No UI available for selection", "error");
    return;
  }

  // Let user pick a checkpoint
  const selected = await select("Rewind to checkpoint:", items);
  if (!selected) return;

  const targetCp = cps[items.indexOf(selected)];
  if (!targetCp) return;

  const targetEntryId = targetCp.toolEntryId ?? targetCp.userEntryId;

  try {
    await options.navigateTree(targetEntryId);
  } catch (err) {
    notify(`Navigation failed: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

import { SnapshotManager } from "../snapshot-manager";
import { getBranchCheckpointEntries } from "../utils/branch-checkpoints";
import { buildCheckpointItem, runRestoreMode } from "./restore-mode";
import type { CheckpointEntry } from "../checkpoint-entry";

export interface RewindOptions {
  sm: SnapshotManager;
  seedsDir: string;
  cwd: string;
  entries: unknown[];
  branch: unknown[];
  notify?: (msg: string, type?: "info" | "warning" | "error") => void;
  select?: (title: string, options: string[]) => Promise<string | undefined>;
  onNavigateTree?: (entryId: string) => Promise<void>;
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

  // Restore mode selection
  const hasFileChanges = cps.some((cp) => cp.fileCount > 0);
  const modes = hasFileChanges
    ? ["Restore code and conversation", "Restore conversation", "Restore code"]
    : ["Restore conversation"];

  const mode = await select("Restore mode:", modes);
  if (!mode) return;

  const latest = cps[cps.length - 1];
  if (!latest) return;

  await runRestoreMode({
    sm: options.sm,
    seedsDir: options.seedsDir,
    cwd: options.cwd,
    targetCp,
    latestCp: latest,
    mode: mode as "Restore code" | "Restore conversation" | "Restore code and conversation",
    notify,
    onNavigateTree: mode !== "Restore code" ? options.onNavigateTree : undefined,
  });
}

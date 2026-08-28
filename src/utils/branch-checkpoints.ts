import { isUserMessageEntry } from "./prompt";
import { isTreeEntryRecord } from "./tree-entry";
import { getCheckpointEntries } from "../checkpoint-entry";
import type { CheckpointEntry, FileChange } from "../checkpoint-entry";

export interface TreeNavigationPlan {
  undoTargetSeedId?: number;
  redoStartSeedId?: number;
  redoEndSeedId?: number;
}

/** Check if a checkpoint entry belongs to a branch. */
function isCheckpointOnBranch(cp: CheckpointEntry, branchIds: Set<string>): boolean {
  if (cp.toolEntryId) {
    return branchIds.has(cp.toolEntryId);
  }
  return branchIds.has(cp.userEntryId);
}

/** Get all checkpoints that belong to the given branch in ascending order. */
export function getCheckpointsOnBranch(
  entries: readonly unknown[],
  branch: readonly unknown[],
): CheckpointEntry[] {
  const branchIds = new Set(
    branch.map((e) => (isTreeEntryRecord(e) ? e.id : (e as Record<string, unknown>).id as string)),
  );
  return getCheckpointEntries(entries as unknown[]).filter((cp) => isCheckpointOnBranch(cp, branchIds));
}

/**
 * Resolve the undo/redo plan for navigating from oldBranch to targetBranch.
 */
export function resolveTreeNavigation(
  entries: readonly unknown[],
  oldBranch: readonly unknown[],
  targetBranch: readonly unknown[],
): TreeNavigationPlan {
  const oldCps = getCheckpointsOnBranch(entries, oldBranch);
  const targetCps = getCheckpointsOnBranch(entries, targetBranch);

  const oldLatest = oldCps.at(-1);
  const targetLatest = targetCps.at(-1);

  if (oldLatest?.seedId === targetLatest?.seedId && oldLatest !== undefined) {
    return {};
  }

  // Find lowest common ancestor checkpoint
  const targetSeedSet = new Set(targetCps.map((c) => c.seedId));
  let lcaSeedId = 0;
  for (let i = oldCps.length - 1; i >= 0; i--) {
    const cp = oldCps[i]!;
    if (targetSeedSet.has(cp.seedId)) {
      lcaSeedId = cp.seedId;
      break;
    }
  }

  const plan: TreeNavigationPlan = {};

  if (oldLatest && oldLatest.seedId > lcaSeedId) {
    plan.undoTargetSeedId = lcaSeedId + 1;
  }

  if (targetLatest && targetLatest.seedId > lcaSeedId) {
    plan.redoStartSeedId = lcaSeedId + 1;
    plan.redoEndSeedId = targetLatest.seedId;
  }

  return plan;
}

/** Find a checkpoint for a specific entry ID (either toolEntryId or userEntryId). */
export function findCheckpointForEntryId(
  entries: readonly unknown[],
  entryId: string,
): CheckpointEntry | undefined {
  const all = getCheckpointEntries(entries as unknown[]);
  return all.find((cp) => cp.toolEntryId === entryId || cp.userEntryId === entryId);
}

/**
 * Return visible Rewind checkpoint entries for the active branch.
 * Merges multiple checkpoints belonging to the same user entry (turn) into a single cohesive entry.
 */
export function getBranchCheckpointEntries(entries: unknown[], branch: unknown[]): CheckpointEntry[] {
  const branchUserIds = new Set(
    branch.filter(isUserMessageEntry).map((e) => (e as Record<string, unknown>).id as string),
  );
  
  const rawCheckpoints = getCheckpointEntries(entries).filter((cp) => branchUserIds.has(cp.userEntryId));
  if (rawCheckpoints.length === 0) return [];

  const merged: CheckpointEntry[] = [];
  let currentGroup: CheckpointEntry | null = null;
  const mergedFiles = new Map<string, FileChange>();

  for (const cp of rawCheckpoints) {
    if (!currentGroup) {
      currentGroup = { ...cp };
      for (const fc of cp.fileChanges) mergedFiles.set(fc.path, { ...fc });
      continue;
    }

    if (currentGroup.userEntryId === cp.userEntryId) {
      // Accumulate file changes
      for (const fc of cp.fileChanges) {
        const existing = mergedFiles.get(fc.path);
        if (existing) {
          existing.added += fc.added;
          existing.removed += fc.removed;
        } else {
          mergedFiles.set(fc.path, { ...fc });
        }
      }
      // Note: we KEEP the first seedId of the group as the restore target.
      // We UPDATE the prompt to the latest just in case it evolved.
      currentGroup.prompt = cp.prompt;
    } else {
      // Finalize previous group
      currentGroup.fileChanges = Array.from(mergedFiles.values());
      currentGroup.fileCount = currentGroup.fileChanges.length;
      merged.push(currentGroup);

      // Start new group
      currentGroup = { ...cp };
      mergedFiles.clear();
      for (const fc of cp.fileChanges) mergedFiles.set(fc.path, { ...fc });
    }
  }

  if (currentGroup) {
    currentGroup.fileChanges = Array.from(mergedFiles.values());
    currentGroup.fileCount = currentGroup.fileChanges.length;
    merged.push(currentGroup);
  }

  return merged;
}

/** Find the latest checkpoint on a branch. */
export function findLatestBranchCheckpoint(entries: unknown[], branch: unknown[]): CheckpointEntry | undefined {
  let latest: CheckpointEntry | undefined;
  // Notice we use raw unmerged checkpoints here so internal latest is mathematically correct for restoration limits
  const branchUserIds = new Set(
    branch.filter(isUserMessageEntry).map((e) => (e as Record<string, unknown>).id as string),
  );
  const rawCheckpoints = getCheckpointEntries(entries).filter((cp) => branchUserIds.has(cp.userEntryId));
  
  for (const cp of rawCheckpoints) latest = cp;
  return latest;
}

import { isUserMessageEntry } from "./prompt";
import { isTreeEntryRecord } from "./tree-entry";
import { getCheckpointEntries } from "../checkpoint-entry";
import type { CheckpointEntry, FileChange } from "../checkpoint-entry";
import { isRecord, isString } from "../guards";

export interface TreeNavigationPlan {
  undoTargetSeedId?: number;
  redoStartSeedId?: number;
  redoEndSeedId?: number;
}

/** Check if a tree entry is a toolResult message with matching toolCallId. */
function isToolResultWithCallId(value: unknown, toolCallId: string): boolean {
  if (!isRecord(value)) return false;
  const msg = value.message;
  if (!isRecord(msg)) return false;
  return msg.role === "toolResult" && msg.toolCallId === toolCallId;
}

/** Check if a checkpoint entry belongs to a branch. */
function isCheckpointOnBranch(cp: CheckpointEntry, branch: readonly unknown[], branchIds: Set<string>): boolean {
  // D-04: If toolCallId is present, match against the specific toolResult message entry in branch
  if (cp.toolCallId) {
    const matched = branch.some((e) => isToolResultWithCallId(e, cp.toolCallId!));
    if (matched) return true;
    // Do NOT fall back to toolEntryId/userEntryId if toolCallId is set but not found on branch
    return false;
  }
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
    branch.map((e) => (isTreeEntryRecord(e) ? e.id : (e as Record<string, unknown>).id as string)).filter(isString),
  );
  return getCheckpointEntries(entries as unknown[]).filter((cp) => isCheckpointOnBranch(cp, branch, branchIds));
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

  if (oldLatest && targetLatest && oldLatest.seedId === targetLatest.seedId) {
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


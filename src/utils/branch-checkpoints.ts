import { isUserMessageEntry } from "./prompt";
import { getCheckpointEntries } from "../checkpoint-entry";
import type { CheckpointEntry } from "../checkpoint-entry";

/** Return visible Rewind checkpoint entries for the active branch. */
export function getBranchCheckpointEntries(entries: unknown[], branch: unknown[]): CheckpointEntry[] {
  const branchUserIds = new Set(
    branch.filter(isUserMessageEntry).map((e) => (e as Record<string, unknown>).id as string),
  );
  return getCheckpointEntries(entries).filter((cp) => branchUserIds.has(cp.userEntryId));
}

/** Find the latest checkpoint on a branch. */
export function findLatestBranchCheckpoint(entries: unknown[], branch: unknown[]): CheckpointEntry | undefined {
  let latest: CheckpointEntry | undefined;
  for (const cp of getBranchCheckpointEntries(entries, branch)) latest = cp;
  return latest;
}

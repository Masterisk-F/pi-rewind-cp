import { isRecord } from "../guards";

/** Extract tree event record from a session_tree or session_before_tree event. */
export function getTreeEventRecord(value: unknown): {
  oldLeafId?: string;
  targetId?: string;
  newLeafId?: string;
  userWantsSummary?: boolean;
} | undefined {
  if (!isRecord(value)) return undefined;
  const preparation = value.preparation;
  const treePreparation = isRecord(preparation) ? preparation : undefined;
  const targetId = typeof value.targetId === "string"
    ? value.targetId
    : treePreparation && typeof treePreparation.targetId === "string"
      ? treePreparation.targetId
      : undefined;
  return {
    oldLeafId: typeof value.oldLeafId === "string"
      ? value.oldLeafId
      : treePreparation && typeof treePreparation.oldLeafId === "string"
        ? treePreparation.oldLeafId
        : undefined,
    targetId,
    newLeafId: typeof value.newLeafId === "string" ? value.newLeafId : undefined,
    userWantsSummary: treePreparation && typeof treePreparation.userWantsSummary === "boolean"
      ? treePreparation.userWantsSummary
      : undefined,
  };
}

export interface TreeEntryRecord {
  id: string;
  parentId?: string | null;
  [key: string]: unknown;
}

/** Check if an entry is a tree entry with an id. */
export function isTreeEntryRecord(value: unknown): value is TreeEntryRecord {
  return isRecord(value) && typeof value.id === "string";
}

/** Check if an entry is a custom checkpoint entry. */
export function isCheckpointCustomEntry(value: unknown): boolean {
  return isRecord(value) && value.type === "custom" && value.customType === "pi-checkpoint";
}

/** Find an entry by its ID. */
export function findEntryById(entries: readonly unknown[], entryId: string): TreeEntryRecord | undefined {
  return entries.find((entry): entry is TreeEntryRecord => isTreeEntryRecord(entry) && entry.id === entryId);
}

/**
 * Build the sequence of entries from the root to the given leafId (in root-to-leaf order).
 */
export function buildBranchToEntry(
  entries: readonly unknown[],
  leafId: string,
): TreeEntryRecord[] {
  const byId = new Map<string, TreeEntryRecord>();
  for (const entry of entries) {
    if (isTreeEntryRecord(entry)) {
      byId.set(entry.id, entry);
    }
  }

  const branch: TreeEntryRecord[] = [];
  let currentId: string | undefined = leafId;
  const seen = new Set<string>();

  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const current = byId.get(currentId);
    if (!current) break;
    branch.push(current);
    currentId = (typeof current.parentId === "string" ? current.parentId : undefined);
  }

  return branch.reverse();
}

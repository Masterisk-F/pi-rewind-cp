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

/** Filter entries with IDs. */
export function toTreeEntryRecords(entries: unknown[]): unknown[] {
  return entries.filter((e) => isRecord(e) && typeof (e as Record<string, unknown>).id === "string");
}

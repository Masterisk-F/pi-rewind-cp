import { getNumberField, getStringField, isRecord } from "./guards";
import type { FileChange } from "./diff-parser";
export type { FileChange } from "./diff-parser";

export interface CheckpointEntry {
  v: 3;
  kind: "checkpoint";
  turnId: string;
  userEntryId: string;
  toolEntryId?: string;
  toolCallId?: string;
  seedId: number;
  prompt: string;
  fileCount: number;
  fileChanges: FileChange[];
  createdAt: string;
}

function isFileChange(value: unknown): value is FileChange {
  return isRecord(value)
    && getStringField(value, "path") !== undefined
    && getNumberField(value, "added") !== undefined
    && getNumberField(value, "removed") !== undefined;
}

/** Type guard for CheckpointEntry (v=3). */
export function isCheckpointEntry(value: unknown): value is CheckpointEntry {
  if (!isRecord(value)) return false;
  const toolEntryId = value.toolEntryId;
  const isToolEntryIdValid = toolEntryId === undefined || typeof toolEntryId === "string";
  const toolCallId = value.toolCallId;
  const isToolCallIdValid = toolCallId === undefined || typeof toolCallId === "string";

  return value.v === 3
    && value.kind === "checkpoint"
    && getStringField(value, "turnId") !== undefined
    && getStringField(value, "userEntryId") !== undefined
    && isToolEntryIdValid
    && isToolCallIdValid
    && getNumberField(value, "seedId") !== undefined
    && getStringField(value, "prompt") !== undefined
    && getNumberField(value, "fileCount") !== undefined
    && Array.isArray(value.fileChanges)
    && (value.fileChanges as unknown[]).every(isFileChange)
    && getStringField(value, "createdAt") !== undefined;
}

/** Extract checkpoint data from session entries. */
export function extractCheckpointData(entries: unknown[]): unknown[] {
  return entries.filter(isRecord)
    .filter((e) => e.type === "custom" && e.customType === "pi-checkpoint")
    .map((e) => (e as any).data);
}

/** Filter checkpoint entries from a list of data objects. */
export function filterCheckpointEntries(dataList: unknown[]): CheckpointEntry[] {
  return dataList.filter(isCheckpointEntry);
}

/** Convenience: extract & filter checkpoint entries from session entries. */
export function getCheckpointEntries(entries: unknown[]): CheckpointEntry[] {
  return filterCheckpointEntries(extractCheckpointData(entries));
}

import { isRecord } from "../guards";
import type { CheckpointEntry } from "../checkpoint-entry";

/** Narrow `unknown` to a Pi text content block. */
export function isTextContent(value: unknown): value is { type: "text"; text: string } {
  return isRecord(value) && value.type === "text" && typeof value.text === "string";
}

/** Narrow `SessionEntry` to a user message entry. */
export function isUserMessageEntry(value: unknown): value is { id: string; type: "message"; message: { role: "user"; content: string | unknown[] } } {
  if (!isRecord(value) || typeof value.id !== "string") return false;
  if (value.type !== "message" || !isRecord(value.message)) return false;
  return (value.message as Record<string, unknown>).role === "user";
}

/** Narrow `SessionEntry` to an entry with an id. */
export function isEntryWithId(value: unknown): value is { id: string; parentId: string | undefined | null } {
  if (!isRecord(value) || typeof value.id !== "string") return false;
  return value.parentId === undefined || value.parentId === null || typeof value.parentId === "string";
}

/** Find the earliest user message in a session or branch. */
export function findFirstUserEntry(entries: unknown[]): unknown | undefined {
  return entries.find(isUserMessageEntry);
}

/** Find the most recent user message in a branch. */
export function findLastUserEntry(branch: unknown[]): unknown | undefined {
  return [...branch].reverse().find(isUserMessageEntry);
}

/** Extract the plain-text prompt from a user message entry. */
export function extractPrompt(leaf: Record<string, unknown>): string {
  const msg = leaf.message as Record<string, unknown> | undefined;
  if (!msg || !("content" in msg)) return "[message]";
  const content = msg.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.filter(isTextContent).map((c) => c.text.trim()).join(" ");
  return "[message]";
}

/** Extract first user prompt from a list of entries. */
export function extractFirstUserPrompt(entries: unknown[]): string | undefined {
  const first = findFirstUserEntry(entries);
  return first && isRecord(first) ? extractPrompt(first as Record<string, unknown>) : undefined;
}

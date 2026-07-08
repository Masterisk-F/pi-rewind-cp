import { isRecord } from "../guards";

// Simple checkpoint selector — a text-based list rendered via ui.select
// Full TUI component (CheckpointSelectorComponent from ayulab) would
// require @earendil-works/pi-tui. For now we use the simpler select API.

export interface SessionInfo {
  id: string;
  path: string;
  cwd: string;
  name?: string;
  firstMessage: string;
  modified: Date;
  messageCount: number;
  checkpointRepoDir?: string;
  checkpointStatus?: string;
  parentSessionPath?: string;
  sourceSessionFile?: string;
}

/** Normalize session title for display. */
export function normalizeTitle(input: string | undefined | null): string {
  const collapsed = input?.replace(/\s+/g, " ").trim() ?? "";
  return collapsed.length > 0 ? collapsed : "Untitled session";
}

/** Build session list items for the select dialog. */
export function buildSessionListItems(sessions: SessionInfo[]): string[] {
  return sessions.map((s) => {
    const title = normalizeTitle(s.name ?? s.firstMessage);
    const age = formatSessionAge(s.modified);
    const status = s.checkpointStatus ? `[${s.checkpointStatus}]` : "";
    return `${title} ${status} ${s.messageCount}msgs ${age}`;
  });
}

function formatSessionAge(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  if (diffMins < 1) return "now";
  if (diffMins < 60) return `${diffMins}m`;
  if (diffHours < 24) return `${diffHours}h`;
  if (diffDays < 7) return `${diffDays}d`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)}w`;
  if (diffDays < 365) return `${Math.floor(diffDays / 30)}mo`;
  return `${Math.floor(diffDays / 365)}y`;
}

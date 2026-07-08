/**
 * pi-rewind-cow — CoW reflink-based checkpoint extension for Pi.
 *
 * Per-file undo by hooking write/edit tool calls to save pre-write states.
 * Registers `/rewind` and `/checkpoint` commands.
 * `/tree` file sync is not supported (non-linear undo limitation).
 */

import path from "node:path";
import { mkdir, rm } from "node:fs/promises";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  SessionStartEvent,
  SessionBeforeForkEvent,
  SessionShutdownEvent,
  SessionBeforeTreeEvent,
  SessionTreeEvent,
  TurnEndEvent,
  ToolCallEvent,
} from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";

import { SnapshotManager } from "./snapshot-manager";
import { loadConfig } from "./config";
import { getSessionDir, getTmpDir } from "./resolver";
import {
  writeCheckpointStorageManifest,
  readCheckpointStorageManifest,
} from "./storage-manifest";
import { SessionStateMap } from "./session-state-map";
import {
  createDefaultSnapshotProvider,
  type SnapshotProvider,
} from "./session-repo-binder";
import { handleRewind } from "./commands/rewind";
import { openCheckpointList } from "./commands/checkpoint";
import { extractFirstUserPrompt, findLastUserEntry, extractPrompt } from "./utils/prompt";
import { isRecord } from "./guards";

export interface PendingTurn {
  turnId: string;
  userEntryId: string;
  prompt: string;
  seedId: number;
  savedFiles: Set<string>;
}

/**
 * Pi extension entry point.
 *
 * @param pi - Extension API.
 * @param provider - Optional snapshot provider for testing.
 */
export default function (pi: ExtensionAPI, provider?: SnapshotProvider) {
  const snapshots = provider ?? createDefaultSnapshotProvider();
  const pendingTurns = new SessionStateMap<PendingTurn>();
  const seedCounters = new SessionStateMap<number>();
  const sessionConfigs = new SessionStateMap<ReturnType<typeof loadConfig>>();
  const sessionSeedsDirs = new SessionStateMap<string>();
  const sessionCwds = new SessionStateMap<string>();
  const sessionFiles = new SessionStateMap<string>();

  function getConfig(sessionId: string) {
    return sessionConfigs.getOrUndefined(sessionId) ?? loadConfig({});
  }

  function createSessionTaskQueue() {
    const queues = new SessionStateMap<Promise<void>>();
    return {
      delete(sessionId: string) {
        queues.delete(sessionId);
      },
      run(sessionId: string, task: () => Promise<void>) {
        const prev = queues.getOrUndefined(sessionId) ?? Promise.resolve();
        const next = prev.then(() => task());
        queues.set(sessionId, next.then(() => {}, () => {}));
        return next;
      },
    };
  }

  const queue = createSessionTaskQueue();

  async function syncManifest(
    sessionFile: string,
    sessionId: string,
    cwd: string,
    entries: unknown[],
    fallbackPrompt?: string,
  ) {
    if (!sessionFile) return;
    const sessionDir = getSessionDir(sessionFile);
    const existing = await readCheckpointStorageManifest(sessionDir);
    const now = new Date().toISOString();
    await writeCheckpointStorageManifest(sessionDir, {
      version: 3,
      sessionId,
      sessionFile,
      cwd,
      firstUserMessage:
        existing?.firstUserMessage ||
        fallbackPrompt ||
        extractFirstUserPrompt(entries) ||
        "Untitled session",
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  function getOrCreateSeedCounter(sessionId: string): number {
    const count = seedCounters.getOrUndefined(sessionId) ?? 1;
    seedCounters.set(sessionId, count + 1);
    return count;
  }

  function resetSessionRuntime(sessionId: string) {
    pendingTurns.delete(sessionId);
    seedCounters.delete(sessionId);
  }

  // ── Event hooks ──

  pi.on("session_start", async (event: SessionStartEvent, ctx: ExtensionContext) => {
    const sessionFile = ctx.sessionManager.getSessionFile() ?? "";
    const sessionId = ctx.sessionManager.getSessionId();
    sessionFiles.set(sessionId, sessionFile);
    const config = loadConfig({ "pi-rewind-cow": {} });
    sessionConfigs.set(sessionId, config);
    sessionCwds.set(sessionId, ctx.cwd);

    const entries = ctx.sessionManager.getEntries();
    resetSessionRuntime(sessionId);
    await syncManifest(sessionFile, sessionId, ctx.cwd, entries);
  });

  pi.on("session_before_fork", async (_event: SessionBeforeForkEvent, _ctx: ExtensionContext) => {
    // Fork intent — future: clone seed directory
  });

  pi.on("session_shutdown", async (_event: SessionShutdownEvent, _ctx: ExtensionContext) => {
    // Cleanup on session shutdown
  });

  pi.on("input", async (_event: unknown, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    // Clear any code restore warning (context might show it)
    // No-op for now; future: show warning when tree restore failed
  });

  pi.on("message_start", async (event: unknown, ctx: ExtensionContext) => {
    const msg = event as Record<string, unknown>;
    if (!msg.message || !isRecord(msg.message) || (msg.message as Record<string, unknown>).role !== "assistant") return;

    const sessionId = ctx.sessionManager.getSessionId();
    const config = getConfig(sessionId);
    if (!config.enabled || !config.autoCheckpoint) return;

    await queue.run(sessionId, async () => {
      // Finalize any pending turn from a previous assistant message
      let pending = pendingTurns.getOrUndefined(sessionId);
      if (pending) {
        const sm = snapshots.getSnapshot(sessionId);
        if (sm) {
          await finalizePendingTurn(sm, pending, sessionId);
        }
      }

      // Find current user leaf entry
      const leaf = findLastUserEntry(ctx.sessionManager.getBranch());
      if (!leaf || !isRecord(leaf)) return;

      const userEntryId = (leaf as Record<string, unknown>).id as string;
      const prompt = extractPrompt(leaf as Record<string, unknown>);
      const seedId = getOrCreateSeedCounter(sessionId);

      // Store session file reference
      const sessionFile = ctx.sessionManager.getSessionFile() ?? "";
      sessionFiles.set(sessionId, sessionFile);

      // Ensure we have a SnapshotManager for this session
      const seedsDir = getSessionDir(sessionFile);
      await mkdir(seedsDir, { recursive: true });

      let sm = snapshots.getSnapshot(sessionId);
      if (!sm) {
        sm = new SnapshotManager();
        snapshots.setSnapshot(sessionId, sm);
      }

      pendingTurns.set(sessionId, {
        turnId: crypto.randomUUID(),
        userEntryId,
        prompt,
        seedId,
        savedFiles: new Set(),
      });
    });
  });

  pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const pending = pendingTurns.getOrUndefined(sessionId);
    if (!pending) return;

    let filePath: string | undefined;

    if (isToolCallEventType("write", event)) {
      filePath = path.resolve(ctx.cwd, event.input.path);
    } else if (isToolCallEventType("edit", event)) {
      filePath = path.resolve(ctx.cwd, event.input.path);
    }

    if (!filePath) return;

    const relPath = path.relative(ctx.cwd, filePath);
    if (pending.savedFiles.has(relPath)) return; // already saved in this turn

    const sm = snapshots.getSnapshot(sessionId);
    if (!sm) return;

    const sessionFile = ctx.sessionManager.getSessionFile() ?? "";
    const seedsDir = getSessionDir(sessionFile);
    const tmpDir = getTmpDir(seedsDir);

    await sm.saveFileVersion(filePath, path.join(tmpDir, relPath));
    pending.savedFiles.add(relPath);
  });

  pi.on("turn_end", async (_event: TurnEndEvent, _ctx: ExtensionContext) => {
    // No-op: finalize happens in agent_end
  });

  pi.on("agent_end", async (_event: unknown, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const pending = pendingTurns.getOrUndefined(sessionId);
    if (!pending) return;

    await queue.run(sessionId, async () => {
      const sm = snapshots.getSnapshot(sessionId);
      if (!sm) return;

      await finalizePendingTurn(sm, pending, sessionId);

      // Note: session_before_tree handling for tree restore is future work
    });
  });

  /**
   * Finalize the pending turn: move .tmp/ → seeds/<N>/, append checkpoint entry.
   */
  async function finalizePendingTurn(sm: SnapshotManager, pending: PendingTurn, sessionId: string): Promise<void> {
    if (pending.savedFiles.size === 0) {
      pendingTurns.delete(sessionId);
      return;
    }

    const sessionFile = sessionFiles.getOrUndefined(sessionId) ?? "";
    const seedsDir = getSessionDir(sessionFile);
    const tmpDir = getTmpDir(seedsDir);

    try {
      const changes = await sm.finalizeTurn(tmpDir, seedsDir, pending.seedId, sessionCwds.getOrUndefined(sessionId) ?? "");

      if (changes.length > 0) {
        pi.appendEntry("pi-checkpoint", {
          v: 3,
          kind: "checkpoint",
          turnId: pending.turnId,
          userEntryId: pending.userEntryId,
          seedId: pending.seedId,
          prompt: pending.prompt,
          fileCount: changes.length,
          fileChanges: changes,
          createdAt: new Date().toISOString(),
        });

        if (sessionFile) {
          const cwd = sessionCwds.getOrUndefined(sessionId) ?? "";
          await syncManifest(sessionFile, sessionId, cwd, [], pending.prompt);
        }
      }
    } catch (err) {
      // Finalization failed — clean up .tmp/ and continue
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    } finally {
      pendingTurns.delete(sessionId);
    }
  }

  pi.on("session_before_tree", async (_event: SessionBeforeTreeEvent, _ctx: ExtensionContext) => {
    // No-op — file sync on tree navigation is future work
  });

  pi.on("session_tree", async (_event: SessionTreeEvent, _ctx: ExtensionContext) => {
    // No-op — file sync on tree navigation is future work
  });

  // ── Commands ──

  pi.registerCommand("rewind", {
    description: "Rewind files to a previous checkpoint",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      const sessionId = ctx.sessionManager.getSessionId();
      const config = getConfig(sessionId);
      if (!config.enabled) {
        ctx.ui.notify("Rewind is disabled", "warning");
        return;
      }

      const sessionFile = ctx.sessionManager.getSessionFile() ?? "";
      const seedsDir = getSessionDir(sessionFile);
      const sm = snapshots.getSnapshot(sessionId) ?? new SnapshotManager();
      const entries = ctx.sessionManager.getEntries();
      const branch = ctx.sessionManager.getBranch();

      await handleRewind({
        sm,
        seedsDir,
        cwd: ctx.cwd,
        entries,
        branch,
        notify: (msg, type) => ctx.ui.notify(msg, type),
        select: async (title, options) => ctx.ui.select(title, options),
        onNavigateTree: async (entryId) => {
          try {
            await ctx.navigateTree(entryId);
          } catch {
            // Tree navigation may fail — that's ok
          }
        },
      });
    },
  });

  pi.registerCommand("checkpoint", {
    description: "Manage checkpoint storage",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      await openCheckpointList({
        notify: (msg, type) => ctx.ui.notify(msg, type),
        select: async (title, options) => ctx.ui.select(title, options),
        cwd: ctx.cwd,
      });
    },
  });
}

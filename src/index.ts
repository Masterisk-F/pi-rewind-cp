/**
 * pi-rewind-cp — CoW reflink-based checkpoint extension for Pi.
 *
 * Per-file undo/redo by hooking write/edit tool calls to save pre-write and post-write states.
 * Registers `/rewind` and `/checkpoint` commands.
 * Full tree navigation (`/tree`) support.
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
  ToolResultEvent,
} from "@earendil-works/pi-coding-agent";
import { isToolCallEventType, isWriteToolResult, isEditToolResult } from "@earendil-works/pi-coding-agent";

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
import { buildBranchToEntry, getTreeEventRecord } from "./utils/tree-entry";
import { resolveTreeNavigation } from "./utils/branch-checkpoints";
import { isRecord } from "./guards";

export interface PendingTurn {
  turnId: string;
  userEntryId: string;
  prompt: string;
  seedId: number;
  savedFiles: Set<string>;
  hasCheckpoint?: boolean;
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
    const config = loadConfig({ "pi-rewind-cp": {} });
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

  pi.on("input", async (_event: unknown, _ctx: ExtensionContext) => {
    // Clear warnings / state on user input
  });

  pi.on("message_start", async (event: unknown, ctx: ExtensionContext) => {
    const msg = event as Record<string, unknown>;
    if (!msg.message || !isRecord(msg.message) || (msg.message as Record<string, unknown>).role !== "assistant") return;

    const sessionId = ctx.sessionManager.getSessionId();
    const config = getConfig(sessionId);
    if (!config.enabled || !config.autoCheckpoint) return;

    await queue.run(sessionId, async () => {
      let pending = pendingTurns.getOrUndefined(sessionId);
      if (pending) return;

      const leaf = findLastUserEntry(ctx.sessionManager.getBranch());
      if (!leaf || !isRecord(leaf)) return;

      const userEntryId = (leaf as Record<string, unknown>).id as string;
      const prompt = extractPrompt(leaf as Record<string, unknown>);
      const seedId = getOrCreateSeedCounter(sessionId);

      const sessionFile = ctx.sessionManager.getSessionFile() ?? "";
      sessionFiles.set(sessionId, sessionFile);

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
    let pending = pendingTurns.getOrUndefined(sessionId);

    // If message_start was not received or pending was cleared, initialize pending turn
    if (!pending) {
      const leaf = findLastUserEntry(ctx.sessionManager.getBranch());
      const userEntryId = leaf && isRecord(leaf) ? (leaf.id as string) : "";
      const prompt = leaf && isRecord(leaf) ? extractPrompt(leaf) : "";
      const seedId = getOrCreateSeedCounter(sessionId);
      pending = {
        turnId: crypto.randomUUID(),
        userEntryId,
        prompt,
        seedId,
        savedFiles: new Set(),
      };
      pendingTurns.set(sessionId, pending);
    }

    let filePath: string | undefined;

    if (isToolCallEventType("write", event)) {
      filePath = path.resolve(ctx.cwd, event.input.path);
    } else if (isToolCallEventType("edit", event)) {
      filePath = path.resolve(ctx.cwd, event.input.path);
    }

    if (!filePath) return;

    if (pending.savedFiles.has(filePath)) return; // already saved in this turn

    let sm = snapshots.getSnapshot(sessionId);
    if (!sm) {
      sm = new SnapshotManager();
      snapshots.setSnapshot(sessionId, sm);
    }

    const sessionFile = ctx.sessionManager.getSessionFile() ?? "";
    sessionFiles.set(sessionId, sessionFile);
    const seedsDir = getSessionDir(sessionFile);
    const tmpDir = getTmpDir(seedsDir);

    await sm.saveFileVersion(filePath, path.join(tmpDir, filePath));
    pending.savedFiles.add(filePath);
  });

  pi.on("tool_result", async (event: ToolResultEvent, ctx: ExtensionContext) => {
    if (!isWriteToolResult(event) && !isEditToolResult(event)) return;

    // Resolve the target file for this specific tool result (D-01).
    const inputPath = (event.input as Record<string, unknown>)?.path;
    if (typeof inputPath !== "string") return;
    const filePath = path.resolve(ctx.cwd, inputPath);

    const sessionId = ctx.sessionManager.getSessionId();
    const toolCallId = event.toolCallId;

    await queue.run(sessionId, async () => {
      // Re-read the latest pending inside the serialized queue (D-02).
      const pending = pendingTurns.getOrUndefined(sessionId);
      if (!pending || !pending.savedFiles.has(filePath)) return;

      const sm = snapshots.getSnapshot(sessionId);
      if (!sm) return;

      const sessionFile = ctx.sessionManager.getSessionFile() ?? sessionFiles.getOrUndefined(sessionId) ?? "";
      const seedsDir = getSessionDir(sessionFile);
      const tmpDir = getTmpDir(seedsDir);
      const cwd = sessionCwds.getOrUndefined(sessionId) ?? "";
      const toolEntryId = ctx.sessionManager.getLeafId() ?? undefined;
      const seedId = pending.seedId;

      // Finalize only the target file (D-01).
      const changes = await sm.finalizeFile(tmpDir, seedsDir, seedId, cwd, filePath);
      pending.savedFiles.delete(filePath);

      appendCheckpointEntry(pending, seedId, toolEntryId, toolCallId, changes);

      if (sessionFile) {
        await syncManifest(sessionFile, sessionId, cwd, [], pending.prompt);
      }

      // Allocate a fresh seedId/turnId for the next file's checkpoint.
      pending.seedId = getOrCreateSeedCounter(sessionId);
      pending.turnId = crypto.randomUUID();
      pending.hasCheckpoint = true;
    });
  });

  pi.on("turn_end", async (_event: TurnEndEvent, _ctx: ExtensionContext) => {
    // No-op: finalized per tool_result
  });

  pi.on("agent_end", async (_event: unknown, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const pending = pendingTurns.getOrUndefined(sessionId);
    if (!pending) return;

    await queue.run(sessionId, async () => {
      const sm = snapshots.getSnapshot(sessionId);
      if (!sm) return;

      if (pending.savedFiles.size > 0) {
        const toolEntryId = ctx.sessionManager.getLeafId() ?? undefined;
        await finalizePendingTurn(sm, pending, sessionId, toolEntryId);
      } else if (!pending.hasCheckpoint && pending.userEntryId) {
        await finalizePendingTurn(sm, pending, sessionId, undefined);
      }
      pendingTurns.delete(sessionId);
    });
  });

  function appendCheckpointEntry(
    pending: PendingTurn,
    seedId: number,
    toolEntryId: string | undefined,
    toolCallId: string | undefined,
    changes: { path: string; added: number; removed: number }[],
  ): void {
    pi.appendEntry("pi-checkpoint", {
      v: 3,
      kind: "checkpoint",
      turnId: pending.turnId,
      userEntryId: pending.userEntryId,
      toolEntryId,
      toolCallId,
      seedId,
      prompt: pending.prompt,
      fileCount: changes.length,
      fileChanges: changes,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Finalize the pending turn: move .tmp/ → seeds/<N>/, append checkpoint entry.
   */
  async function finalizePendingTurn(
    sm: SnapshotManager,
    pending: PendingTurn,
    sessionId: string,
    toolEntryId?: string,
  ): Promise<void> {
    const sessionFile = sessionFiles.getOrUndefined(sessionId) ?? "";
    const seedsDir = getSessionDir(sessionFile);
    const tmpDir = getTmpDir(seedsDir);

    try {
      let changes: { path: string; added: number; removed: number }[] = [];
      if (pending.savedFiles.size > 0) {
        changes = await sm.finalizeTurn(tmpDir, seedsDir, pending.seedId, sessionCwds.getOrUndefined(sessionId) ?? "");
      }

      appendCheckpointEntry(pending, pending.seedId, toolEntryId, undefined, changes);

      if (sessionFile) {
        const cwd = sessionCwds.getOrUndefined(sessionId) ?? "";
        await syncManifest(sessionFile, sessionId, cwd, [], pending.prompt);
      }
    } catch (err) {
      // Finalization failed — clean up .tmp/ and continue
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  pi.on("session_before_tree", async (_event: SessionBeforeTreeEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    const pending = pendingTurns.getOrUndefined(sessionId);
    if (!pending) return;

    await queue.run(sessionId, async () => {
      const sm = snapshots.getSnapshot(sessionId);
      if (!sm) return;
      if (pending.savedFiles.size > 0) {
        await finalizePendingTurn(sm, pending, sessionId);
      } else if (!pending.hasCheckpoint && pending.userEntryId) {
        await finalizePendingTurn(sm, pending, sessionId, undefined);
      }
      pendingTurns.delete(sessionId);
    });
  });

  pi.on("session_tree", async (event: SessionTreeEvent, ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    await queue.run(sessionId, async () => {
      const sessionFile = ctx.sessionManager.getSessionFile() ?? sessionFiles.getOrUndefined(sessionId) ?? "";
      if (!sessionFile) return;

      const seedsDir = getSessionDir(sessionFile);
      const cwd = sessionCwds.getOrUndefined(sessionId) ?? ctx.cwd;
      const sm = snapshots.getSnapshot(sessionId) ?? new SnapshotManager();

      const treeEvent = getTreeEventRecord(event);
      const entries = ctx.sessionManager.getEntries();

      const currentBranch = ctx.sessionManager.getBranch();
      const oldBranch = treeEvent?.oldLeafId ? buildBranchToEntry(entries, treeEvent.oldLeafId) : [];
      const targetBranch = treeEvent?.newLeafId ? buildBranchToEntry(entries, treeEvent.newLeafId) : currentBranch;

      const plan = resolveTreeNavigation(entries, oldBranch, targetBranch);

      await sm.withLock(seedsDir, async () => {
        if (plan.undoTargetSeedId !== undefined) {
          await sm.undoToSeed(seedsDir, plan.undoTargetSeedId, cwd);
        }
        if (plan.redoStartSeedId !== undefined && plan.redoEndSeedId !== undefined) {
          await sm.redoFromSeed(seedsDir, plan.redoStartSeedId, plan.redoEndSeedId, cwd);
        }
      });

      if (plan.undoTargetSeedId !== undefined || plan.redoStartSeedId !== undefined) {
        ctx.ui.notify("Files synchronized with checkpoint", "info");
      }
    });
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

      const entries = ctx.sessionManager.getEntries();
      const branch = ctx.sessionManager.getBranch();

      await handleRewind({
        entries,
        branch,
        notify: (msg, type) => ctx.ui.notify(msg, type),
        select: async (title, options) => ctx.ui.select(title, options),
        navigateTree: async (entryId) => {
          await ctx.navigateTree(entryId);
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

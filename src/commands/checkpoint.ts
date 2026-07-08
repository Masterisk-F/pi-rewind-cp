import { readCheckpointStorageManifest, writeCheckpointStorageManifest, listCheckpointStorageManifests } from "../storage-manifest";

export interface CheckpointListOptions {
  notify?: (msg: string, type?: "info" | "warning" | "error") => void;
  select?: (title: string, options: string[]) => Promise<string | undefined>;
  cwd?: string;
}

/** Show checkpoint storage management UI. */
export async function openCheckpointList(options: CheckpointListOptions): Promise<void> {
  const notify = options.notify ?? (() => {});
  const select = options.select;

  if (!select) {
    notify("No UI available", "error");
    return;
  }

  const manifests = await listCheckpointStorageManifests();
  if (manifests.length === 0) {
    notify("No checkpoint storage found", "info");
    return;
  }

  const items = manifests.map((m) => {
    const label = m.manifest.firstUserMessage.slice(0, 60);
    return `${label} (${m.manifest.cwd})`;
  });

  await select("Checkpoint Storage:", items);
  notify("Checkpoint storage management: select a session to manage", "info");
}

# pi-rewind-cp

Pi extension providing `/rewind` checkpoint navigation using **per-file `cp --reflink=auto` undo snapshots**.

### Motivation

Most existing Pi rewind plugins use git to manage checkpoint history. On every turn, they copy the **entire project directory** to a separate location to create a git commit.

This becomes a problem when working in directories with many files — your home directory, a large monorepo, or anything with heavy `node_modules`. Each rewind turn either **consumes significant disk space** or **spends a long time copying files**, making the feature impractical.

Claude Code's rewind does not have this problem. It only tracks the files that the AI actually edited, and that appears to work well. This project mimics that approach.

**Only files modified by write/edit tools are tracked. Unchanged files are never copied.**

## Features

- **Per-file incremental saves** — only changed files are snapshot per tool call
- **`--reflink=auto`** — uses CoW reflink on btrfs/XFS, falls back to regular copy on ext4/tmpfs
- **No git dependency** — pure filesystem operations
- **No safety snapshots** — per-file undo is inherently safe (no partial failure)
- **Tree navigation support** — file state syncs automatically when navigating the session tree (`/tree` or `/rewind`) with forward/backward replay
- **/checkpoint** — inspect stored checkpoint sessions

## Requirements

- **Node.js** 22+
- **@earendil-works/pi-coding-agent** (peer dependency, installed automatically by Pi)

## Installation

```bash
pi install npm:pi-rewind-cp
```

Or from a local checkout:

```bash
cd pi-rewind-cp
bun install && bun run build
pi install ./dist
```

## Usage

The extension activates automatically after Pi starts. It captures per-file snapshots around each write/edit tool call.

| Command | Description |
|---------|-------------|
| `/rewind` | Show checkpoint list and rewind files and conversation to the selected turn |
| `/checkpoint` | List stored checkpoint sessions |

Running `/rewind` presents a list of previous user turns with their respective file changes. Selecting a checkpoint navigates the conversation tree to that turn and restores the workspace files accordingly.

## Storage

Checkpoints are stored in `~/.pi/agent/pi-rewind-cp/seeds/<sessionId>/`.

Each seed directory contains only the files that were modified during that tool call:
- Pre-write versions (at the root of each seed) are replayed in descending order for undo.
- Post-write versions (in the `post/` subdirectory) are replayed in ascending order for redo during tree navigation.

## Limitations

- **Does not interoperate** with `@ayulab/pi-rewind`'s git-based checkpoints.
- **bash tool changes are not tracked.** Only write/edit tool calls trigger pre-write snapshots.

## Development

```bash
bun install
bun run build    # tsdown bundle
bun test         # run tests
bun run dev      # watch mode
```

## License

GPL-3.0

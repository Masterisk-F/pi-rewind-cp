# pi-rewind-cp

Pi extension providing `/rewind` checkpoint navigation using **per-file `cp --reflink=auto` undo snapshots**.

### Motivation

Most existing Pi rewind plugins use git to manage checkpoint history. On every turn, they copy the **entire project directory** to a separate location to create a git commit.

This becomes a problem when working in directories with many files — your home directory, a large monorepo, or anything with heavy `node_modules`. Each rewind turn either **consumes significant disk space** or **spends a long time copying files**, making the feature impractical.

Claude Code's rewind does not have this problem. It only tracks the files that the AI actually edited, and that appears to work well. This project mimics that approach.

**Only files modified by write/edit tools are tracked. Unchanged files are never copied.**

## Features

- **Per-file incremental saves** — only changed files are snapshot per turn
- **`--reflink=auto`** — uses CoW reflink on btrfs/XFS, falls back to regular copy on ext4/tmpfs
- **No git dependency** — pure filesystem operations
- **No safety snapshots** — per-file undo is inherently safe (no partial failure)
- **Linear undo** — restore works on linear checkpoint history (tree branching not supported)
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
| `/rewind` | Show checkpoint list and choose restore mode |
| `/checkpoint` | List checkpoint sessions |

### Restore modes

- **Restore code and conversation** — roll both workspace files and conversation to the selected checkpoint
- **Restore conversation** — revisit an earlier idea without touching files
- **Restore code** — restore files while keeping the current conversation position

## Configuration

Configure via `~/.pi/agent/settings.json` or `.pi/settings.json`:

```json
{
  "pi-rewind-cp": {
    "enabled": true,
    "autoCheckpoint": true,
    "restoreOnFork": false,
    "restoreOnClone": false,
    "restoreOnResume": false,
    "exclude": ["tmp/generated/**"],
    "include": ["tmp/generated/keep-me.txt"],
    "maxFileMB": 25
  }
}
```

| Setting | Default | Description |
|---------|---------|-------------|
| `enabled` | `true` | Enable checkpoint capture |
| `autoCheckpoint` | `true` | Auto-capture snapshots per turn |
| `restoreOnFork` | `false` | Restore files on session fork |
| `restoreOnClone` | `false` | Restore files on session clone |
| `restoreOnResume` | `false` | Restore files on session resume |
| `maxFileMB` | unset | Skip files larger than this MB when snapshotting |

## Storage

Checkpoints are stored in `~/.pi/agent/pi-rewind-cp/seeds/<sessionId>/`.

Each seed directory contains only the files that were modified during that turn, preserving their pre-write state. Restore replays seeds in descending order.

## Limitations

- **Tree navigation (`/tree`) file sync is not supported.** Per-file undo relies on linear checkpoint history and cannot correctly undo across branching timelines.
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

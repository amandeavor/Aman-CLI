# Stowbox Guide — From Beginner to Advanced

**Stowbox** *(formerly Aman CLI)* is a local-first toolbox for coding-agent workflows. It gives your reusable **skills**, **prompts**, and **MCP configurations** one organized, versioned home across projects and editors — with zero mandatory accounts or subscriptions.

---

## Table of Contents

1. [Core Mental Model](#1-core-mental-model)
2. [Installation](#2-installation)
3. [Beginner Path: Interactive Mode](#3-beginner-path-interactive-mode)
4. [First Real Workflow (5 Minutes)](#4-first-real-workflow-5-minutes)
5. [Power-User CLI Reference](#5-power-user-cli-reference)
6. [Advanced Workflows](#6-advanced-workflows)
   - [Immutable Local Registry](#immutable-local-registry)
   - [Machine-Readable Diagnostics in CI](#machine-readable-diagnostics-in-ci)
   - [Multi-Editor Imports](#multi-editor-imports)
   - [Backups & Safe Recovery](#backups--safe-recovery)
   - [GitHub Sync Between Machines](#github-sync-between-machines)
7. [Security Model & Best Practices](#7-security-model--best-practices)
8. [Legacy Compatibility (`aman` alias)](#8-legacy-compatibility-aman-alias)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. Core Mental Model

Stowbox organizes three kinds of AI coding assets:

| Asset Type | Directory Layout | Purpose |
| --- | --- | --- |
| **Skill** | `skills/<name>/SKILL.md` | Reusable procedural instructions and checklists |
| **Prompt** | `prompts/<name>/PROMPT.md` | Structured prompt templates |
| **MCP** | `mcps/<name>/mcp.json` | Model Context Protocol server config (+ optional gitignored `mcp.local.json` for secrets) |

Every environment has a **scope**:

- **Global (`--global` / `-g`)** — Your personal defaults stored in `~/.aman/`
- **Project (`--project` / `-p`)** — Assets scoped to the current repository in `.aman/`

When you install an asset from a registry, Stowbox pins the exact version and SHA-256 checksum inside `aman.lock`.

---

## 2. Installation

Requires **Node.js 22+**, npm, and Git.

```sh
git clone https://github.com/amandeavor/Aman-CLI.git
cd Aman-CLI
npm ci
npm run build
npm link
```

Verify installation from any terminal:

```sh
stowbox --version
stowbox --help
```

> **Note:** `npm link` installs both `stowbox` and the legacy `aman` alias globally. Once published to npm, the intended install command is `npm install --global @amandeavor/stowbox`.

---

## 3. Beginner Path: Interactive Mode

You **never** need to memorize a single command or flag. Simply run:

```sh
stowbox
```

This opens the interactive dashboard:

- **Top bar:** Shows active storage (`○ local` or `● owner/repo`).
- **Inventory strip:** Live counts for `SKILLS`, `PROMPTS`, `MCPS`, `PACKS`, and `STACKS`.
- **Navigation:** Use `↑` `↓` `←` `→` to move across **Discover**, **Manage**, **Environment**, and **System**, `Enter` to open, `Esc` to go back, `q` to quit.
- **Shortcut dock:** As you highlight any item, the bottom dock displays its exact one-line CLI equivalent (for example `$ stowbox doctor --project`) so you naturally learn the fast commands over time.

---

## 4. First Real Workflow (5 Minutes)

Run this completely offline inside any project folder:

```sh
# 1. Create a project environment in .aman/
stowbox init --project

# 2. Publish the included sample skill to your local registry
stowbox registry publish ./examples/review-checklist \
  --slug @demo/review-checklist \
  --version 1.0.0 \
  --type skill

# 3. Install the exact pinned version into your project
stowbox install @demo/review-checklist@1.0.0 --project

# 4. Run read-only health checks
stowbox doctor --project
```

You should see `10 passed · 0 warnings · 0 failed` and a clean `.aman/aman.lock`.

---

## 5. Power-User CLI Reference

| Command | Description |
| --- | --- |
| `stowbox` | Open the interactive dashboard (TTY required) |
| `stowbox init --local` | Initialize personal global storage (no account needed) |
| `stowbox init --project` | Initialize `.aman/` in the current directory |
| `stowbox browse [--list] [--json]` | Browse installed skills, prompts, and MCPs |
| `stowbox search <query>` | Search across asset types |
| `stowbox info <name>` | View details for a specific asset |
| `stowbox install <ref> --project\|--global` | Install an asset or pinned `@scope/name@X.Y.Z` |
| `stowbox remove <name> --project\|--global [--yes]` | Remove an installed asset |
| `stowbox update [name]` | Update installed assets |
| `stowbox import <source> [--global\|--project]` | Import from an editor, local folder, or GitHub URL |
| `stowbox export [name] [--all] [--type skill\|prompt\|mcp] [--format json\|yaml\|zip]` | Export assets |
| `stowbox pack <create\|inspect\|install>` | Bundle or install asset packs |
| `stowbox stack <cmd>` | Manage workflow stacks |
| `stowbox backup <save\|list\|restore\|delete>` | Save and restore environment snapshots |
| `stowbox sync <push\|pull>` | Push/pull configured GitHub-backed storage |
| `stowbox doctor [--project] [--json]` | Read-only environment diagnostics |
| `stowbox suggest [--project\|--global] [--json]` | Detect workspace stack & suggest matching assets from your trusted registry |
| `stowbox skill <print\|path\|install> [--project\|--global] [--json]` | Print, locate, or install the official Stowbox AI agent skill |
| `stowbox config <cmd>` | View or change CLI settings |
| `stowbox registry <cmd> [--json]` | Publish, deprecate, list, search, and resolve registry versions |
| `stowbox --version` / `-v` | Print CLI version |
| `stowbox --help` / `-h` | Show help and options |

---

## 6. Advanced Workflows

### Immutable Local Registry

Published versions in Stowbox are **immutable**. Once `@scope/name@1.0.0` is published:

- Republishing `1.0.0` is rejected with **`VERSION_EXISTS`** (exit code `1`).
- Publishing `1.0.1` groups it under the **same canonical asset ID** and updates `latestVersion`.
- Publishing an older version (e.g., `0.9.0`) stores it safely without downgrading `latestVersion`.

```sh
# Publish a new version
stowbox registry publish ./my-skill --slug @me/my-skill --version 1.0.1 --type skill

# Deprecate an older version (remains installable for existing lockfiles)
stowbox registry deprecate @me/my-skill@1.0.0 --reason "Superseded by 1.0.1" --successor @me/my-skill@1.0.1

# List all versions and checksums
stowbox registry list @me/my-skill

# Search the registry index
stowbox registry search my-skill

# Inspect exact metadata JSON for one version
stowbox registry resolve @me/my-skill@1.0.1
```

Set `AMAN_REGISTRY_BACKEND=github` to switch registry resolution to the GitHub adapter.

### Machine-Readable Diagnostics in CI

`doctor` is strictly **read-only** — it never creates folders, rewrites corrupt configs, migrates lockfiles, or prints secret values.

```sh
stowbox doctor --project --json
```

- **Exit code `0`:** Zero failed checks (optional-tool warnings are allowed).
- **Exit code `1`:** One or more failed checks (missing environment, corrupt `aman.lock`, invalid `mcp.local.json`, or missing `.gitignore` rule).

### Multi-Editor Imports

Supported `--source` values:

`claude-code`, `cursor`, `windsurf`, `continue`, `vscode`, `github-copilot`, `codex`, `zed`, `local-folder`, `custom-path`, `aman-environment`, `antigravity`

Example:

```sh
stowbox import cursor --global
stowbox import zed --global
stowbox import owner/repo --project
```

Always review imported instructions before activating them in your coding tool.

### Backups & Safe Recovery

```sh
# Save a labeled snapshot
stowbox backup save before-refactor

# List available snapshots
stowbox backup list

# Restore a snapshot (atomic staging + automatic rollback on error)
stowbox backup restore <backup-id> --yes

# Delete an old snapshot
stowbox backup delete <backup-id> --yes
```

Backup names are sanitized and all restore/delete paths are strictly confined inside `backups/`.

### AI Agent-Native Workflow (`suggest` + `skill` + `--json`)

Stowbox ships with an official `SKILL.md` so AI coding agents (Claude Code, Cursor, Codex, Antigravity, Copilot, Zed) know how to use Stowbox deterministically instead of running raw `git clone` / `cp`.

`stowbox init --project` (and `stowbox init --local`) **automatically installs** the agent skill into `.aman/skills/stowbox`, `.agents/skills/stowbox`, and `.claude/skills/stowbox` in one command! You can also print or refresh it manually anytime:

```sh
# One-command setup (creates .aman/ AND installs the agent skill everywhere)
stowbox init --project

# Print SKILL.md to paste/pipe into an agent
stowbox skill print

# Or refresh the installed skill manually
stowbox skill install --project --json

# Instant local stack detection + matching skills from your trusted registry
stowbox suggest --project --json
```

Recommended safe loop between you and your AI agent:

1. **New workspace:** Agent runs `stowbox doctor --project --json` and `stowbox suggest --project --json` (local, instant, zero-token). It asks your permission before running `stowbox install @scope/name@X.Y.Z --project`.
2. **New skill created:** Agent runs `stowbox registry publish <dir> --slug @scope/name --version 1.0.0 --type skill --json` locally. It asks your permission before running `stowbox sync push`.
3. **Secret check before push:** `stowbox sync push` automatically scans for API keys, private keys, and tokens (reporting only `file:line [rule]` — never the secret value) and blocks the push if any are found.

### GitHub Sync Between Machines

When you want to move your global toolbox across laptops:

1. Ensure `gh` (GitHub CLI) is installed and authenticated (`gh auth login`).
2. Run `stowbox` → **Sync** → **Connect GitHub** (create a new private repo or connect an existing `owner/repo`).
3. Explicitly push or pull when ready:

```sh
stowbox sync push
stowbox sync pull
```

---

## 7. Security Model & Best Practices

- **Secrets stay local:** MCP secrets live in `mcps/**/mcp.local.json`, which `init` automatically adds to `.gitignore` and `doctor` verifies.
- **No symlink exfiltration:** Directory imports skip symbolic links so untrusted folders cannot pull files outside the source directory.
- **Safe path boundaries:** All path-safety checks enforce strict directory-separator boundaries (`path.sep`) to block sibling-prefix bypasses.
- **Safe Git clones:** Remote imports validate `https://` / `http://` or `owner/repo` syntax and pass `--` before the URL to prevent flag injection.
- **Corrupt file preservation:** `doctor` reports unreadable configs/lockfiles without modifying or replacing them.
- **CRLF compatible:** Markdown frontmatter parses cleanly across Windows (`\r\n`) and POSIX (`\n`).

---

## 8. Legacy Compatibility (`aman` alias)

Stowbox keeps full backward compatibility with Aman CLI:

- Both `stowbox` and `aman` invoke the exact same CLI binary.
- Existing `.aman/` directories, `~/.aman/` global storage, `aman.lock` lockfiles, and `AMAN_REGISTRY_BACKEND` continue to work with zero migration required.

---

## 9. Troubleshooting

| Problem | Fix |
| --- | --- |
| `stowbox: command not found` | Run `npm link` inside the repo and open a fresh terminal tab |
| `Stowbox is not initialized yet.` | Run `stowbox init --project` (or `--local` for global) |
| `Choose --global or --project, not both.` | Pass only one scope flag (`-g`/`--global` or `-p`/`--project`) |
| `Registry error [VERSION_EXISTS]` | Bump `--version` (published versions are immutable) |
| `mcp.local.json is not listed in .gitignore` | Add `mcps/**/mcp.local.json` to `.gitignore` at the scope root |
| `Not authenticated with GitHub` | Run `gh auth login` (local workflows work without GitHub) |
| `Unknown command: "doctr"` | Follow the built-in `"Did you mean ...?"` suggestion or run `stowbox --help` |

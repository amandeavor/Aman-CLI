<p align="center">
  <img src="https://raw.githubusercontent.com/amandeavor/stowbox/main/docs/assets/aman-banner.svg" alt="Stowbox — Your local toolbox for coding-agent workflows. Organize. Reuse. Diagnose." width="100%">
</p>

# Stowbox

**Your local toolbox for coding-agent workflows.** *(formerly Aman CLI)*

Organize reusable **skills**, **prompts**, and **MCP configurations** with immutable versioned registries, lockfiles, an interactive TUI, secret-checked GitHub sync, read-only diagnostics, and native AI agent auto-discovery.

[![npm version](https://img.shields.io/npm/v/stowbox?color=F6B44D)](https://www.npmjs.com/package/stowbox)
[![CI](https://github.com/amandeavor/stowbox/actions/workflows/ci.yml/badge.svg)](https://github.com/amandeavor/stowbox/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-43853d)](https://nodejs.org/)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Install](#install) · [5-Minute Guide](#5-minute-guide) · [AI Agent Workflow](#ai-agent-workflow) · [Commands](#command-reference) · [Full Guide](docs/GUIDE.md)

---

## Install

Requires **Node.js 22+**.

```sh
npm install -g stowbox
```

Or run zero-install:

```sh
npx stowbox init --project
```

Verify:

```sh
stowbox --version
stowbox --help
```

*(Backward compatible: the legacy `aman` alias, `.aman/` folders, and `aman.lock` lockfiles continue to work seamlessly.)*

### Or let your AI agent set it up

Copy and paste this into **Antigravity, Claude Code, Codex, or Cursor**:

> Install `stowbox` globally (`npm install -g stowbox`) if it isn't installed yet, run `stowbox init --project` in this workspace (which also installs the Stowbox `SKILL.md` into `.agents/skills/stowbox` and `.claude/skills/stowbox`), then run `stowbox doctor --project --json` and `stowbox suggest --project --json`. Report any health issues, and ask for my permission before installing any suggested skills.

---

## Less searching. More reusing.

When useful instructions live in scattered folders, copying them into the next project becomes another chore. Stowbox gives those assets a consistent home and pins exact SHA-256 versions inside `aman.lock`.

| When you need to… | Use Stowbox to… |
| --- | --- |
| Set up a new workspace & AI agent | Run **`stowbox init --project`** (auto-installs `SKILL.md` for Antigravity, Codex, and Claude Code) |
| Reuse a skill in another project | Publish an immutable version locally, then install its exact pinned version |
| Discover matching skills for a repo | Run **`stowbox suggest --project --json`** (instant, local, zero-token) |
| Understand a broken environment | Run read-only **`stowbox doctor --project`** with actionable next steps |
| Push skills between machines safely | Run secret-checked **`stowbox sync push`** (never prints secret values) |
| Collect existing editor configs | Import from Claude Code, Cursor, Windsurf, Continue, VS Code, Copilot, Codex, Zed, or GitHub |

---

## 5-Minute Guide

### Option A — Interactive Mode (Zero Memorization)

Simply run:

```sh
stowbox
```

Use arrow keys (`↑` `↓` `←` `→`) and `Enter` to browse, search, import, install, manage packs/stacks, back up, sync, or run diagnostics. The bottom dock displays the exact one-line CLI shortcut for every highlighted action so you learn the fast commands naturally.

### Option B — Direct CLI Workflow (Offline)

```sh
# 1. Initialize the project (creates .aman/ AND installs AI agent skill)
stowbox init --project

# 2. Publish a skill to your immutable local registry
stowbox registry publish ./my-skill \
  --slug @me/my-skill \
  --version 1.0.0 \
  --type skill

# 3. Install the exact pinned version into the project
stowbox install @me/my-skill@1.0.0 --project

# 4. Run read-only health checks
stowbox doctor --project
```

Republishing an existing version is rejected with **`VERSION_EXISTS`** (exit `1`). Bump `--version` when content changes.

---

## AI Agent Workflow

Every `stowbox init` command **automatically installs the official `SKILL.md`** into:

- `.aman/skills/stowbox/SKILL.md`
- `.agents/skills/stowbox/SKILL.md` *(Antigravity / Codex auto-discovery)*
- `.claude/skills/stowbox/SKILL.md` *(Claude Code auto-discovery)*

*(Running `stowbox init` or `stowbox init --local` does the same globally under `~/.aman/`, `~/.agents/`, and `~/.claude/`.)*

### Recommended Safe Loop

1. **New workspace:** Your AI agent runs `stowbox doctor --project --json` and `stowbox suggest --project --json` (local, `< 5ms`, zero tokens). It shows matching skills from your trusted registry and asks permission before running `stowbox install @scope/name@X.Y.Z --project`.
2. **New skill created:** Your AI agent saves it locally via `stowbox registry publish <dir> --slug @me/<name> --version 1.0.0 --type skill --json`, then asks permission before running `stowbox sync push`.
3. **Secret check before push:** `stowbox sync push` scans for private keys and API tokens (reporting only `file:line [rule]` — never the secret value) and blocks the push if any are found.

---

## Command Reference

| Command | What happens |
| --- | --- |
| `stowbox` | Open the interactive dashboard (TTY required) |
| `stowbox init` | Interactive global setup wizard (defaults to `--local` in non-TTY) |
| `stowbox init --local` | Initialize personal global storage + global AI agent skill |
| `stowbox init --project` | Initialize `.aman/` in current repo + project AI agent skill |
| `stowbox suggest [--project\|--global] [--json]` | Detect workspace stack & suggest matching registry assets |
| `stowbox skill <print\|path\|install> [--project\|--global] [--json]` | Print, locate, or refresh the Stowbox AI agent skill |
| `stowbox browse [--list] [--json]` | Browse installed skills, prompts, and MCPs |
| `stowbox search <query>` | Search across asset types |
| `stowbox info <name>` | View details for an asset |
| `stowbox install <ref> --project\|--global` | Install an asset or pinned `@scope/name@X.Y.Z` |
| `stowbox remove <name> --project\|--global [--yes]` | Remove an installed asset |
| `stowbox import <source> [--global\|--project]` | Import from editor configs, local folders, or GitHub repos |
| `stowbox export [name] [--all] [--type skill\|prompt\|mcp]` | Export assets (`json`, `yaml`, `zip`) |
| `stowbox pack <create\|inspect\|install>` | Create, inspect, or install asset packs |
| `stowbox stack <cmd>` | Manage workflow stacks |
| `stowbox backup <save\|list\|restore\|delete>` | Snapshot and restore environments (path-traversal protected) |
| `stowbox sync <push\|pull>` | Secret-checked push/pull for GitHub-backed storage |
| `stowbox doctor [--project] [--json]` | Read-only health checks with actionable next steps |
| `stowbox registry <publish\|deprecate\|list\|search\|resolve> [--json]` | Manage immutable versioned registry entries |
| `stowbox config <cmd>` | View or change CLI settings |

---

## Diagnostics You Can Trust

`doctor` is strictly **read-only** — it never creates folders, rewrites corrupt configs, migrates lockfiles, or prints secret values.

- **Exit `0`:** No failed checks (optional-tool warnings allowed).
- **Exit `1`:** One or more checks failed (missing environment, corrupt `aman.lock`, invalid `mcp.local.json`, or missing `.gitignore` rule).

---

## Security & Reliability

- **Secrets stay local:** MCP secrets live in `mcps/**/mcp.local.json` (auto-gitignored and verified by `doctor`).
- **Secret-scanned pushes:** `stowbox sync push` blocks commits containing likely private keys or API tokens.
- **Symlink-safe imports:** Directory copies skip symbolic links.
- **Strict path boundaries:** Backup save/restore/delete and path checks enforce `path.sep` boundaries.
- **Safe Git clones:** Remote imports validate `https://` / `http://` or `owner/repo` and pass `--` before URLs.
- **Cross-platform:** Tested in CI on **Ubuntu, macOS, and Windows** (Node 22 & 24), including UTF-8 BOM JSON and CRLF frontmatter.

---

## Documentation

- **[Complete Beginner → Advanced Guide](docs/GUIDE.md)**
- [Quickstart and troubleshooting](QUICK-START.md)
- [Supported import sources](docs/IMPORT-GUIDE.md)
- [Asset format](docs/ASSET-SPEC.md) · [Registry](docs/REGISTRY-SPEC.md) · [Lockfile](docs/LOCKFILE-SPEC.md)
- [Security policy](SECURITY.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md)

Found friction? [Open an issue](https://github.com/amandeavor/stowbox/issues) with the command, expected result, and actual result.

Made by [Aman Awasthi](https://github.com/amandeavor). Licensed under [MIT](LICENSE).

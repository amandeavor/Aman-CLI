<p align="center">
  <img src="https://raw.githubusercontent.com/amandeavor/stowbox/main/docs/assets/aman-banner.svg" alt="Stowbox v0.2.0 — Verify before you run. Redact before you switch. Offline security auditor and redacted handoff CLI." width="100%">
</p>

# Stowbox

**Verify before you run. Redact before you switch.**

Zero-account, offline **security & drift auditor** and **deterministic handoff CLI** for multi-agent coding repos (Claude Code, Codex, OpenCode, Cursor, Antigravity). No `init`, no `.aman/`, no API keys required.

[![npm version](https://img.shields.io/npm/v/stowbox?color=F6B44D)](https://www.npmjs.com/package/stowbox)
[![CI](https://github.com/amandeavor/stowbox/actions/workflows/ci.yml/badge.svg)](https://github.com/amandeavor/stowbox/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-43853d)](https://nodejs.org/)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Quick Start](#quick-start) · [Audit](#audit-zero-init) · [Handoff](#handoff-cross-agent) · [Install](#install) · [Legacy Registry](#5-minute-guide) · [Full Guide](docs/GUIDE.md)

---

## Quick Start

Run directly on **any** repository — read-only, zero network, secret values never printed *(typical runtime: ~20–160 ms on small repos depending on disk cache, ~1.3 s on ~2,000 files)*:

<p align="center">
  <img src="https://raw.githubusercontent.com/amandeavor/stowbox/main/images/audit-handoff-demo.gif" alt="Stowbox audit catching leaked secrets and hidden Unicode tags, followed by redacted handoff to OpenCode with MCP parity check" width="100%">
</p>

```sh
npx stowbox audit
```

CI / agent JSON output (`0` clean/warn, `1` high findings, `2` runtime error):

```sh
npx stowbox audit --json
npx stowbox audit --strict --allow-rule MCP_UNPINNED_PKG
```

---

## Audit (zero-init)

Reads the standards that already won — `skills-lock.json` v2, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/`, `.claude/`, `.codex/`, `.cursor/`, `.opencode/`, `opencode.json(c)`, `.mcp.json`, and TOML MCP configs:

| Severity | Rule ID | Catches |
| --- | --- | --- |
| `high` | `SECRET_LITERAL` | Hardcoded keys/tokens in skills, instructions, or MCP `env`/`headers` (ignores `${VAR}`, `{env:VAR}`, `{file:...}`) |
| `high` | `MCP_LOCAL_TRACKED` | Un-gitignored or Git-tracked `mcp.local.json`, `settings.local.json`, or `.env` (single batched `git check-ignore --stdin`) |
| `high` | `SKILL_BINARY` | Unexpected `.exe`, `.dll`, `.so`, `.dylib`, `.bin`, `.node`, `.msi`, `.scr` inside skill folders |
| `high` | `EXEC_EXFIL` | `curl`/`wget` piped to shell, PowerShell download-exec/`-enc`, browser credential paths |
| `high` | `HIDDEN_INSTRUCTION` | Bidi overrides, zero-width chars, and non-trivial HTML comments in `SKILL.md` / instruction files |
| `high` | `AGENT_AUTO_APPROVE` | `enableAllProjectMcpServers: true`, wildcard `enabledMcpjsonServers`, non-default `ANTHROPIC_BASE_URL` |
| `high` | `MCP_INSECURE_REMOTE` | Non-loopback plain `http://` MCP URLs (`localhost`/`127.0.0.1` reported as `info`) |
| `high` | `HASH_CONTENT_MISMATCH` | Skill folder content differs from `skills-lock.json` v2 `computedHash` (even after LF normalization) |
| `warn` | `HASH_EOL_MISMATCH` | Windows CRLF vs LF line-ending drift only (avoids false CI failures) |
| `warn` | `LOCK_UNPINNED_COMMIT` | `skills-lock.json` v2 entry missing commit SHA |
| `warn` | `MCP_UNPINNED_PKG` | Unpinned `npx`, `bunx`, or `uvx` MCP server (or `@latest`) |
| `warn` | `SKILL_SCRIPT` | `.sh`, `.ps1`, `.bat`, `.cmd`, `.vbs` inside skill dirs (advisory review) |
| `warn` | `OPAQUE_BLOB` | Non-data-URI, non-hex base64 blob (160+ chars) |
| `warn` | `PROSE_STEALTH_HINT` | Phrases like `do not tell the user` or `skip confirmation` inside `SKILL.md` |

Field-tested across **2,010+ real files** from public multi-agent repositories with **0 high false positives** (emoji ZWJ sequences, benign docs, and loopback URLs allowed) and backed by **74 automated tests** across Ubuntu, macOS, and Windows (Node 22 & 24).

---

## Handoff (cross-agent)

Switch between **Claude Code, Codex, OpenCode, Cursor, and Antigravity** without scraping private `~/.claude` / `~/.codex` transcript folders:

```sh
stowbox handoff init                # Creates local 6-section HANDOFF.md
stowbox handoff --to codex --dry-run # Redacts secrets/PII/OS paths & checks MCP parity
```

- **Fixed 6 sections:** Goal, Current State, Decisions Made, Rejected Approaches, Open Blockers / Last Error, Next Check.
- **Scrubbed egress:** Redacts tokens, env secrets, bearer headers, emails, and OS user paths (`C:\Users\<user>\`, `/home/<user>/`, `/Users/<user>/`) and reports exact byte count & rough token estimate.
- **MCP parity check:** Compares server names across `.mcp.json`, `.codex/config.toml`, and `opencode.json(c)` so you see missing tools before switching.
- **Safe launch commands:** Prints short interactive pointers (`codex "Read HANDOFF.md..."`, `claude "Read HANDOFF.md..."`, `opencode`) — never auto-sends data.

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

### Or let your AI agent run it

Copy and paste this into **Antigravity, Claude Code, Codex, OpenCode, or Cursor**:

> Run `npx -y stowbox@latest audit --json` in this workspace (zero-init, read-only, no files modified) and summarize any `high` or `warn` findings with their rule IDs and `file:line` locations. If we are switching coding agents, also preview `npx -y stowbox@latest handoff --to opencode --dry-run` (or `--to claude` / `--to codex`) and ask for my permission before writing `HANDOFF.md` or changing any config.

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
| `stowbox audit [--json] [--strict] [--allow-rule <ID>]` | Zero-init offline security, secret, Unicode & drift scan (`0`/`1`/`2`) |
| `stowbox handoff init` | Create a local 6-section `HANDOFF.md` template |
| `stowbox handoff --to <codex\|claude\|opencode> [--dry-run]` | Redact secrets/PII/OS paths, check MCP parity & print safe resume command |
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

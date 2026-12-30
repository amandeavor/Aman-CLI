---
name: stowbox
description: Manage AI coding workflows (skills, prompts, MCP configs) locally with Stowbox — instant workspace suggestions, deterministic JSON output, immutable versioned registries, lockfile pinning, secret-checked GitHub sync, and read-only diagnostics.
---

# Stowbox Agent Skill

Use **Stowbox** (`stowbox`, legacy alias `aman`) instead of raw `git clone`, `cp`, or manual lockfile edits whenever you need to save, discover, version, install, remove, sync, or diagnose reusable **skills**, **prompts**, or **MCP configs**.

## Why Stowbox > raw shell/git
- **Instant local discovery:** `suggest --project --json` detects the workspace stack and matches against the user's **trusted** local registry in milliseconds — no slow GitHub API searches, no token waste, no untrusted supply-chain risk.
- **Immutable SHA-256 pinning:** Republishing an existing version fails with `VERSION_EXISTS` so working skills cannot be silently overwritten.
- **Secret-checked sync:** `sync push` scans all files before pushing and blocks leaks (without ever printing secret values).
- **Zero-prompt mode:** Pass `--project` or `--global`, plus `--yes` for mutating actions and `--json` for machine-readable output.

## Primary Workflows (Zero-Init, Offline, No Account)

### 0. Audit Any Repo Before Running Agents
```sh
stowbox audit --json
stowbox audit --strict --json
```
- Exit codes: `0` clean / warn-only (unless `--strict`), `1` high-risk findings, `2` runtime error.
- Never prints secret values — report only `file:line [ruleId]` and the remediation hint.
- Supports `--allow-rule <RULE_ID>` for documented false positives.

### 1. Handoff to Another Coding Agent (Zero Transcript Scraping)
```sh
stowbox handoff init
# Fill Goal, Current State, Decisions Made, Rejected Approaches, Open Blockers, Next Check in HANDOFF.md
stowbox handoff --to codex --dry-run --json
```
- Never scrapes `~/.claude` or `~/.codex` private session stores.
- Scrubs secrets, emails, and local OS user paths before crossing vendors.
- Reports MCP server parity gaps between source configs and the target agent.

## Recommended Agent Workflows

### A. Entering a New Workspace (Discover & Suggest — Always Ask Before Installing)
```sh
stowbox doctor --project --json
stowbox suggest --project --json
```
- Show the user the matching assets from `suggestions` (slug, version, type, matched stack terms).
- **Wait for explicit user approval**, then install each approved pinned version:
```sh
stowbox install @scope/name@1.0.0 --project
```
- Re-verify with `stowbox doctor --project --json`.

### B. Saving a New Skill Created During a Session (Local First, Consent Before Push)
Ensure the folder contains `SKILL.md` (skill), `PROMPT.md` (prompt), or `mcp.json` (mcp).
```sh
stowbox registry publish <dir> --slug @scope/name --version 1.0.0 --type skill --json
```
- If `VERSION_EXISTS` is returned, bump the version (`1.0.1`).
- **Do NOT auto-push silently.** Ask the user: *"Saved locally as `@scope/name@1.0.0`. Want me to push it to your Stowbox GitHub repo?"*
- Only after approval, run:
```sh
stowbox sync push
```
  If push is blocked due to a detected secret, report only the `file:line [rule]` — never print the secret value.

## Full Non-Interactive Reference

```sh
# Initialize environment
stowbox init --project
stowbox init --local

# Inspect registry
stowbox registry search <query> --json
stowbox registry list @scope/name --json
stowbox registry resolve @scope/name@1.0.0 --json
stowbox registry deprecate @scope/name@1.0.0 --reason "Use 1.0.1" --successor @scope/name@1.0.1 --json

# Install / remove
stowbox install @scope/name@1.0.0 --project
stowbox remove <local-name> --project --yes

# Import from editors or repos (claude-code, cursor, windsurf, continue, vscode, github-copilot, codex, zed, owner/repo)
stowbox import cursor --global
stowbox import owner/repo --project

# Snapshots & recovery
stowbox backup save <label>
stowbox backup list
stowbox backup restore <backup-id> --yes

# Skill self-discovery
stowbox skill print
stowbox skill path
stowbox skill install --project --json
```

## Hard Rules for AI Agents
- **Never** auto-push skills to GitHub without explicit user approval.
- **Never** auto-install skills from untrusted/public GitHub searches without explicit user approval.
- **Never** edit `aman.lock` by hand.
- **Never** print or commit `mcps/**/mcp.local.json` or any secret value.
- **Never** pass both `--global` and `--project`.
- **Always** prefer `--json` when parsing `doctor`, `suggest`, `skill`, or `registry` results.

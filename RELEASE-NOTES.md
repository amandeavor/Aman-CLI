# Release notes

## 0.2.0 — Zero-init audit & redacted cross-agent handoff

### Added

- **`stowbox audit` (`schemaVersion: "1"` JSON, `--strict`, `--allow-rule`, exit codes `0`/`1`/`2`):** Zero-init, read-only, offline security and drift scanner for multi-agent repos (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.agents/`, `.claude/`, `.codex/`, `.cursor/`, `.opencode/`, `opencode.json(c)`, `.mcp.json`, TOML MCP configs, `skills-lock.json` v2, and `aman.lock`).
  - Official `skills-lock.json` v2 length-prefixed UTF-8-byte-sorted SHA-256 hashing (`path\0byteLen\0content`) with CRLF→LF normalization.
  - Proper JSONC parsing preserving `https://` URLs, plus UTF-16LE/BE BOM decoding (PowerShell default encoding).
  - OpenCode V1/V2 support (`mcp.<name>`, `mcp.servers.<name>`, `environment`, `providers.<name>.settings.apiKey`).
  - Detects leaked credentials (never printed), un-ignored / `git add -f` tracked local secret files (single batched `git check-ignore --stdin` + `git ls-files`), unexpected binaries and extension-less ELF/PE executables, exec-exfil chains, hidden bidi/zero-width/Unicode Tag smuggling (allowing standard composite flag and ZWJ emojis), suspicious HTML comments outside code fences, and CVE-2025-59536 / CVE-2026-21852 / CVE-2026-27896 / CVE-2026-55582 config vectors.
- **`stowbox handoff` (`init`, `--to codex|claude|opencode|cursor|antigravity`, `--dry-run`, `--json`):** Deterministic, zero-transcript-scraping handoff workflow using a 6-section `HANDOFF.md`, full secret/PEM/DB-URL/JSON/URL-encoded/base64/email/OS-path/UNC redaction, byte/token estimates, `.git/info/exclude` reminder, and cross-config active MCP parity checks.
- **5× faster cold start:** Lazy-loaded React/Ink commands in `src/bin/aman.ts` (`~20–160 ms` on small repos, `~1.3 s` on `~2,000` files).
- **Updated `SECURITY.md`:** Documents static-heuristic scope and explicit Known Limitations.

### Notes

- `npm install` currently logs a deprecation warning for `glob@10.5.0` pulled transitively via `archiver@7.0.1` (and direct `glob@11.1.0`). Left unchanged for `0.2.0` to avoid churn; planned for a follow-up cleanup PR.
- Existing `init`, `registry`, `pack`, `stack`, `sync`, `doctor`, `backup`, and interactive dashboard commands remain intact and backward compatible (`aman` alias, `.aman/`, `aman.lock`).

## 0.1.0 — predictable setup and diagnostics

### Fixed

- `init --project` creates an environment in the current project rather than silently selecting personal storage.
- `registry publish --version` now reaches the publishing command instead of printing the CLI version; registry flags retain their values.
- Doctor no longer migrates flat assets, quarantines corrupt files, or silently normalizes invalid lockfile entries during inspection.
- Reading help, theme settings, and diagnostics no longer eagerly creates configuration files.
- Corrupt configuration is preserved and reported by doctor rather than renamed during startup.
- Missing content, unreadable metadata, and invalid required MCP local JSON are reported.
- Project and global scope flags cannot be combined.
- Typing `q` in the GitHub repository input no longer quits setup.

### Improved

- Local storage is the first setup choice. Missing GitHub CLI produces installation guidance rather than an automatic system-package installation.
- Doctor supports `--project` and `--json`, prints next steps, and uses consistent exit codes in terminals and scripts.
- Help and the README explain storage versus scope and include a working local example.
- Removed the implicit global installer and its incorrect unscoped npm package reference.
- Refreshed the Aman CLI identity with an amber terminal mark and the promise “Your AI workflows, in one place.”
- End-to-end CLI regression tests and a Linux, Windows, and macOS CI matrix cover the supported Node.js versions.

### Compatibility

- Node.js 22+ is now required, matching the runtime needs of the dependency tree. Previously the package advertised Node.js 18.
- Automated workflows should treat doctor exit 1 as a failure. Warnings alone still exit 0.
- Existing interactive dashboards remain available by running `aman` in a terminal.
- This update does not add automatic editor activation or generic diagnostics for every AI tool.

# Security Policy

## Integrity model

Aman uses **SHA-256 checksums** on canonical asset content files:

- Computed at publish (registry) and on install (local materialization)
- Stored in `metadata.json` and `aman.lock`
- Verified on registry install; mismatch **blocks** the install

### What checksums protect against

- Accidental corruption (disk, partial writes, bad copies)
- Tampering with content **after** a trusted publish record was created
- Drift between registry record and files on disk during install

### What checksums do not protect against

- Malicious content **authored by the publisher** (checksum matches by design)
- Compromised publisher accounts or stolen signing keys (V1: signatures are `null`)
- Supply-chain attacks in marketplace discovery providers (always verify registry pins)
- Secrets committed inside content files (review before publish; use `mcp.local.json` for MCP secrets)

## Install-time execution

Aman **does not run** publisher scripts, hooks, or binaries during install. Installation is copy + verify + lockfile update only.

## Reporting a vulnerability

Email or open a **private** security advisory on GitHub if available:

- Repository: https://github.com/aman-intelligence/aman-cli
- Include reproduction steps, impact, and suggested fix if known

Do not open public issues for exploitable vulnerabilities before a fix is available.

## Supported versions

| Version | Supported |
|---------|-----------|
| 1.0.x | Yes |

## Safe defaults

- Quarantine corrupt `aman.json` and invalid `aman.lock` rather than crash
- Atomic lockfile writes (temp file + rename)
- Backup restore rolls back on failure
- Path traversal checks on pack extract and import
- `stowbox audit` and `stowbox handoff --dry-run` are read-only, offline, zero-init, and never print secret values

## Known Limitations

`stowbox audit` uses **static heuristics**, not a sandbox, runtime monitor, or full antivirus engine. It complements (rather than replaces) `gitleaks`, OS permissions, and human review. Known deferred blind spots in `0.2.0`:

- **Mixed-script homoglyphs:** Cyrillic/Greek lookalike characters inside URLs or trigger words are not yet flagged.
- **Mid-file `U+FEFF`:** A stray BOM embedded mid-line (after line 1, byte 0) is not yet flagged as `HIDDEN_INSTRUCTION`.
- **Wrapped/encoded payloads:** Multi-line base64 payloads wrapped across 60–76 columns, raw hex blobs, and extension-less `#!/bin/sh` scripts are not yet caught.
- **Duplicate JSON keys:** `JSON.parse()` keeps the last duplicate key (`GHSA-j2qx-v39v-r3q9` style); regex scans still catch literal secrets, but swapped `command` keys are not flagged yet.
- **Benign doc mentions:** Documentation or security-testing skills may trigger advisory warnings (`PROSE_STEALTH_HINT`, `SKILL_SCRIPT`). Use `--allow-rule <RULE_ID>` for reviewed exceptions.


import { CLI_VERSION } from './version.js';
import { MARKETPLACE_ENABLED } from '../config/features.js';

export function printHelpText(): void {
  const cacheSection = MARKETPLACE_ENABLED
    ? `cache <cmd>         Marketplace cache status or clear

Cache:
  cache status        Show marketplace cache size and age
  cache clear         Clear marketplace discovery cache`
    : `cache <cmd>         Discovery cache (coming in a future release)`;

  console.log(`Stowbox ${CLI_VERSION} (formerly Aman CLI) — Your local toolbox for coding-agent workflows.

Start here (zero-init, no account, offline):
  stowbox audit               Scan skills, MCP configs & lockfiles in this repo
  stowbox audit --json        Emit schema v1 JSON report (CI exit 0/1/2)
  stowbox handoff init        Create a local HANDOFF.md template
  stowbox handoff --to codex  Redact payload, check MCP parity & print launch cmd

Usage:
  stowbox <command> [options]   (legacy alias: aman)

Commands:
  (none)              Open dashboard (interactive terminal required)
  audit [path]        Zero-init security & drift scan (--json, --strict, --allow-rule)
  handoff [target]    Deterministic secret-scrubbed handoff (--to, --dry-run, --json)
  init                Set up local or GitHub-backed storage
  browse              Browse skills, prompts, and MCPs
  search <query>      Search across asset types
  info <name>         View asset details
  install [ref]       Install asset or @scope/name@version from registry
  remove <name>       Remove an installed asset
  update [name]       Update installed assets
  import <source>     Import from GitHub URL, repo, local folder, or AI tool
                    Sources: claude-code, cursor, windsurf, continue,
                      vscode, github-copilot, codex, zed, local-folder,
                      custom-path, aman-environment, antigravity
  export [name]       Export assets (--all, --type skill|prompt|mcp)
  pack <cmd>          Create, inspect, or install packs
  stack <cmd>         Manage workflow stacks
  sync <push|pull>    Sync environment with GitHub
  backup <cmd>        Save, list, restore, or delete backups
  doctor              Read-only health checks with actionable next steps
  config <cmd>        Manage CLI settings
  registry <cmd>      Publish and query the canonical asset registry
  suggest             Suggest matching assets from your registry for this repo
  skill <cmd>         Print, locate, or install the Stowbox AI agent skill
  ${cacheSection}
  help                Show this help

Agent Skill:
  stowbox suggest --project --json   Detect workspace stack & suggest installs
  stowbox skill print                Print SKILL.md for any AI coding agent
  stowbox skill install              Install Stowbox skill into global or --project
  stowbox registry ... --json        Machine-readable JSON for agents and scripts

Registry:
  registry publish    Publish an immutable asset version
  registry deprecate  Mark a version deprecated (still installable)
  registry list       List published versions for a slug
  registry search     Search published assets
  registry resolve    Show metadata for slug@version

Options:
  --global, -g        Target global scope (~/.aman)
  --project, -p       Target project scope (.aman/)
  --local             Initialize local storage
  --github            Initialize or target GitHub-backed storage
  --type              Asset type: skill, prompt, or mcp
  --format            Export format (json, yaml, zip)
  --all               Apply command to all installed items
  --list, -l          Non-interactive list output (browse)
  --yes, -y           Skip confirmation prompts
  --no-tty            Force non-interactive output
  --json              Machine-readable diagnostics (doctor) or browse output
  --version, -v       Print CLI version

Doctor:
  stowbox doctor                 Check your active global environment
  stowbox doctor --project       Check this project's .aman directory
  stowbox doctor --project --json Emit a JSON report for scripts
  Exit codes: 0 = no failures (warnings allowed), 1 = failures

Environment:
  AMAN_REGISTRY_BACKEND   Registry adapter: local (default) or github

Documentation:
  https://github.com/amandeavor/Aman-CLI#readme
`);
}

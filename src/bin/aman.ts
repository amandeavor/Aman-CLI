#!/usr/bin/env node
import meow from 'meow';
import { CLI_VERSION } from '../cli/version.js';
import { printHelpText } from '../cli/help-text.js';
import { ensureGlobalDirs } from '../config/paths.js';
import { dashboardCommand } from '../commands/dashboard.js';
import { browseCommand } from '../commands/browse.js';
import { searchCommand } from '../commands/search.js';
import { installCommand } from '../commands/install.js';
import { removeCommand } from '../commands/remove.js';
import { updateCommand } from '../commands/update.js';
import { importCommand } from '../commands/import.js';
import { exportCommand } from '../commands/export.js';
import { packCommand } from '../commands/pack.js';
import { stackCommand } from '../commands/stack.js';
import { backupCommand } from '../commands/backup.js';
import { doctorCommand } from '../commands/doctor.js';
import { configCommand } from '../commands/config.js';
import { helpCommand } from '../commands/help.js';
import { initCommand } from '../commands/init.js';
import { syncCommand } from '../commands/sync.js';
import { infoCommand } from '../commands/info.js';
import { registryCommand } from '../commands/registry.js';
import { cacheCommand } from '../commands/cache.js';
import { skillCommand } from '../commands/skill.js';
import { suggestCommand } from '../commands/suggest.js';
import { auditCommand } from '../commands/audit.js';
import { handoffCommand } from '../commands/handoff.js';

const KNOWN_COMMANDS = [
  'audit', 'handoff', 'init', 'browse', 'search', 'cache', 'install', 'remove', 'update',
  'import', 'export', 'pack', 'stack', 'backup', 'doctor', 'config',
  'sync', 'info', 'registry', 'skill', 'suggest', 'help', 'version',
];

function findClosestCommand(input: string): string | undefined {
  const target = input.toLowerCase();
  let best: string | undefined;
  let bestDist = 3; // Only suggest within edit distance <= 2
  for (const candidate of KNOWN_COMMANDS) {
    const dp: number[] = Array.from({ length: candidate.length + 1 }, (_, i) => i);
    for (let i = 1; i <= target.length; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= candidate.length; j++) {
        const temp = dp[j];
        const cost = target[i - 1] === candidate[j - 1] ? 0 : 1;
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
        prev = temp;
      }
    }
    const dist = dp[candidate.length];
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

const preArgs = process.argv.slice(2);
if (preArgs.length === 1 && ['--version', '-v', 'version'].includes(preArgs[0])) {
  console.log(CLI_VERSION);
  process.exit(0);
}
if (preArgs.includes('--help') || preArgs.includes('-h')) {
  printHelpText();
  process.exit(0);
}

const cli = meow(
  `
  Usage
    $ stowbox <command> [options]
  
  Options
    --global, -g    Target global scope
    --project, -p   Target project scope
    --github        Initialize with GitHub storage
    --local         Initialize with local storage
    --repo          Repository name for GitHub init
    --path          Storage path for local init
    --format        Output format (json, yaml, zip)
    --all           Apply command to all installed items
    --type          Asset type: skill, prompt, or mcp
    --list, -l      List mode (browse)
    --json          JSON output (browse)
    --version, -v   Print CLI version
`,
  {
    importMeta: import.meta,
    autoVersion: false,
    flags: {
      global: { type: 'boolean', shortFlag: 'g' },
      project: { type: 'boolean', shortFlag: 'p' },
      type: { type: 'string' },
      list: { type: 'boolean', shortFlag: 'l' },
      json: { type: 'boolean' },
      github: { type: 'boolean' },
      local: { type: 'boolean' },
      existing: { type: 'boolean' },
      repo: { type: 'string' },
      repository: { type: 'string' },
      path: { type: 'string' },
      format: { type: 'string' },
      all: { type: 'boolean' },
      version: { type: 'string', shortFlag: 'v' },
      yes: { type: 'boolean', shortFlag: 'y' },
      noTty: { type: 'boolean' },
      from: { type: 'string' },
      githubDest: { type: 'boolean' },
      strict: { type: 'boolean' },
      allowRule: { type: 'string', isMultiple: true },
      to: { type: 'string' },
      dryRun: { type: 'boolean' },
      file: { type: 'string' },
    },
  }
);

async function main() {
  const input = cli.input;
  const cmd = input[0];
  const args = input.slice(1);
  const options = cli.flags;

  if (options.global && options.project) {
    throw new Error('Choose --global or --project, not both.');
  }
  // Inspection must not create an environment as a side effect.
  if (cmd && !['audit', 'handoff', 'doctor', 'help'].includes(cmd)) await ensureGlobalDirs();

  switch (cmd) {
    case undefined:
      if (!process.stdin.isTTY || !process.stdout.isTTY) printHelpText();
      else await dashboardCommand();
      break;
    case 'audit':
      await auditCommand(args, options);
      break;
    case 'handoff':
      await handoffCommand(args, options);
      break;
    case 'init':
      await initCommand(args, options);
      break;
    case 'browse':
      await browseCommand(args, options);
      break;
    case 'search':
      await searchCommand(args, options);
      break;
    case 'cache':
      await cacheCommand(args);
      break;
    case 'install':
      await installCommand(args, options);
      break;
    case 'remove':
      await removeCommand(args, options);
      break;
    case 'update':
      await updateCommand(args, options);
      break;
    case 'import':
      await importCommand(args, options);
      break;
    case 'export':
      await exportCommand(args, options);
      break;
    case 'pack':
      await packCommand(args, options);
      break;
    case 'stack':
      await stackCommand(args, options);
      break;
    case 'backup':
      await backupCommand(args, options);
      break;
    case 'doctor':
      await doctorCommand(options);
      break;
    case 'config':
      await configCommand(args);
      break;
    case 'sync':
      await syncCommand(args);
      break;
    case 'info':
      await infoCommand(args);
      break;
    case 'registry':
      await registryCommand(preArgs.slice(1), options);
      break;
    case 'skill':
      await skillCommand(args, options);
      break;
    case 'suggest':
      await suggestCommand(options);
      break;
    case 'help':
      await helpCommand();
      break;
    default:
      if (cmd) {
        const suggestion = findClosestCommand(cmd);
        console.error(
          suggestion
            ? `Unknown command: "${cmd}". Did you mean "${suggestion}"?`
            : `Unknown command: "${cmd}".`
        );
      }
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        printHelpText();
        process.exit(cmd ? 1 : 0);
      }
      await helpCommand();
      if (cmd) process.exit(1);
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exit(1);
});

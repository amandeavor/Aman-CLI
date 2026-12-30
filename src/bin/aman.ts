#!/usr/bin/env node
import meow from 'meow';
import { CLI_VERSION } from '../cli/version.js';
import { printHelpText } from '../cli/help-text.js';
import { ensureGlobalDirs } from '../config/paths.js';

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
      else await (await import('../commands/dashboard.js')).dashboardCommand();
      break;
    case 'audit':
      await (await import('../commands/audit.js')).auditCommand(args, options);
      break;
    case 'handoff':
      await (await import('../commands/handoff.js')).handoffCommand(args, options);
      break;
    case 'init':
      await (await import('../commands/init.js')).initCommand(args, options);
      break;
    case 'browse':
      await (await import('../commands/browse.js')).browseCommand(args, options);
      break;
    case 'search':
      await (await import('../commands/search.js')).searchCommand(args, options);
      break;
    case 'cache':
      await (await import('../commands/cache.js')).cacheCommand(args);
      break;
    case 'install':
      await (await import('../commands/install.js')).installCommand(args, options);
      break;
    case 'remove':
      await (await import('../commands/remove.js')).removeCommand(args, options);
      break;
    case 'update':
      await (await import('../commands/update.js')).updateCommand(args, options);
      break;
    case 'import':
      await (await import('../commands/import.js')).importCommand(args, options);
      break;
    case 'export':
      await (await import('../commands/export.js')).exportCommand(args, options);
      break;
    case 'pack':
      await (await import('../commands/pack.js')).packCommand(args, options);
      break;
    case 'stack':
      await (await import('../commands/stack.js')).stackCommand(args, options);
      break;
    case 'backup':
      await (await import('../commands/backup.js')).backupCommand(args, options);
      break;
    case 'doctor':
      await (await import('../commands/doctor.js')).doctorCommand(options);
      break;
    case 'config':
      await (await import('../commands/config.js')).configCommand(args);
      break;
    case 'sync':
      await (await import('../commands/sync.js')).syncCommand(args);
      break;
    case 'info':
      await (await import('../commands/info.js')).infoCommand(args);
      break;
    case 'registry':
      await (await import('../commands/registry.js')).registryCommand(preArgs.slice(1), options);
      break;
    case 'skill':
      await (await import('../commands/skill.js')).skillCommand(args, options);
      break;
    case 'suggest':
      await (await import('../commands/suggest.js')).suggestCommand(options);
      break;
    case 'help':
      await (await import('../commands/help.js')).helpCommand();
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
      await (await import('../commands/help.js')).helpCommand();
      if (cmd) process.exit(1);
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Error: ${message}`);
  process.exit(1);
});

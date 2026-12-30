import chalk from 'chalk';
import {
  buildHandoff,
  initHandoffFile,
  HANDOFF_TARGETS,
  type HandoffPayload,
} from '../services/handoff.service.js';

export interface HandoffOptions {
  to?: string;
  dryRun?: boolean;
  json?: boolean;
  file?: string;
}

function renderHandoffText(res: HandoffPayload): void {
  console.log('');
  console.log(
    chalk.bold('Stowbox Handoff') +
      chalk.dim(`  ·  → ${res.target}${res.dryRun ? ' (dry-run)' : ''}`)
  );
  console.log(
    chalk.dim(
      `Source: ${res.handoffFound ? res.handoffFile : 'git snapshot only'}  ·  ${res.stats.bytes} B (~${res.stats.estimatedTokens} tokens)  ·  Redactions: ${res.redactions.total}`
    )
  );
  console.log('');

  if (res.redactions.total > 0) {
    const summary = Object.entries(res.redactions.rules)
      .map(([rule, count]) => `${rule}×${count}`)
      .join(', ');
    console.log(chalk.yellow('Scrubbed secrets/PII: ') + chalk.dim(summary));
  } else {
    console.log(chalk.green('✓ Clean payload') + chalk.dim(' — no secrets, emails, or OS user paths detected.'));
  }

  if (res.handoffFound && res.handoffIgnored === false) {
    console.log(
      chalk.yellow('! Note: ') +
        chalk.dim(`${res.handoffFile} is not ignored by Git. Add it to .git/info/exclude to keep it local-only.`)
    );
  }

  const p = res.parity;
  if (p.ready) {
    console.log(chalk.green('✓ Target parity:') + ` ${[...p.instructionFiles, ...p.skillPaths].join(', ')}`);
  } else {
    console.log(chalk.yellow('! Target parity:') + ` no AGENTS.md or shared skill dir found for ${p.target}`);
  }

  if (res.parity.missingInTarget.length > 0) {
    console.log(
      chalk.yellow('! MCP parity:') +
        ` ${p.target} config is missing server(s): ${p.missingInTarget.join(', ')}`
    );
  }

  for (const w of res.warnings) {
    console.log(chalk.yellow('! Warning: ') + chalk.dim(w));
  }

  if (res.dryRun) {
    console.log('');
    console.log(chalk.dim('── Outbound preview (nothing sent or written) ──'));
    console.log(res.payload);
    console.log(chalk.dim('────────────────────────────────────────────────'));
  }

  console.log('');
  console.log(chalk.bold('Next command:'));
  console.log(`  ${chalk.cyan(res.launchCommand)}`);
  if (res.target === 'opencode' || res.target === 'cursor' || res.target === 'antigravity') {
    console.log(chalk.dim(`  Prompt: ${res.clipboardPrompt}`));
  }
  console.log('');
}

export async function handoffCommand(args: string[] = [], options: HandoffOptions = {}): Promise<void> {
  if (args[0] === 'init') {
    const fileName = options.file || 'HANDOFF.md';
    const res = await initHandoffFile(process.cwd(), fileName);
    if (options.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (res.created) {
      console.log(chalk.green('✓ Created ') + res.path);
    } else {
      console.log(chalk.dim(`${fileName} already exists at ${res.path}`));
    }
    if (res.ignored === false) {
      console.log(
        chalk.dim(`Tip: add "${fileName}" to .git/info/exclude so it stays local and never pollutes .gitignore.`)
      );
    }
    return;
  }

  const target = options.to || args[0] || 'codex';
  if (!HANDOFF_TARGETS.includes(target.toLowerCase() as typeof HANDOFF_TARGETS[number])) {
    throw new Error(`Unknown handoff target "${target}". Use: ${HANDOFF_TARGETS.join(', ')} (or "handoff init").`);
  }

  const res = await buildHandoff({
    rootDir: process.cwd(),
    target,
    handoffFile: options.file || 'HANDOFF.md',
    dryRun: options.dryRun,
  });

  if (options.json) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  renderHandoffText(res);
}

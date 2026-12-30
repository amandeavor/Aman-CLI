import chalk from 'chalk';
import { runAudit, KNOWN_AUDIT_RULE_IDS, type AuditReport } from '../services/audit.service.js';

export interface AuditOptions {
  json?: boolean;
  strict?: boolean;
  allowRule?: string | string[];
}

function normalizeAllowRules(val?: string | string[]): string[] {
  if (!val) return [];
  const items = Array.isArray(val) ? val : [val];
  return items.flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
}

function renderAuditText(report: AuditReport): void {
  const { discovered, summary, findings, skipped, durationMs, root } = report;

  console.log('');
  console.log(chalk.bold('Stowbox Audit') + chalk.dim(`  ·  ${root}  ·  ${durationMs}ms`));
  console.log(
    chalk.dim(
      `Found: ${discovered.agentDirs.length} agent dir(s), ${discovered.skillFiles} SKILL.md, ${discovered.mcpConfigs.length} MCP/settings config(s), ${discovered.lockfiles.length} lockfile(s) (${summary.filesScanned} scanned, ${summary.filesSkipped} skipped)`
    )
  );
  console.log('');

  if (findings.length === 0) {
    if (summary.filesScanned === 0 && summary.filesSkipped === 0) {
      console.log(chalk.dim('No standard agent configs or skill folders found (0 scanned).'));
      console.log(
        chalk.dim('  Checked: .agents/, .claude/, .codex/, .cursor/, .opencode/, opencode.json(c), .mcp.json, skills-lock.json, AGENTS.md')
      );
      console.log('');
      return;
    }
    console.log(chalk.green('✓ Clean') + chalk.dim(' — no high-risk or advisory issues detected.'));
    console.log('');
    return;
  }

  for (const f of findings) {
    const badge =
      f.severity === 'high'
        ? chalk.red.bold('HIGH')
        : f.severity === 'warn'
        ? chalk.yellow.bold('WARN')
        : chalk.cyan('INFO');
    const loc = f.line ? `${f.file}:${f.line}` : f.file;
    console.log(`  ${badge}  ${chalk.bold(loc)} ${chalk.dim(`[${f.ruleId}]`)}`);
    console.log(`        ${f.message}`);
    console.log(`        ${chalk.dim('→ ' + f.remediation)}`);
  }

  if (skipped.length > 0) {
    console.log('');
    console.log(chalk.dim(`Skipped (${skipped.length}): ${skipped.map((s) => `${s.file} (${s.reason})`).join(', ')}`));
  }

  console.log('');
  const parts: string[] = [];
  if (summary.high > 0) parts.push(chalk.red.bold(`${summary.high} high`));
  if (summary.warn > 0) parts.push(chalk.yellow.bold(`${summary.warn} warn`));
  if (summary.info > 0) parts.push(chalk.cyan(`${summary.info} info`));
  console.log(`Result: ${parts.join(', ')}  ${chalk.dim('(read-only · zero network · secret values redacted)')}`);
  console.log('');
}

export async function auditCommand(args: string[] = [], options: AuditOptions = {}): Promise<void> {
  const targetDir = args[0] || process.cwd();
  const allowRules = normalizeAllowRules(options.allowRule);
  const unknownRules = allowRules.filter((r) => !KNOWN_AUDIT_RULE_IDS.has(r.toUpperCase()));
  if (unknownRules.length > 0 && !options.json) {
    console.error(chalk.yellow(`Warning: unknown --allow-rule ID(s): ${unknownRules.join(', ')}`));
  }
  let report: AuditReport;
  try {
    report = await runAudit(targetDir, {
      strict: Boolean(options.strict),
      allowRules,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.log(JSON.stringify({ schemaVersion: '1', error: message, exitCode: 2 }, null, 2));
    } else {
      console.error(chalk.red(`Error: ${message}`));
    }
    process.exitCode = 2;
    return;
  }

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    renderAuditText(report);
  }

  if (report.exitCode !== 0) {
    process.exitCode = report.exitCode;
  }
}

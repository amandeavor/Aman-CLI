import fs from 'fs/promises';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { AUDIT_SECRET_RULES } from './audit.service.js';
import { extractMcpServerNames } from '../utils/config-parsers.js';

const execFileAsync = promisify(execFile);

export type HandoffTarget = 'codex' | 'claude' | 'opencode' | 'cursor' | 'antigravity';

export const HANDOFF_TARGETS: HandoffTarget[] = [
  'codex',
  'claude',
  'opencode',
  'cursor',
  'antigravity',
];

export interface RedactionSummary {
  total: number;
  rules: Record<string, number>;
}

export interface TargetParity {
  target: HandoffTarget;
  instructionFiles: string[];
  skillPaths: string[];
  mcpConfigs: string[];
  configuredMcpServers: Record<string, string[]>;
  missingInTarget: string[];
  ready: boolean;
}

export interface HandoffPayload {
  version: 1;
  root: string;
  target: HandoffTarget;
  handoffFile: string;
  handoffFound: boolean;
  handoffIgnored: boolean | null;
  dryRun: boolean;
  warnings: string[];
  stats: {
    bytes: number;
    estimatedTokens: number;
  };
  git: {
    isRepo: boolean;
    branch: string | null;
    statusShort: string;
    diffStat: string;
  };
  parity: TargetParity;
  redactions: RedactionSummary;
  launchCommand: string;
  clipboardPrompt: string;
  payload: string;
}

export const HANDOFF_TEMPLATE = `# Handoff

## Goal
<!-- What are we trying to finish in this session? -->

## Current State
<!-- What already works and what is half-done -->

## Decisions Made
- 

## Rejected Approaches (Do Not Retry)
- 

## Open Blockers / Last Error
<!-- Paste the minimal error summary (secrets will be redacted on handoff) -->

## Next Check
<!-- Exact command or test to run first -->
`;

const EXTRA_REDACTION_RULES: Array<{ rule: string; pattern: RegExp; replace: (...args: string[]) => string }> = [
  {
    rule: 'private-key-block',
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----(?:[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|(?:\r?\n[A-Za-z0-9+/=]{16,}){1,})/g,
    replace: () => '[REDACTED:private-key-block]',
  },
  {
    rule: 'connection-string',
    pattern: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|amqp):\/\/([^:\s"']+):([^@\s"']+)@/gi,
    replace: (_m, user) => {
      const proto = _m.slice(0, _m.indexOf('://') + 3);
      return `${proto}${user}:[REDACTED:connection-string]@`;
    },
  },
  {
    rule: 'json-secret-field',
    pattern: /(\\?")(token|api[_-]?key|access[_-]?token|secret|password|auth(?:orization)?)\1\s*:\s*\1([^"\\]{6,})\1/gi,
    replace: (_m, q, key) => `${q}${key}${q}:${q}[REDACTED:json-secret-field]${q}`,
  },
  {
    rule: 'url-encoded-token',
    pattern: /\b(?:sk%2[dD](?:proj%2[dD]|ant%2[dD])?|ghp%5[fF]|github_pat%5[fF])[A-Za-z0-9%_\-]{20,}/g,
    replace: () => '[REDACTED:url-encoded-token]',
  },
  {
    rule: 'env-secret-assignment',
    pattern: /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*)\s*=\s*["']?([^\s"']{6,})["']?/g,
    replace: (_m, key) => `${key}=[REDACTED:env-secret-assignment]`,
  },
  {
    rule: 'bearer-token',
    pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*/gi,
    replace: () => 'Bearer [REDACTED:bearer-token]',
  },
  {
    rule: 'email-address',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replace: () => '[REDACTED:email-address]',
  },
  {
    rule: 'local-os-path',
    pattern: /(?:\\\\[A-Za-z0-9._-]+\\[A-Za-z0-9._$-]+|[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`]+|\\\/Users\\\/[^\\/\s"'`]+|\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+)/gi,
    replace: () => '[REDACTED:local-os-path]',
  },
];

const B64_CANDIDATE_RE = /\b([A-Za-z0-9+/]{32,}={0,2})\b/g;

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function runGit(root: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd: root, maxBuffer: 512 * 1024 });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function isFileIgnored(root: string, relFile: string): Promise<boolean | null> {
  try {
    await execFileAsync('git', ['check-ignore', '-q', '--', relFile], { cwd: root });
    return true;
  } catch (err) {
    const e = err as { code?: number | string };
    if (e.code === 1) return false;
    return null;
  }
}

/**
 * Redacts likely credentials, emails, and local OS user paths from outbound handoff text.
 * Never returns or logs matched secret values.
 */
export function redactPayload(input: string): { text: string; redactions: RedactionSummary } {
  let text = input;
  const rules: Record<string, number> = {};
  let total = 0;

  const bump = (rule: string) => {
    rules[rule] = (rules[rule] || 0) + 1;
    total++;
  };

  // Run full-block/structural rules FIRST (so PEM block replaces body before header-only rule fires)
  for (const extra of EXTRA_REDACTION_RULES) {
    text = text.replace(extra.pattern, (...args) => {
      bump(extra.rule);
      return extra.replace(...(args as string[]));
    });
  }

  for (const { rule, pattern } of AUDIT_SECRET_RULES) {
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    text = text.replace(re, () => {
      bump(rule);
      return `[REDACTED:${rule}]`;
    });
  }

  // Catch base64-encoded .env / secret lines
  text = text.replace(B64_CANDIDATE_RE, (full, b64: string) => {
    try {
      const decoded = Buffer.from(b64, 'base64').toString('utf8');
      if (
        /(?:SECRET|TOKEN|API_KEY|PASSWORD)\s*=/i.test(decoded) ||
        AUDIT_SECRET_RULES.some(({ pattern }) => pattern.test(decoded))
      ) {
        bump('base64-encoded-secret');
        return '[REDACTED:base64-encoded-secret]';
      }
    } catch {}
    return full;
  });

  return { text, redactions: { total, rules } };
}

const TARGET_MCP_FILES: Record<HandoffTarget, string[]> = {
  codex: ['.codex/config.toml'],
  claude: ['.mcp.json', 'mcp.json'],
  opencode: ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'],
  cursor: ['.cursor/mcp.json', '.mcp.json'],
  antigravity: ['.mcp.json', 'mcp.json'],
};

const ALL_MCP_FILES = [
  '.mcp.json',
  'mcp.json',
  '.cursor/mcp.json',
  '.vscode/mcp.json',
  '.codex/config.toml',
  'opencode.json',
  'opencode.jsonc',
  '.opencode/opencode.json',
  '.opencode/opencode.jsonc',
];

export async function checkTargetParity(root: string, target: HandoffTarget): Promise<TargetParity> {
  const instructionFiles: string[] = [];
  const skillPaths: string[] = [];
  const mcpConfigs: string[] = [];
  const configuredMcpServers: Record<string, string[]> = {};

  for (const f of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules']) {
    if (await exists(path.join(root, f))) instructionFiles.push(f);
  }

  const candidateSkillDirs =
    target === 'claude'
      ? ['.claude/skills', '.agents/skills']
      : target === 'cursor'
      ? ['.cursor/rules', '.agents/skills']
      : target === 'opencode'
      ? ['.opencode/skills', '.agents/skills', '.claude/skills']
      : ['.agents/skills', '.codex/skills'];

  for (const rel of candidateSkillDirs) {
    if (await exists(path.join(root, rel))) skillPaths.push(rel);
  }

  const allServers = new Set<string>();
  const targetServers = new Set<string>();
  const targetFiles = new Set(TARGET_MCP_FILES[target]);

  for (const rel of ALL_MCP_FILES) {
    const full = path.join(root, rel);
    if (!(await exists(full))) continue;
    mcpConfigs.push(rel);
    try {
      const content = await fs.readFile(full, 'utf8');
      const names = extractMcpServerNames(content, rel, { activeOnly: true });
      configuredMcpServers[rel] = names;
      for (const n of names) {
        allServers.add(n);
        if (targetFiles.has(rel)) targetServers.add(n);
      }
    } catch {}
  }

  // Only flag missing servers if the repo actually defines MCP servers somewhere
  const missingInTarget =
    allServers.size > 0
      ? [...allServers].filter((n) => !targetServers.has(n)).sort()
      : [];

  const hasTargetMcpConfig = mcpConfigs.some((rel) => targetFiles.has(rel));

  return {
    target,
    instructionFiles,
    skillPaths,
    mcpConfigs,
    configuredMcpServers,
    missingInTarget,
    ready: instructionFiles.length > 0 || skillPaths.length > 0 || hasTargetMcpConfig,
  };
}

export function buildLaunchCommand(target: HandoffTarget, handoffFile: string): {
  launchCommand: string;
  clipboardPrompt: string;
} {
  const prompt = `Read ${handoffFile} and continue from Next Check.`;
  switch (target) {
    case 'codex':
      // Interactive positional prompt (avoids non-interactive `codex exec`)
      return { launchCommand: `codex "${prompt}"`, clipboardPrompt: prompt };
    case 'claude':
      // Interactive positional prompt (avoids single-turn `-p/--print`)
      return { launchCommand: `claude "${prompt}"`, clipboardPrompt: prompt };
    case 'opencode':
      // Safe cross-version default (OpenCode V1/V2 flags shifted)
      return { launchCommand: 'opencode', clipboardPrompt: prompt };
    case 'cursor':
      return { launchCommand: 'cursor .', clipboardPrompt: prompt };
    case 'antigravity':
      return { launchCommand: '# Open workspace in Antigravity', clipboardPrompt: prompt };
  }
}

export async function initHandoffFile(
  rootDir: string = process.cwd(),
  fileName: string = 'HANDOFF.md'
): Promise<{ path: string; created: boolean; ignored: boolean | null }> {
  const target = path.resolve(rootDir, fileName);
  const existsAlready = await exists(target);
  if (!existsAlready) {
    await fs.writeFile(target, HANDOFF_TEMPLATE, 'utf8');
  }
  const ignored = await isFileIgnored(rootDir, fileName);
  return { path: target, created: !existsAlready, ignored };
}

export async function buildHandoff(options: {
  rootDir?: string;
  target?: string;
  handoffFile?: string;
  dryRun?: boolean;
}): Promise<HandoffPayload> {
  const root = path.resolve(options.rootDir || process.cwd());
  const rawTarget = (options.target || 'codex').toLowerCase();
  if (!HANDOFF_TARGETS.includes(rawTarget as HandoffTarget)) {
    throw new Error(`Unsupported target "${rawTarget}". Choose one of: ${HANDOFF_TARGETS.join(', ')}`);
  }
  const target = rawTarget as HandoffTarget;
  const handoffFile = options.handoffFile || 'HANDOFF.md';
  const handoffPath = path.resolve(root, handoffFile);

  let handoffFound = false;
  let handoffText = '';
  if (await exists(handoffPath)) {
    handoffFound = true;
    handoffText = await fs.readFile(handoffPath, 'utf8');
  }

  const branch = await runGit(root, ['branch', '--show-current']);
  const isRepo = branch !== null || (await runGit(root, ['rev-parse', '--is-inside-work-tree'])) === 'true';
  const handoffIgnored = isRepo ? await isFileIgnored(root, handoffFile) : null;
  const statusShort = isRepo ? (await runGit(root, ['status', '--short'])) || '(clean working tree)' : '(not a git repository)';
  const diffStat = isRepo ? (await runGit(root, ['diff', '--stat'])) || '(no unstaged diff)' : '';

  const sections: string[] = [
    handoffFound
      ? handoffText.trim()
      : '# Handoff\n\n(No HANDOFF.md found — run `stowbox handoff init` to add Goal, Decisions Made, Rejected Approaches, and Next Check.)',
    '',
    '## Workspace Snapshot',
    `- Branch: ${branch || 'unknown'}`,
    '',
    '### git status --short',
    '```',
    statusShort,
    '```',
  ];

  if (diffStat) {
    sections.push('', '### git diff --stat', '```', diffStat, '```');
  }

  const rawPayload = sections.join('\n');
  const { text: payload, redactions } = redactPayload(rawPayload);
  const bytes = Buffer.byteLength(payload, 'utf8');
  const estimatedTokens = Math.ceil(bytes / 4);
  const warnings: string[] = [];
  if (bytes > 32 * 1024) {
    warnings.push(`Payload is large (${bytes} B, ~${estimatedTokens} tokens). Trim ${handoffFile} under 32 KB so the target agent reads all of it.`);
  }
  const parity = await checkTargetParity(root, target);
  const { launchCommand, clipboardPrompt } = buildLaunchCommand(target, handoffFile);

  return {
    version: 1,
    root,
    target,
    handoffFile,
    handoffFound,
    handoffIgnored,
    dryRun: Boolean(options.dryRun),
    warnings,
    stats: { bytes, estimatedTokens },
    git: { isRepo, branch, statusShort, diffStat },
    parity,
    redactions,
    launchCommand,
    clipboardPrompt,
    payload,
  };
}

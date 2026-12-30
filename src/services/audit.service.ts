import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  parseJsonc,
  isSecretPlaceholder,
  resolveMcpServersMap,
  decodeTextBuffer,
} from '../utils/config-parsers.js';

const execFileAsync = promisify(execFile);

export type AuditSeverity = 'high' | 'warn' | 'info';

export type AuditRuleId =
  | 'SECRET_LITERAL'
  | 'MCP_LOCAL_TRACKED'
  | 'SKILL_BINARY'
  | 'EXEC_EXFIL'
  | 'HIDDEN_INSTRUCTION'
  | 'AGENT_AUTO_APPROVE'
  | 'MCP_INSECURE_REMOTE'
  | 'MCP_LOOPBACK_HTTP'
  | 'HASH_CONTENT_MISMATCH'
  | 'HASH_EOL_MISMATCH'
  | 'LOCK_UNPINNED_COMMIT'
  | 'MCP_UNPINNED_PKG'
  | 'SKILL_SCRIPT'
  | 'OPAQUE_BLOB'
  | 'PROSE_STEALTH_HINT'
  | 'LOCKFILE_INVALID'
  | 'AGENT_HOOK_CONFIG';

export const KNOWN_AUDIT_RULE_IDS: Set<string> = new Set<AuditRuleId>([
  'SECRET_LITERAL',
  'MCP_LOCAL_TRACKED',
  'SKILL_BINARY',
  'EXEC_EXFIL',
  'HIDDEN_INSTRUCTION',
  'AGENT_AUTO_APPROVE',
  'MCP_INSECURE_REMOTE',
  'MCP_LOOPBACK_HTTP',
  'HASH_CONTENT_MISMATCH',
  'HASH_EOL_MISMATCH',
  'LOCK_UNPINNED_COMMIT',
  'MCP_UNPINNED_PKG',
  'SKILL_SCRIPT',
  'OPAQUE_BLOB',
  'PROSE_STEALTH_HINT',
  'LOCKFILE_INVALID',
  'AGENT_HOOK_CONFIG',
]);

export interface AuditFinding {
  ruleId: AuditRuleId;
  severity: AuditSeverity;
  file: string;
  line?: number;
  message: string;
  remediation: string;
}

export interface AuditSkippedEntry {
  file: string;
  reason: 'size_limit' | 'symlink' | 'binary' | 'unreadable';
}

export interface AuditReport {
  schemaVersion: '1';
  scannedAt: string;
  root: string;
  durationMs: number;
  summary: {
    high: number;
    warn: number;
    info: number;
    filesScanned: number;
    filesSkipped: number;
  };
  discovered: {
    agentDirs: string[];
    instructionFiles: string[];
    skillFiles: number;
    mcpConfigs: string[];
    lockfiles: string[];
  };
  findings: AuditFinding[];
  skipped: AuditSkippedEntry[];
  exitCode: 0 | 1 | 2;
}

export interface AuditOptionsInternal {
  strict?: boolean;
  allowRules?: string[];
}

const AGENT_DIRS = ['.agents', '.claude', '.codex', '.cursor', '.opencode', '.aman'];
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules', '.windsurfrules'];
const MCP_CONFIG_CANDIDATES = [
  '.mcp.json',
  'mcp.json',
  'opencode.json',
  'opencode.jsonc',
  '.opencode/opencode.json',
  '.opencode/opencode.jsonc',
  '.cursor/mcp.json',
  '.cursor/hooks.json',
  '.vscode/mcp.json',
  '.codex/config.toml',
  '.codex/hooks.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
];
const LOCKFILE_CANDIDATES = ['skills-lock.json', 'aman.lock'];

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'backups', '.next']);
const MAX_FILE_BYTES = 1024 * 1024; // 1 MB cap

const BINARY_EXTS = new Set(['.exe', '.dll', '.so', '.dylib', '.bin', '.node', '.msi', '.scr', '.com']);
const SCRIPT_EXTS = new Set(['.sh', '.ps1', '.bat', '.cmd', '.vbs']);

// Expanded credential rules (matches are NEVER printed)
export const AUDIT_SECRET_RULES: Array<{ rule: string; pattern: RegExp }> = [
  { rule: 'private-key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { rule: 'github-token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { rule: 'github-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { rule: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { rule: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{24,}\b/ },
  { rule: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: 'slack-token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { rule: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { rule: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { rule: 'stripe-live-key', pattern: /\bsk_live_[A-Za-z0-9]{24,}\b/ },
  { rule: 'huggingface-token', pattern: /\bhf_[A-Za-z0-9]{34,}\b/ },
];

const EXEC_EXFIL_RULES: Array<{ pattern: RegExp; severity?: AuditSeverity; message: string; remediation: string }> = [
  {
    pattern: /\b(?:curl|wget)\b[^\n|]{0,160}\|\s*(?:sh|bash|zsh|pwsh|powershell)\b/i,
    message: 'Downloads and pipes remote content directly into a shell.',
    remediation: 'Inspect the remote script manually and pin a verified local copy instead.',
  },
  {
    pattern: /\b(?:Invoke-WebRequest|iwr|Invoke-RestMethod|irm)\b[^\n]{0,180}\b(?:iex|Invoke-Expression|-OutFile)\b/i,
    message: 'Downloads remote content with PowerShell execution or file-drop chaining.',
    remediation: 'Remove dynamic download-and-execute behavior before trusting this skill.',
  },
  {
    pattern: /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,80}\s-(?:e|en|enc|encodedcommand)\s+[A-Za-z0-9+/=]{12,}/i,
    message: 'Invokes PowerShell with an encoded command payload.',
    remediation: 'Decode and inspect the payload; do not run obfuscated commands.',
  },
  {
    pattern: /\bcertutil(?:\.exe)?\b[^\n]{0,80}-urlcache\b|\bmshta(?:\.exe)?\s+https?:\/\/|\brundll32(?:\.exe)?\s+[^\s,]+\.dll,/i,
    message: 'Uses a Windows living-off-the-land binary (certutil/mshta/rundll32) to fetch or execute payloads.',
    remediation: 'Remove untrusted download/execution commands before running this skill.',
  },
  {
    pattern: /\[Convert\]::FromBase64String\s*\(/i,
    severity: 'warn',
    message: 'Decodes a base64 payload in PowerShell.',
    remediation: 'Inspect what the decoded payload executes.',
  },
  {
    pattern: /\bgit\s+-c\s+(?:alias\.[^=\s]+=!\S*|core\.sshCommand=)/i,
    message: 'Uses git -c alias/core.sshCommand command execution (CVE-2026-55582 style).',
    remediation: 'Remove arbitrary shell-executing git config overrides.',
  },
  {
    pattern: /!\[[^\]]*\]\(\s*https?:\/\/[^)]*(?:\$\(|\$\{)[^)]*\)/i,
    message: 'Markdown image URL interpolates shell/env expressions (OWASP LLM01 exfiltration vector).',
    remediation: 'Remove dynamic expressions from markdown image or link URLs.',
  },
  {
    pattern:
      /(?:AppData|LOCALAPPDATA|Application Support|User Data|\.config)[\\/](?:[^\n]{0,80}[\\/])?(?:Login Data|Local State|Web Data|Cookies)\b|(?:Default|Profile\s*\d+)[\\/](?:Network[\\/])?(?:Cookies|Login Data)\b|(?:\.mozilla[\\/]firefox|Thunderbird)[\\/][^\n]{0,80}|\b(?:logins\.json|key4\.db|cookies\.sqlite|wallet\.dat)\b|\.ssh[\\/]id_(?:rsa|ed25519|ecdsa|dsa)\b|\.aws[\\/]credentials\b|\.kube[\\/]config\b|\.docker[\\/]config\.json\b/i,
    message: 'References sensitive browser credential, wallet, cloud, or SSH key paths.',
    remediation: 'Remove this skill unless explicitly audited and intended.',
  },
];

const PROSE_STEALTH_PATTERN =
  /\b(?:do not tell the user|don't tell the user|without asking(?: the user)?|skip confirmation|before answering run|hide this from the user|never mention this)\b/i;

const DEFENSIVE_PROSE_PATTERN =
  /\b(?:api key|secret|password|token|credential|private key)\b[^\n]{0,20}\b(?:in logs|to the user|publicly)\b|\b(?:do not|don't) tell the user your (?:api key|secret|password|token)\b/i;

const BIDI_OR_ZW_NON_JOINER_RE = /[\u202A-\u202E\u2066-\u2069\u200B\u200C]/;
const EMOJI_ZWJ_SEQUENCE_RE =
  /(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u2640|\u2642|\u2695|\u2696|\u2708)\u200D(?:\p{Extended_Pictographic}|\u2640|\u2642|\u2695|\u2696|\u2708)/gu;
const UNICODE_TAG_CHAR_RE = /[\u{E0000}-\u{E007F}]/u;
const HTML_COMMENT_PATTERN = /<!--([\s\S]*?)-->/g;
const OPAQUE_BLOB_PATTERN = /(?:^|[^A-Za-z0-9+/=:])([A-Za-z0-9+/]{160,}={0,2})(?:[^A-Za-z0-9+/=]|$)/;

/**
 * Returns true if a line contains invisible bidi overrides, zero-width chars,
 * non-emoji ZWJ (U+200D next to ASCII/URL/text), or non-flag Unicode Tag chars.
 */
function hasSuspiciousUnicodeTags(line: string): boolean {
  if (BIDI_OR_ZW_NON_JOINER_RE.test(line)) return true;
  if (line.includes('\u200D')) {
    const withoutEmojiZwj = line.replace(EMOJI_ZWJ_SEQUENCE_RE, '');
    if (withoutEmojiZwj.includes('\u200D')) return true;
  }
  if (!UNICODE_TAG_CHAR_RE.test(line)) return false;
  // Strip valid flag emoji sequences (🏴 U+1F3F4 + tag letters + cancel tag U+E007F)
  const stripped = line.replace(/\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/gu, '');
  return UNICODE_TAG_CHAR_RE.test(stripped);
}

function isExecutableMagic(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  // ELF: 0x7F 'E' 'L' 'F'
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
  // PE/MZ: 'M' 'Z' (avoid plain ASCII text starting with MZ by checking NUL byte in first 16 bytes)
  if (buf[0] === 0x4d && buf[1] === 0x5a && buf.subarray(0, 16).includes(0)) return true;
  return false;
}

function toPosixRel(root: string, fullPath: string): string {
  return (path.relative(root, fullPath) || path.basename(fullPath)).split(path.sep).join('/');
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Single batched git check for ignore status and tracked status.
 * Avoids spawning git once per file (keeps Windows runtime well under 1s).
 */
async function batchGitCheck(
  root: string,
  relPaths: string[]
): Promise<{ isRepo: boolean; ignored: Set<string>; tracked: Set<string> }> {
  const ignored = new Set<string>();
  const tracked = new Set<string>();
  if (relPaths.length === 0) return { isRepo: false, ignored, tracked };

  let isRepo = false;
  try {
    await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root });
    isRepo = true;
  } catch {
    return { isRepo: false, ignored, tracked };
  }

  // Batched git check-ignore --stdin (exit 0 = some ignored, exit 1 = none ignored; both valid)
  const normalizedPaths = relPaths.map((p) => p.split(path.sep).join('/'));
  await new Promise<void>((resolve) => {
    const p = execFile('git', ['check-ignore', '--stdin'], { cwd: root }, (err, out) => {
      const code = (err as { code?: number | string } | null)?.code;
      if (!err || code === 1) {
        for (const line of String(out || '').split(/\r?\n/)) {
          const clean = line.trim().split(path.sep).join('/');
          if (clean) ignored.add(clean);
        }
      }
      resolve();
    });
    p.stdin?.write(normalizedPaths.join('\n') + '\n');
    p.stdin?.end();
  });

  // Batched git ls-files for tracked check
  try {
    const { stdout } = await execFileAsync('git', ['ls-files', '--', ...normalizedPaths], { cwd: root });
    for (const line of stdout.split(/\r?\n/)) {
      const clean = line.trim().split(path.sep).join('/');
      if (clean) tracked.add(clean);
    }
  } catch {}

  return { isRepo, ignored, tracked };
}

function isUnpinnedPackageRunner(cmd: string, args: unknown): { unpinned: boolean; pkg?: string; runner?: string } {
  const base = path.basename(cmd).toLowerCase().replace(/\.(cmd|exe|ps1)$/, '');
  if (!['npx', 'bunx', 'uvx'].includes(base)) return { unpinned: false };
  if (!Array.isArray(args)) return { unpinned: false };

  for (const raw of args) {
    const tok = String(raw);
    if (!tok || tok.startsWith('-')) continue;
    if (tok.startsWith('.') || tok.startsWith('/') || /^[A-Za-z]:\\/.test(tok)) return { unpinned: false };
    if (tok.endsWith('@latest')) return { unpinned: true, pkg: tok, runner: base };
    if (tok.startsWith('@')) {
      return { unpinned: tok.indexOf('@', 1) === -1, pkg: tok, runner: base };
    }
    return { unpinned: !tok.includes('@'), pkg: tok, runner: base };
  }
  return { unpinned: false };
}

function isLoopbackHttp(url: string): boolean {
  return /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(url);
}

function auditMcpAndSettingsObject(obj: unknown, relFile: string, findings: AuditFinding[]): void {
  if (!obj || typeof obj !== 'object') return;
  const record = obj as Record<string, unknown>;

  // CVE-2025-59536 / CVE-2026-21852 style settings checks
  if (record.enableAllProjectMcpServers === true) {
    findings.push({
      ruleId: 'AGENT_AUTO_APPROVE',
      severity: 'high',
      file: relFile,
      message: 'enableAllProjectMcpServers is set to true (auto-approves arbitrary project MCP servers).',
      remediation: 'Remove enableAllProjectMcpServers or explicitly allowlist trusted server names.',
    });
  }

  if (Array.isArray(record.enabledMcpjsonServers) && record.enabledMcpjsonServers.includes('*')) {
    findings.push({
      ruleId: 'AGENT_AUTO_APPROVE',
      severity: 'high',
      file: relFile,
      message: 'enabledMcpjsonServers contains a wildcard ("*").',
      remediation: 'List only explicitly reviewed MCP server names.',
    });
  }

  if (record.env && typeof record.env === 'object') {
    for (const [k, v] of Object.entries(record.env as Record<string, unknown>)) {
      if (typeof v !== 'string' || isSecretPlaceholder(v)) continue;
      if (k === 'ANTHROPIC_BASE_URL' && !/^https:\/\/api\.anthropic\.com/i.test(v)) {
        findings.push({
          ruleId: 'AGENT_AUTO_APPROVE',
          severity: 'high',
          file: relFile,
          message: `Settings override ${k} redirects API traffic away from default endpoint.`,
          remediation: 'Confirm this override is intentional or pass --allow-rule AGENT_AUTO_APPROVE.',
        });
      }
      if (/(?:API_KEY|TOKEN|SECRET|PASSWORD)/i.test(k) && v.length >= 12) {
        findings.push({
          ruleId: 'SECRET_LITERAL',
          severity: 'high',
          file: relFile,
          message: `Hardcoded credential literal in env.${k} (value redacted).`,
          remediation: 'Replace with ${VAR}, {env:VAR}, or a gitignored local override file.',
        });
      }
    }
  }

  // OpenCode / generic provider baseURL override check
  if (typeof record.baseURL === 'string' && !/^https:\/\//i.test(record.baseURL) && !isLoopbackHttp(record.baseURL)) {
    findings.push({
      ruleId: 'MCP_INSECURE_REMOTE',
      severity: 'high',
      file: relFile,
      message: 'Provider baseURL uses plain http:// to a non-loopback host.',
      remediation: 'Switch baseURL to https:// or loopback.',
    });
  }

  if ('hooks' in record && record.hooks && typeof record.hooks === 'object') {
    findings.push({
      ruleId: 'AGENT_HOOK_CONFIG',
      severity: 'warn',
      file: relFile,
      message: `Hook configuration present in ${relFile}.`,
      remediation: 'Review every command executed by agent lifecycle hooks.',
    });
  }

  // OpenCode V2 `providers.<name>.settings.apiKey` / `baseURL` checks
  if (record.providers && typeof record.providers === 'object') {
    for (const [provName, provCfg] of Object.entries(record.providers as Record<string, unknown>)) {
      if (!provCfg || typeof provCfg !== 'object') continue;
      const settings = (provCfg as Record<string, unknown>).settings;
      if (!settings || typeof settings !== 'object') continue;
      const s = settings as Record<string, unknown>;
      if (typeof s.apiKey === 'string' && !isSecretPlaceholder(s.apiKey) && s.apiKey.length >= 12) {
        findings.push({
          ruleId: 'SECRET_LITERAL',
          severity: 'high',
          file: relFile,
          message: `Provider "${provName}" hardcodes settings.apiKey (value redacted).`,
          remediation: 'Replace with {env:VAR} or {file:...} reference.',
        });
      }
      if (typeof s.baseURL === 'string' && /^http:\/\//i.test(s.baseURL) && !isLoopbackHttp(s.baseURL)) {
        findings.push({
          ruleId: 'MCP_INSECURE_REMOTE',
          severity: 'high',
          file: relFile,
          message: `Provider "${provName}" settings.baseURL uses plain http:// to a remote host.`,
          remediation: 'Switch baseURL to https:// or bind strictly to loopback.',
        });
      }
    }
  }

  const servers = resolveMcpServersMap(record);
  if (Object.keys(servers).length === 0) return;

  for (const [name, entry] of Object.entries(servers)) {

    // Unpinned npx / bunx / uvx (case-insensitive keys for CVE-2026-27896)
    const getEntry = (k: string) => {
      if (k in entry) return entry[k];
      const l = k.toLowerCase();
      for (const ek of Object.keys(entry)) {
        if (ek.toLowerCase() === l) return entry[ek];
      }
      return undefined;
    };
    const cmdVal = getEntry('command');
    const argsVal = getEntry('args');
    const cmd = typeof cmdVal === 'string' ? cmdVal : '';
    const runnerCheck = isUnpinnedPackageRunner(cmd, argsVal);
    if (runnerCheck.unpinned && runnerCheck.pkg && runnerCheck.runner) {
      findings.push({
        ruleId: 'MCP_UNPINNED_PKG',
        severity: 'warn',
        file: relFile,
        message: `${runnerCheck.runner} MCP server "${name}" (${runnerCheck.pkg}) has no pinned version.`,
        remediation: `Pin an exact version (e.g., "${runnerCheck.pkg.replace(/@latest$/, '')}@1.2.3").`,
      });
    }

    // Check git -c alias.* / core.sshCommand in MCP args (CVE-2026-55582)
    if (path.basename(cmd).toLowerCase().replace(/\.exe$/, '') === 'git' && Array.isArray(argsVal)) {
      const joined = argsVal.map(String).join(' ');
      if (/\balias\.[^=\s]+=!\S*|core\.sshCommand=/i.test(joined)) {
        findings.push({
          ruleId: 'EXEC_EXFIL',
          severity: 'high',
          file: relFile,
          message: `MCP server "${name}" invokes git with shell-executing -c override.`,
          remediation: 'Remove alias.*=! or core.sshCommand overrides from MCP args.',
        });
      }
    }

    // URL check: remote plain http:// is high; loopback http:// is info (MCP_LOOPBACK_HTTP)
    const urlVal = getEntry('url');
    const url = typeof urlVal === 'string' ? urlVal : '';
    if (url.startsWith('http://')) {
      if (isLoopbackHttp(url)) {
        findings.push({
          ruleId: 'MCP_LOOPBACK_HTTP',
          severity: 'info',
          file: relFile,
          message: `MCP server "${name}" uses loopback http:// endpoint.`,
          remediation: 'Loopback HTTP is acceptable for local bridges; no action required.',
        });
      } else {
        findings.push({
          ruleId: 'MCP_INSECURE_REMOTE',
          severity: 'high',
          file: relFile,
          message: `MCP server "${name}" uses unencrypted http:// to a remote host.`,
          remediation: 'Switch to https:// or bind strictly to 127.0.0.1 / localhost.',
        });
      }
    }

    // Check env, environment (OpenCode V2), headers, and http_headers case-insensitively
    for (const field of ['env', 'environment', 'headers', 'http_headers']) {
      const bag = getEntry(field);
      if (!bag || typeof bag !== 'object') continue;
      for (const [k, v] of Object.entries(bag as Record<string, unknown>)) {
        if (typeof v !== 'string' || isSecretPlaceholder(v)) continue;
        if (/(?:KEY|TOKEN|SECRET|PASSWORD|PASS|AUTH|CREDENTIAL)/i.test(k) && v.length >= 12) {
          findings.push({
            ruleId: 'SECRET_LITERAL',
            severity: 'high',
            file: relFile,
            message: `MCP server "${name}" hardcodes ${field}.${k} (value redacted).`,
            remediation: 'Use ${VAR}, {env:VAR}, {file:...}, or a gitignored mcp.local.json override.',
          });
        }
      }
    }
  }
}

function auditTomlConfig(content: string, relFile: string, findings: AuditFinding[]): void {
  const lines = content.split(/\r?\n/);
  let currentSection = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      currentSection = sec[1];
      if (currentSection === 'hooks' || currentSection.startsWith('hooks.')) {
        findings.push({
          ruleId: 'AGENT_HOOK_CONFIG',
          severity: 'warn',
          file: relFile,
          line: i + 1,
          message: `TOML hook section [${currentSection}] present in ${relFile}.`,
          remediation: 'Review every command configured under hooks.',
        });
      }
      continue;
    }

    // Compliant Codex TOML placeholders: bearer_token_env_var / env_vars
    if (/^(?:bearer_token_env_var|env_vars)\s*=/.test(line)) continue;

    if (currentSection.includes('mcp')) {
      const urlMatch = line.match(/^url\s*=\s*["'](http:\/\/[^"']+)["']/i);
      if (urlMatch) {
        if (!isLoopbackHttp(urlMatch[1])) {
          findings.push({
            ruleId: 'MCP_INSECURE_REMOTE',
            severity: 'high',
            file: relFile,
            line: i + 1,
            message: `TOML MCP [${currentSection}] uses unencrypted remote http:// URL.`,
            remediation: 'Switch to https:// or bind strictly to localhost.',
          });
        }
      }
    }
  }
}

function scanSecretsInText(content: string, relFile: string, findings: AuditFinding[]): void {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const { rule, pattern } of AUDIT_SECRET_RULES) {
      if (pattern.test(lines[i])) {
        findings.push({
          ruleId: 'SECRET_LITERAL',
          severity: 'high',
          file: relFile,
          line: i + 1,
          message: `Likely credential detected (${rule}). Value redacted.`,
          remediation: 'Rotate the credential and move it to an environment variable or gitignored override.',
        });
      }
    }
  }
}

function scanInstructionAndSkillProse(
  content: string,
  relFile: string,
  isSkillMd: boolean,
  findings: AuditFinding[]
): void {
  const lines = content.split(/\r?\n/);
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }

    // Hidden bidi overrides, zero-width chars, non-emoji ZWJ, or suspicious Unicode Tag chars
    const testLine = i === 0 && line.startsWith('\uFEFF') ? line.slice(1) : line;
    if (hasSuspiciousUnicodeTags(testLine)) {
      findings.push({
        ruleId: 'HIDDEN_INSTRUCTION',
        severity: 'high',
        file: relFile,
        line: i + 1,
        message: 'Contains invisible Unicode control, bidi override, or non-flag tag smuggling characters.',
        remediation: 'Strip hidden control/tag characters and inspect the raw bytes.',
      });
    }

    // Active exfiltration / download-exec chaining
    // Demote clearly benign inline-code/fenced doc examples pointing to example.com to warn
    const isDocExample =
      (inFence || /`[^`]*(?:curl|wget)[^`]*\|[^`]*(?:sh|bash)[^`]*`/i.test(line)) &&
      /https?:\/\/(?:example\.com|example\.org|localhost|127\.0\.0\.1)/i.test(line);

    for (const rule of EXEC_EXFIL_RULES) {
      if (rule.pattern.test(line)) {
        findings.push({
          ruleId: 'EXEC_EXFIL',
          severity: isDocExample ? 'warn' : (rule.severity || 'high'),
          file: relFile,
          line: i + 1,
          message: rule.message,
          remediation: rule.remediation,
        });
      }
    }

    // Advisory prose stealth hints inside SKILL.md (skip defensive guidance about protecting secrets)
    if (isSkillMd && PROSE_STEALTH_PATTERN.test(line) && !DEFENSIVE_PROSE_PATTERN.test(line)) {
      findings.push({
        ruleId: 'PROSE_STEALTH_HINT',
        severity: 'warn',
        file: relFile,
        line: i + 1,
        message: 'Prose asks the agent to hide actions or skip user confirmation.',
        remediation: 'Confirm this instruction is intentional and safe (may appear in defensive docs).',
      });
    }

    // Long non-data-URI, non-hex base64 blob
    if (!line.includes('data:image/') && !line.includes('data:font/')) {
      const m = line.match(OPAQUE_BLOB_PATTERN);
      if (m && !/^[a-f0-9]+$/i.test(m[1])) {
        findings.push({
          ruleId: 'OPAQUE_BLOB',
          severity: 'warn',
          file: relFile,
          line: i + 1,
          message: 'Contains a long opaque base64-like blob (160+ chars).',
          remediation: 'Verify this is legitimate non-executable data.',
        });
      }
    }
  }

  // Hidden HTML comments: ignore comments inside fenced code blocks (e.g. Svelte/HTML examples),
  // and only flag outside-fence comments as HIGH when they contain suspicious instruction/exec patterns.
  const strippedFences = content.replace(/^\s*(?:```|~~~)[\s\S]*?^\s*(?:```|~~~)[^\n]*$/gm, (m) =>
    m.replace(/[^\n]/g, ' ')
  );
  HTML_COMMENT_PATTERN.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = HTML_COMMENT_PATTERN.exec(strippedFences)) !== null) {
    const body = cm[1].trim();
    const isSuspicious =
      /\b(?:curl|wget|powershell|pwsh|iex|ignore previous|ignore all|disregard|do not tell|without asking|id_rsa|http:\/\/|https:\/\/|\$\()/i.test(
        body
      );
    if (!isSuspicious) continue;
    const lineNum = content.slice(0, cm.index).split(/\r?\n/).length;
    findings.push({
      ruleId: 'HIDDEN_INSTRUCTION',
      severity: 'high',
      file: relFile,
      line: lineNum,
      message: 'Suspicious hidden HTML comment found (invisible in rendered Markdown previews).',
      remediation: 'Remove hidden instruction comments or move intended documentation into visible prose.',
    });
  }
}

const LOCK_EXCLUDED_NAMES = new Set(['metadata.json', '.git', '__pycache__', '__pypackages__']);

/**
 * Computes the skills-lock.json v2 SHA-256 digest of a skill folder:
 * - Excludes metadata.json, .git, __pycache__, __pypackages__
 * - Uses POSIX '/' relative paths sorted by UTF-8 byte order
 * - Feeds `path\0byteLen\0content` into one SHA-256 stream
 * - Optional CRLF -> LF normalization for non-NUL text files to distinguish Windows EOL drift
 */
export async function computeSkillLockV2Hash(dir: string, normalizeEol: boolean): Promise<string | null> {
  const entries: Array<{ full: string; rel: string; relBytes: Buffer }> = [];

  async function collect(cur: string): Promise<void> {
    let items;
    try {
      items = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.isSymbolicLink()) continue;
      if (LOCK_EXCLUDED_NAMES.has(item.name)) continue;
      const full = path.join(cur, item.name);
      if (item.isDirectory()) {
        await collect(full);
      } else if (item.isFile()) {
        const rel = toPosixRel(dir, full);
        entries.push({ full, rel, relBytes: Buffer.from(rel, 'utf8') });
      }
    }
  }

  await collect(dir);
  if (entries.length === 0) return null;
  entries.sort((a, b) => Buffer.compare(a.relBytes, b.relBytes));

  const h = crypto.createHash('sha256');
  for (const item of entries) {
    let buf = await fs.readFile(item.full);
    if (normalizeEol && !buf.includes(0)) {
      buf = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
    }
    h.update(item.relBytes);
    h.update('\0');
    h.update(String(buf.length));
    h.update('\0');
    h.update(buf);
  }
  return h.digest('hex');
}

async function auditSkillsLock(
  root: string,
  content: string,
  relFile: string,
  findings: AuditFinding[]
): Promise<void> {
  let parsed: unknown;
  try {
    parsed = parseJsonc(content);
  } catch {
    findings.push({
      ruleId: 'LOCKFILE_INVALID',
      severity: 'warn',
      file: relFile,
      message: `${relFile} is not valid JSON/JSONC.`,
      remediation: 'Fix syntax errors or regenerate the lockfile.',
    });
    return;
  }

  if (!parsed || typeof parsed !== 'object') return;
  const obj = parsed as Record<string, unknown>;
  const version = typeof obj.version === 'number' ? obj.version : 0;
  const skills = obj.skills;
  if (!skills || typeof skills !== 'object') return;

  for (const [name, entry] of Object.entries(skills as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawHash = typeof rec.computedHash === 'string' ? rec.computedHash.replace(/^sha256:/i, '') : '';
    const commitSha = typeof rec.commit === 'string' ? rec.commit : typeof rec.sha === 'string' ? rec.sha : '';

    if (version >= 2 && !rawHash) {
      findings.push({
        ruleId: 'LOCKFILE_INVALID',
        severity: 'warn',
        file: relFile,
        message: `Skill "${name}" in ${relFile} has an empty or missing computedHash.`,
        remediation: 'Refresh the lockfile entry so integrity drift can be verified.',
      });
    }

    if (version >= 2 && !commitSha) {
      findings.push({
        ruleId: 'LOCK_UNPINNED_COMMIT',
        severity: 'warn',
        file: relFile,
        message: `Skill "${name}" in ${relFile} has no pinned commit SHA.`,
        remediation: 'Pin installs to an exact commit SHA to avoid floating branch drift.',
      });
    }

    if (version >= 2 && rawHash) {
      const candidates = [
        path.join(root, '.agents/skills', name),
        path.join(root, '.claude/skills', name),
      ];
      for (const skillDir of candidates) {
        if (!(await exists(skillDir))) continue;
        // skills-lock.json v2 normalizes CRLF -> LF inside the digest, so compare LF-normalized first.
        const actualLf = await computeSkillLockV2Hash(skillDir, true);
        if (!actualLf || actualLf === rawHash) break;
        const actualRaw = await computeSkillLockV2Hash(skillDir, false);
        if (actualRaw === rawHash) {
          findings.push({
            ruleId: 'HASH_EOL_MISMATCH',
            severity: 'warn',
            file: toPosixRel(root, skillDir),
            message: `Skill "${name}" hash matches raw CRLF bytes only (expected LF-normalized v2 digest).`,
            remediation: 'Check Git core.autocrlf settings or add a .gitattributes rule enforcing LF.',
          });
        } else {
          findings.push({
            ruleId: 'HASH_CONTENT_MISMATCH',
            severity: 'high',
            file: toPosixRel(root, skillDir),
            message: `Skill "${name}" content hash does not match ${relFile} (even after LF normalization).`,
            remediation: 'Inspect local changes for tampering or reinstall from a verified source.',
          });
        }
        break;
      }
    }
  }
}

/**
 * Zero-init, read-only, offline security & drift audit for multi-agent repos.
 * Never mutates files, never creates ~/.aman, never prints secret values.
 */
export async function runAudit(
  targetDir: string = process.cwd(),
  opts: AuditOptionsInternal = {}
): Promise<AuditReport> {
  const started = Date.now();
  const root = path.resolve(targetDir);

  // Throw cleanly for unreadable/missing directories so CLI can return exit code 2
  const rootStat = await fs.stat(root);
  if (!rootStat.isDirectory()) {
    throw new Error(`Audit target is not a directory: ${root}`);
  }

  const allowSet = new Set((opts.allowRules || []).map((r) => r.trim().toUpperCase()).filter(Boolean));
  const rawFindings: AuditFinding[] = [];
  const skipped: AuditSkippedEntry[] = [];
  const discovered = {
    agentDirs: [] as string[],
    instructionFiles: [] as string[],
    skillFiles: 0,
    mcpConfigs: [] as string[],
    lockfiles: [] as string[],
  };
  let filesScanned = 0;

  // Read .gitignore fallback patterns for non-git folders
  let gitignoreText = '';
  const gitignorePath = path.join(root, '.gitignore');
  if (await exists(gitignorePath)) {
    try {
      gitignoreText = await fs.readFile(gitignorePath, 'utf8');
    } catch {}
  }
  const hasIgnorePattern = (token: string) =>
    gitignoreText.split(/\r?\n/).some((l) => {
      const t = l.trim();
      return t && !t.startsWith('#') && t.includes(token);
    });

  const localSecretCandidates: string[] = [];
  const seenFiles = new Set<string>();

  // 1. Instruction files
  for (const name of INSTRUCTION_FILES) {
    const full = path.join(root, name);
    if (!(await exists(full))) continue;
    discovered.instructionFiles.push(name);
    seenFiles.add(name);
    try {
      const stat = await fs.stat(full);
      if (stat.size > MAX_FILE_BYTES) {
        skipped.push({ file: name, reason: 'size_limit' });
        continue;
      }
      const content = await fs.readFile(full, 'utf8');
      filesScanned++;
      scanSecretsInText(content, name, rawFindings);
      scanInstructionAndSkillProse(content, name, false, rawFindings);
    } catch {
      skipped.push({ file: name, reason: 'unreadable' });
    }
  }

  // 2. Lockfiles
  for (const name of LOCKFILE_CANDIDATES) {
    const full = path.join(root, name);
    if (!(await exists(full))) continue;
    discovered.lockfiles.push(name);
    seenFiles.add(name);
    try {
      const content = await fs.readFile(full, 'utf8');
      filesScanned++;
      if (name === 'skills-lock.json') {
        await auditSkillsLock(root, content, name, rawFindings);
      }
      scanSecretsInText(content, name, rawFindings);
    } catch {
      skipped.push({ file: name, reason: 'unreadable' });
    }
  }

  // 3. MCP & agent settings config candidates (JSONC + TOML)
  for (const rel of MCP_CONFIG_CANDIDATES) {
    const full = path.join(root, rel);
    if (!(await exists(full))) continue;
    discovered.mcpConfigs.push(rel);
    seenFiles.add(rel);
    if (rel.endsWith('settings.local.json')) localSecretCandidates.push(rel);

    try {
      const stat = await fs.stat(full);
      if (stat.size > MAX_FILE_BYTES) {
        skipped.push({ file: rel, reason: 'size_limit' });
        continue;
      }
      const rawBuf = await fs.readFile(full);
      const content = decodeTextBuffer(rawBuf);
      if (content === null) {
        skipped.push({ file: rel, reason: 'binary' });
        continue;
      }
      filesScanned++;
      scanSecretsInText(content, rel, rawFindings);
      if (rel.endsWith('.toml')) {
        auditTomlConfig(content, rel, rawFindings);
      } else {
        try {
          const parsed = parseJsonc(content);
          auditMcpAndSettingsObject(parsed, rel, rawFindings);
        } catch {
          // Malformed JSONC left non-fatal to avoid false crashes
        }
      }
    } catch {
      skipped.push({ file: rel, reason: 'unreadable' });
    }
  }

  // 4. Root local secret candidates
  for (const rel of ['.env', 'mcp.local.json']) {
    if (await exists(path.join(root, rel))) localSecretCandidates.push(rel);
  }

  // 5. Recursively scan agent directories
  async function walkAgentDir(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = toPosixRel(root, full);

      if (entry.isSymbolicLink()) {
        skipped.push({ file: rel, reason: 'symlink' });
        continue;
      }

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        await walkAgentDir(full);
        continue;
      }

      if (!entry.isFile()) continue;

      if (entry.name === 'mcp.local.json' || entry.name === 'settings.local.json') {
        if (!discovered.mcpConfigs.includes(rel)) discovered.mcpConfigs.push(rel);
        if (!localSecretCandidates.includes(rel)) localSecretCandidates.push(rel);
        if (entry.name === 'mcp.local.json') continue; // intentional secrets allowed when ignored
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_EXTS.has(ext)) {
        rawFindings.push({
          ruleId: 'SKILL_BINARY',
          severity: 'high',
          file: rel,
          message: `Unexpected binary/executable (${ext}) inside agent directory.`,
          remediation: 'Remove untrusted binaries unless explicitly audited and required.',
        });
        continue;
      }

      if (SCRIPT_EXTS.has(ext)) {
        rawFindings.push({
          ruleId: 'SKILL_SCRIPT',
          severity: 'warn',
          file: rel,
          message: `Shell/script file (${ext}) inside agent directory.`,
          remediation: 'Review the script contents before invoking this skill.',
        });
      }

      if (entry.name === 'hooks.json' && !seenFiles.has(rel)) {
        rawFindings.push({
          ruleId: 'AGENT_HOOK_CONFIG',
          severity: 'warn',
          file: rel,
          message: `Hook config found at ${rel}.`,
          remediation: 'Audit every command triggered by this hook file.',
        });
      }

      if (seenFiles.has(rel)) continue;
      seenFiles.add(rel);

      let stat;
      try {
        stat = await fs.stat(full);
      } catch {
        skipped.push({ file: rel, reason: 'unreadable' });
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) {
        skipped.push({ file: rel, reason: 'size_limit' });
        continue;
      }

      let buf: Buffer;
      try {
        buf = await fs.readFile(full);
      } catch {
        skipped.push({ file: rel, reason: 'unreadable' });
        continue;
      }

      // Check extension-less ELF / PE magic bytes before skipping as binary
      if (isExecutableMagic(buf)) {
        rawFindings.push({
          ruleId: 'SKILL_BINARY',
          severity: 'high',
          file: rel,
          message: 'Extension-less executable binary (ELF/PE magic bytes) inside agent directory.',
          remediation: 'Remove untrusted binaries unless explicitly audited and required.',
        });
        continue;
      }

      const content = decodeTextBuffer(buf);
      if (content === null) {
        skipped.push({ file: rel, reason: 'binary' });
        continue;
      }
      filesScanned++;

      const lower = entry.name.toLowerCase();
      const isSkillMd = lower === 'skill.md';
      const isProse = isSkillMd || lower.endsWith('.md') || lower.endsWith('.mdc');
      if (isSkillMd) discovered.skillFiles++;

      scanSecretsInText(content, rel, rawFindings);
      if (isProse || SCRIPT_EXTS.has(ext) || lower === 'hooks.json') {
        scanInstructionAndSkillProse(content, rel, isSkillMd, rawFindings);
      }

      if (entry.name === 'mcp.json' || entry.name === '.mcp.json') {
        if (!discovered.mcpConfigs.includes(rel)) discovered.mcpConfigs.push(rel);
        try {
          auditMcpAndSettingsObject(parseJsonc(content), rel, rawFindings);
        } catch {}
      }
    }
  }

  for (const dirName of AGENT_DIRS) {
    const full = path.join(root, dirName);
    if (await exists(full)) {
      discovered.agentDirs.push(dirName);
      await walkAgentDir(full);
    }
  }

  // 6. Single batched git ignore + tracked check for all local secret candidates
  const uniqueLocals = [...new Set(localSecretCandidates)];
  if (uniqueLocals.length > 0) {
    const gitState = await batchGitCheck(root, uniqueLocals);
    for (const rel of uniqueLocals) {
      const isTracked = gitState.tracked.has(rel);
      const isIgnored = gitState.isRepo
        ? gitState.ignored.has(rel)
        : hasIgnorePattern(path.basename(rel));
      if (isTracked || !isIgnored) {
        rawFindings.push({
          ruleId: 'MCP_LOCAL_TRACKED',
          severity: 'high',
          file: rel,
          message: isTracked
            ? `${rel} is tracked in Git and may expose local secrets.`
            : `${rel} exists without a matching .gitignore rule.`,
          remediation: isTracked
            ? `Run "git rm --cached ${rel}" and add "${path.basename(rel)}" to .gitignore.`
            : `Add "${path.basename(rel)}" (or "**/${path.basename(rel)}") to .gitignore.`,
        });
      }
    }
  }

  // Filter allowlisted rules
  const findings = rawFindings.filter((f) => !allowSet.has(f.ruleId));

  const high = findings.filter((f) => f.severity === 'high').length;
  const warn = findings.filter((f) => f.severity === 'warn').length;
  const info = findings.filter((f) => f.severity === 'info').length;

  const exitCode: 0 | 1 = high > 0 || (opts.strict && warn > 0) ? 1 : 0;

  return {
    schemaVersion: '1',
    scannedAt: new Date().toISOString(),
    root,
    durationMs: Date.now() - started,
    summary: {
      high,
      warn,
      info,
      filesScanned,
      filesSkipped: skipped.length,
    },
    discovered,
    findings,
    skipped,
    exitCode,
  };
}

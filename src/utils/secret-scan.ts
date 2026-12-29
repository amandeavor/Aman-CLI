import fs from 'fs/promises';
import path from 'path';

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
}

const SECRET_RULES: Array<{ rule: string; pattern: RegExp }> = [
  { rule: 'private-key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { rule: 'github-token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { rule: 'github-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { rule: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { rule: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{24,}\b/ },
  { rule: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: 'slack-token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { rule: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
];

const SKIP_DIRS = new Set(['.git', 'node_modules', 'backups', 'dist']);
const MAX_FILE_BYTES = 512 * 1024;

/**
 * Scans text files under `rootDir` for likely leaked credentials.
 * Returns only file path, line number, and rule name — never the matched secret value.
 */
export async function scanForSecrets(rootDir: string): Promise<SecretFinding[]> {
  const findings: SecretFinding[] = [];

  async function walk(currentDir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        await walk(fullPath);
        continue;
      }

      if (!entry.isFile() || entry.name === 'mcp.local.json') continue;

      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch {
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) continue;

      let content: string;
      try {
        content = await fs.readFile(fullPath, 'utf8');
      } catch {
        continue;
      }
      if (content.includes('\0')) continue; // skip binary files

      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        for (const { rule, pattern } of SECRET_RULES) {
          if (pattern.test(lines[i])) {
            findings.push({
              file: path.relative(rootDir, fullPath) || entry.name,
              line: i + 1,
              rule,
            });
          }
        }
      }
    }
  }

  await walk(rootDir);
  return findings;
}

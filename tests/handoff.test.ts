import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  buildHandoff,
  initHandoffFile,
  redactPayload,
} from '../src/services/handoff.service.js';

const tmpDirs: string[] = [];

async function makeTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stowbox-handoff-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('stowbox handoff (deterministic cross-agent protocol)', () => {
  it('scaffolds fixed 6-section HANDOFF.md without overwriting existing file', async () => {
    const dir = await makeTempRepo();
    const first = await initHandoffFile(dir);
    expect(first.created).toBe(true);
    const content = await fs.readFile(first.path, 'utf8');
    expect(content).toContain('## Goal');
    expect(content).toContain('## Current State');
    expect(content).toContain('## Decisions Made');
    expect(content).toContain('## Rejected Approaches (Do Not Retry)');
    expect(content).toContain('## Open Blockers / Last Error');
    expect(content).toContain('## Next Check');

    const second = await initHandoffFile(dir);
    expect(second.created).toBe(false);
  });

  it('redacts tokens, env assignments, bearer headers, emails, and local OS user paths', () => {
    const fakeKey = 'ghp_' + 'Z1y2X3w4V5u6T7s8R9q0P1o2N3m4L5k6J7i8';
    const raw = [
      `token: ${fakeKey}`,
      'API_KEY=supersecretvalue123',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'Contact: dev@example.com',
      'Path: C:\\Users\\Alice\\project\\src\\index.ts',
      'Mac: /Users/alice/code/app',
    ].join('\n');

    const { text, redactions } = redactPayload(raw);
    expect(redactions.total).toBeGreaterThanOrEqual(6);
    expect(text).not.toContain(fakeKey);
    expect(text).not.toContain('supersecretvalue123');
    expect(text).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(text).not.toContain('dev@example.com');
    expect(text).not.toContain('C:\\Users\\Alice');
    expect(text).not.toContain('/Users/alice');
    expect(text).toContain('API_KEY=[REDACTED:env-secret-assignment]');
  });

  it('checks cross-config MCP server parity and prints safe interactive launch commands', async () => {
    const dir = await makeTempRepo();
    await fs.writeFile(path.join(dir, 'AGENTS.md'), '# Agents\n');
    await fs.writeFile(
      path.join(dir, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github@1.0.0'] },
          postgres: { command: 'node', args: ['pg.js'] },
        },
      })
    );
    await fs.mkdir(path.join(dir, '.codex'), { recursive: true });
    await fs.writeFile(
      path.join(dir, '.codex/config.toml'),
      '[mcp_servers.github]\ncommand = "npx"\n'
    );

    const res = await buildHandoff({ rootDir: dir, target: 'codex', dryRun: true });
    expect(res.parity.ready).toBe(true);
    expect(res.parity.missingInTarget).toEqual(['postgres']);
    expect(res.launchCommand).toBe('codex "Read HANDOFF.md and continue from Next Check."');
    expect(res.launchCommand).not.toContain('codex exec');
    expect(res.stats.bytes).toBeGreaterThan(0);
    expect(res.stats.estimatedTokens).toBeGreaterThan(0);

    const oc = await buildHandoff({ rootDir: dir, target: 'opencode', dryRun: true });
    expect(oc.launchCommand).toBe('opencode');
    expect(oc.clipboardPrompt).toContain('HANDOFF.md');

    const cl = await buildHandoff({ rootDir: dir, target: 'claude', dryRun: true });
    expect(cl.launchCommand).toBe('claude "Read HANDOFF.md and continue from Next Check."');
    expect(cl.launchCommand).not.toContain(' -p');
  });

  it('detects MCP parity against OpenCode V2 mcp.servers.<name> without bogus "servers" name and scrubs /home/ paths', async () => {
    const dir = await makeTempRepo();
    const fakeKey = 'sk-' + 'HandoffFakeKey1234567890AbCdEfGhIjK';
    await fs.writeFile(
      path.join(dir, 'HANDOFF.md'),
      [
        '# Handoff',
        '## Goal',
        'Ship fix for /home/bob/work/app and C:\\Users\\Bob\\dev\\app',
        `Email: bob@example.org Key: ${fakeKey}`,
        '## Next Check',
        'Run npm test',
      ].join('\n'),
      'utf8'
    );
    await fs.writeFile(
      path.join(dir, '.mcp.json'),
      JSON.stringify({ mcpServers: { github: { command: 'npx', args: ['-y', '@scope/gh@1.0.0'] }, slack: { command: 'node', args: ['s.js'] } } })
    );
    await fs.writeFile(
      path.join(dir, 'opencode.jsonc'),
      `{ "mcp": { "servers": { "github": { "url": "https://gh.example/mcp" }, "disabledOne": { "url": "https://off.example/mcp", "disabled": true }, "offV1": { "url": "https://off1.example/mcp", "enabled": false }, }, }, }`
    );

    const res = await buildHandoff({ rootDir: dir, target: 'opencode', dryRun: true });
    expect(res.parity.configuredMcpServers['opencode.jsonc']).toEqual(['github']);
    expect(res.parity.missingInTarget).toEqual(['slack']);
    expect(res.payload).not.toContain(fakeKey);
    expect(res.payload).not.toContain('bob@example.org');
    expect(res.payload).not.toContain('/home/bob');
    expect(res.payload).not.toContain('C:\\Users\\Bob');
    expect(res.redactions.total).toBeGreaterThanOrEqual(4);
  });

  it('keeps a literal server named "servers" with type field in OpenCode V1', async () => {
    const dir = await makeTempRepo();
    await fs.writeFile(
      path.join(dir, 'opencode.jsonc'),
      `{ "mcp": { "servers": { "type": "remote", "url": "https://example.com/mcp" } } }`
    );
    const res = await buildHandoff({ rootDir: dir, target: 'opencode', dryRun: true });
    expect(res.parity.configuredMcpServers['opencode.jsonc']).toEqual(['servers']);
  });

  it('redacts full PEM blocks, DB connection strings, JSON secret fields, URL-encoded/base64 tokens, lowercase Windows and UNC paths', () => {
    const pemBody = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw';
    const b64Env = Buffer.from('SECRET_TOKEN=rt_b64_secret_val_99999').toString('base64');
    const urlEnc = 'sk%2Dproj%2DRtUrlEncFake1234567890abcd';
    const raw = [
      `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----`,
      'DATABASE_URL=postgres://admin:DbPass999!@db.local:5432/prod',
      '{"token":"json_secret_value_12345"}',
      `enc=${urlEnc}`,
      `b64=${b64Env}`,
      'win=c:/users/alice/dev/app.ts',
      'unc=\\\\fileserver\\share\\keys.txt',
    ].join('\n');

    const { text } = redactPayload(raw);
    expect(text).not.toContain(pemBody);
    expect(text).not.toContain('DbPass999!');
    expect(text).not.toContain('json_secret_value_12345');
    expect(text).not.toContain(urlEnc);
    expect(text).not.toContain(b64Env);
    expect(text).not.toContain('c:/users/alice');
    expect(text).not.toContain('\\\\fileserver\\share');

    // Also handle truncated/unclosed PEM blocks & double-escaped JSON tokens
    const trunc = redactPayload(
      `-----BEGIN PRIVATE KEY-----\n${pemBody}\nNext: src/app.ts\n\\"token\\":\\"escaped_secret_12345\\"`
    );
    expect(trunc.text).not.toContain(pemBody);
    expect(trunc.text).not.toContain('escaped_secret_12345');
    expect(trunc.text).toContain('src/app.ts');
  });

  it('warns when HANDOFF.md exceeds 32 KB', async () => {
    const dir = await makeTempRepo();
    await fs.writeFile(path.join(dir, 'HANDOFF.md'), '# Handoff\n' + 'x'.repeat(40 * 1024), 'utf8');
    const res = await buildHandoff({ rootDir: dir, target: 'codex', dryRun: true });
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings[0]).toContain('32 KB');
  });
});

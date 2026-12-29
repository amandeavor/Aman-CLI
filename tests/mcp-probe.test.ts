import { afterEach, describe, expect, it } from 'vitest';
import React from 'react';
import { render } from 'ink';
import { PassThrough } from 'node:stream';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  defaultHttpProbe,
  extractLocalPort,
  extractMcpHttpTargets,
  probeMcpTargets,
  sanitizeEndpointTarget,
} from '../src/utils/mcp-probe.js';
import { DoctorService } from '../src/services/doctor.service.js';
import { HealthReport } from '../src/ui/components/HealthReport.js';
import { HealthCheck } from '../src/types/index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\u001B\[[0-9;]*[a-zA-Z]/g, '');
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('MCP endpoint discovery and connectivity probes', () => {
  it('extracts HTTP and SSE targets across MCP schemas while ignoring stdio servers', () => {
    const targets = extractMcpHttpTargets(
      'workspace-mcps',
      {
        mcpServers: {
          stdioTool: {
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-filesystem'],
          },
          explicitStdio: {
            type: 'stdio',
            url: 'http://localhost:9999/ignored',
          },
          sseDocs: {
            type: 'sse',
            url: 'http://localhost:3100/sse',
          },
          streamableApi: {
            transport: 'streamable-http',
            url: 'http://127.0.0.1:${API_PORT}/mcp',
          },
          windsurfSse: {
            serverUrl: 'http://localhost:3200/events',
          },
        },
      },
      {
        _comment: 'local values',
        API_PORT: '8088',
      }
    );

    expect(targets.map((t) => ({
      serverName: t.serverName,
      transport: t.transport,
      target: t.sanitizedTarget,
      localPort: t.localPort,
    }))).toEqual([
      {
        serverName: 'sseDocs',
        transport: 'sse',
        target: 'http://localhost:3100/sse',
        localPort: 3100,
      },
      {
        serverName: 'streamableApi',
        transport: 'http',
        target: 'http://127.0.0.1:8088/mcp',
        localPort: 8088,
      },
      {
        serverName: 'windsurfSse',
        transport: 'sse',
        target: 'http://localhost:3200/events',
        localPort: 3200,
      },
    ]);
  });

  it('supports VS Code servers map, top-level server configs, and unresolved placeholders', () => {
    const vsTargets = extractMcpHttpTargets('vscode-mcp', {
      servers: {
        remote: {
          type: 'http',
          url: 'https://mcp.example.com/v1/mcp',
        },
      },
    });
    expect(vsTargets).toHaveLength(1);
    expect(vsTargets[0].transport).toBe('http');
    expect(vsTargets[0].localPort).toBeUndefined();

    const unresolved = extractMcpHttpTargets('templated-mcp', {
      transport: 'sse',
      url: 'http://127.0.0.1:${MISSING_PORT}/sse?token=${SECRET_TOKEN}',
    });
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0].invalidReason).toContain('MISSING_PORT');
    expect(unresolved[0].sanitizedTarget).toBe('http://127.0.0.1:${MISSING_PORT}/sse');
  });

  it('strips credentials, query secrets, fragments, and token path segments from targets', () => {
    const secretToken = 'ghp_' + 'A1b2C3d4E5'.repeat(4);
    const raw = `http://user:top-secret-pass@127.0.0.1:4100/mcp/${secretToken}?api_key=sk-supersecretkey1234567890#fragSecret`;
    const parsed = new URL(raw);
    const clean = sanitizeEndpointTarget(raw, parsed);

    expect(clean).toBe('http://127.0.0.1:4100/mcp/[redacted]');
    expect(clean).not.toContain('top-secret-pass');
    expect(clean).not.toContain('sk-supersecretkey');
    expect(clean).not.toContain('fragSecret');
    expect(clean).not.toContain(secretToken);
    expect(extractLocalPort(parsed)).toBe(4100);
  });

  it('identifies static local port conflicts across loopback aliases and unreachable endpoints', async () => {
    const fixedDate = new Date('2026-12-29T12:00:00.000Z');
    const targets = [
      ...extractMcpHttpTargets('search-mcp', {
        mcpServers: { search: { type: 'sse', url: 'http://localhost:3400/sse' } },
      }),
      ...extractMcpHttpTargets('memory-mcp', {
        mcpServers: { memory: { type: 'http', url: 'http://127.0.0.1:3400/mcp' } },
      }),
      ...extractMcpHttpTargets('offline-mcp', {
        mcpServers: { offline: { type: 'http', url: 'http://127.0.0.1:3500/mcp' } },
      }),
    ];

    const diagnostics = await probeMcpTargets(targets, {
      timeoutMs: 1500,
      now: () => fixedDate,
      probeFn: async (url) => {
        if (url.port === '3400') {
          return {
            statusCode: 200,
            contentType: 'text/event-stream',
            latencyMs: 5,
            probedAt: fixedDate.toISOString(),
          };
        }
        return {
          errorCode: 'ECONNREFUSED',
          errorMessage: 'connect ECONNREFUSED',
          latencyMs: 2,
          probedAt: fixedDate.toISOString(),
        };
      },
    });

    expect(diagnostics).toHaveLength(3);

    expect(diagnostics[0].reachable).toBe(true);
    expect(diagnostics[0].conflict).toBe(true);
    expect(diagnostics[0].detail).toContain('Conflicting local port 3400');

    expect(diagnostics[1].reachable).toBe(true);
    expect(diagnostics[1].conflict).toBe(true);
    expect(diagnostics[1].detail).toContain('Conflicting local port 3400');

    expect(diagnostics[2].reachable).toBe(false);
    expect(diagnostics[2].conflict).toBe(false);
    expect(diagnostics[2].detail).toBe('Connection refused');
  });

  it('flags HTML responses on SSE endpoints as likely port conflicts and treats 401/405 HTTP responses as reachable', async () => {
    const probedAt = '2026-12-29T12:05:00.000Z';
    const targets = extractMcpHttpTargets('mixed', {
      mcpServers: {
        authHttp: { type: 'http', url: 'http://127.0.0.1:4001/mcp' },
        postOnlyHttp: { type: 'streamable-http', url: 'http://127.0.0.1:4002/mcp' },
        hijackedSse: { type: 'sse', url: 'http://127.0.0.1:3000/sse' },
      },
    });

    const results = await probeMcpTargets(targets, {
      probeFn: async (url) => {
        if (url.port === '4001') {
          return { statusCode: 401, contentType: 'application/json', latencyMs: 3, probedAt };
        }
        if (url.port === '4002') {
          return { statusCode: 405, contentType: 'application/json', latencyMs: 4, probedAt };
        }
        return { statusCode: 200, contentType: 'text/html; charset=utf-8', latencyMs: 6, probedAt };
      },
    });

    const byServer = Object.fromEntries(results.map((r) => [r.serverName, r]));
    expect(byServer.authHttp.reachable).toBe(true);
    expect(byServer.authHttp.conflict).toBe(false);
    expect(byServer.postOnlyHttp.reachable).toBe(true);
    expect(byServer.postOnlyHttp.conflict).toBe(false);
    expect(byServer.hijackedSse.reachable).toBe(false);
    expect(byServer.hijackedSse.conflict).toBe(true);
    expect(byServer.hijackedSse.detail).toContain('Unexpected HTML response on SSE endpoint');
  });

  it('integrates with DoctorService.runChecks to emit non-fatal warnings for unreachable MCP endpoints', async () => {
    const projectRoot = await makeTempDir('stowbox-doctor-mcp-');
    const amanDir = path.join(projectRoot, '.aman');
    const mcpDir = path.join(amanDir, 'mcps', 'local-sse');
    await fs.mkdir(mcpDir, { recursive: true });
    await fs.writeFile(path.join(amanDir, '.gitignore'), 'mcps/**/mcp.local.json\n', 'utf8');
    await fs.writeFile(
      path.join(mcpDir, 'metadata.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: '11111111-1111-1111-1111-111111111111',
        slug: '@local/local-sse',
        name: 'local-sse',
        type: 'mcp',
        version: '1.0.0',
      }),
      'utf8'
    );
    await fs.writeFile(
      path.join(mcpDir, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          localSse: {
            type: 'sse',
            url: 'http://127.0.0.1:4567/sse?api_key=do-not-leak',
          },
        },
      }),
      'utf8'
    );

    const prevCwd = process.cwd();
    process.chdir(projectRoot);
    try {
      const service = new DoctorService();

      const failingChecks = await service.runChecks('project', {
        timeoutMs: 500,
        probeFn: async () => ({
          timedOut: true,
          errorCode: 'ETIMEDOUT',
          latencyMs: 500,
          probedAt: '2026-12-29T12:10:00.000Z',
        }),
      });

      const mcpCheck = failingChecks.find((c) => c.name === 'MCP endpoints');
      expect(mcpCheck).toBeDefined();
      expect(mcpCheck?.status).toBe('warn');
      expect(mcpCheck?.fix).toBeTruthy();
      expect(mcpCheck?.endpoints).toHaveLength(1);
      expect(mcpCheck?.endpoints?.[0].target).toBe('http://127.0.0.1:4567/sse');
      expect(mcpCheck?.endpoints?.[0].detail).toBe('Timed out after 500ms');
      expect(JSON.stringify(failingChecks)).not.toContain('do-not-leak');
      expect(failingChecks.filter((c) => c.status === 'fail')).toHaveLength(0);

      const passingChecks = await service.runChecks('project', {
        probeFn: async () => ({
          statusCode: 200,
          contentType: 'text/event-stream',
          latencyMs: 4,
          probedAt: '2026-12-29T12:10:01.000Z',
        }),
      });

      const okCheck = passingChecks.find((c) => c.name === 'MCP endpoints');
      expect(okCheck?.status).toBe('pass');
      expect(okCheck?.fix).toBeUndefined();
    } finally {
      process.chdir(prevCwd);
    }
  });

  it('renders MCP endpoint diagnostics in HealthReport using Ink layout', () => {
    const stdout = new PassThrough();
    Object.assign(stdout, { columns: 120, rows: 40 });
    let captured = '';
    stdout.on('data', (chunk) => {
      captured += String(chunk);
    });

    const checks: HealthCheck[] = [
      {
        name: 'Node.js version',
        status: 'pass',
        message: 'Running v22.0.0',
      },
      {
        name: 'MCP endpoints',
        status: 'warn',
        message: '1 of 2 HTTP/SSE MCP endpoint(s) unreachable',
        fix: 'Start the local MCP server(s) or verify endpoint URLs in mcps/<name>/mcp.json.',
        endpoints: [
          {
            assetName: 'docs-mcp',
            serverName: 'docs-mcp',
            target: 'http://127.0.0.1:3100/sse',
            transport: 'sse',
            reachable: true,
            conflict: false,
            statusCode: 200,
            latencyMs: 4,
            probedAt: '2026-12-29T12:00:00.000Z',
            detail: 'HTTP 200',
          },
          {
            assetName: 'agent-mcp',
            serverName: 'api',
            target: 'http://localhost:3200/mcp',
            transport: 'http',
            reachable: false,
            conflict: false,
            latencyMs: 3,
            probedAt: '2026-12-29T12:00:00.000Z',
            detail: 'Connection refused',
          },
        ],
      },
    ];

    const instance = render(React.createElement(HealthReport, { checks }), {
      stdout: stdout as unknown as NodeJS.WriteStream,
      debug: true,
    });
    instance.unmount();

    const text = stripAnsi(captured);
    expect(text).toContain('MCP endpoints');
    expect(text).toContain('docs-mcp');
    expect(text).toContain('[SSE] http://127.0.0.1:3100/sse');
    expect(text).toContain('agent-mcp/api');
    expect(text).toContain('[HTTP] http://localhost:3200/mcp');
    expect(text).toContain('Connection refused');
    expect(text).toContain('1 passed, 1 warnings');
  });

  it('probes live local HTTP and streaming SSE servers without blocking on open streams', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/sse') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write(': connected\n\n');
        // Deliberately leave SSE response stream open; defaultHttpProbe must resolve on headers.
        return;
      }
      if (req.url === '/hang') {
        // Deliberately never write headers to test hard timeout.
        return;
      }
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    });

    let port = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
      });
      const address = server.address();
      port = typeof address === 'object' && address ? address.port : 0;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EPERM' || code === 'EACCES') {
        return;
      }
      throw err;
    }

    try {
      const sseRes = await defaultHttpProbe(new URL(`http://127.0.0.1:${port}/sse`), 'sse', 1000);
      if (sseRes.errorCode === 'EPERM' || sseRes.errorCode === 'EACCES') {
        return;
      }
      expect(sseRes.statusCode).toBe(200);
      expect(sseRes.contentType).toContain('text/event-stream');
      expect(sseRes.latencyMs).toBeLessThan(1000);

      const httpRes = await defaultHttpProbe(new URL(`http://127.0.0.1:${port}/mcp`), 'http', 1000);
      expect(httpRes.statusCode).toBe(405);

      const timeoutRes = await defaultHttpProbe(new URL(`http://127.0.0.1:${port}/hang`), 'http', 120);
      expect(timeoutRes.timedOut).toBe(true);
      expect(timeoutRes.errorCode).toBe('ETIMEDOUT');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const closedRes = await defaultHttpProbe(new URL(`http://127.0.0.1:${port}/mcp`), 'http', 500);
    expect(closedRes.statusCode).toBeUndefined();
    expect(closedRes.errorCode).toBe('ECONNREFUSED');
  });
});

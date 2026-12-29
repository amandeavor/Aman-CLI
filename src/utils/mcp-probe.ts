import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { McpEndpointDiagnostic } from '../types/index.js';

export const DEFAULT_MCP_PROBE_TIMEOUT_MS = 1500;

export interface ConfiguredMcpTarget {
  assetName: string;
  serverName: string;
  transport: 'http' | 'sse';
  rawUrl?: string;
  parsedUrl?: URL;
  sanitizedTarget: string;
  localPort?: number;
  unresolvedVars: string[];
  invalidReason?: string;
}

export interface RawProbeResponse {
  statusCode?: number;
  contentType?: string;
  latencyMs: number;
  probedAt: string;
  timedOut?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export type ProbeTransportFn = (
  url: URL,
  transport: 'http' | 'sse',
  timeoutMs: number
) => Promise<RawProbeResponse>;

export interface ProbeMcpOptions {
  timeoutMs?: number;
  probeFn?: ProbeTransportFn;
  now?: () => Date;
}

const ENV_PLACEHOLDER_TOKEN_RE = /\$\{([A-Za-z0-9_]+)\}|\{\{([A-Za-z0-9_]+)\}\}|\$([A-Za-z][A-Za-z0-9_]*)/g;
const FULL_PLACEHOLDER_RE = /^\$\{[A-Za-z0-9_]+\}$|^\{\{[A-Za-z0-9_]+\}\}$|^\$[A-Za-z][A-Za-z0-9_]*$/;
const SECRET_SEGMENT_RE = /^(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|[A-Za-z0-9_-]{32,})$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function collectEnvValues(
  baseEnv?: unknown,
  serverEnv?: unknown,
  localEnv?: Record<string, unknown> | null
): Record<string, string> {
  const merged: Record<string, string> = {};

  for (const source of [baseEnv, serverEnv, localEnv]) {
    if (!isPlainObject(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (key === '_comment') continue;
      if (typeof value === 'number' || typeof value === 'boolean') {
        merged[key] = String(value);
      } else if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length > 0 && !FULL_PLACEHOLDER_RE.test(trimmed)) {
          merged[key] = trimmed;
        }
      }
    }
  }

  return merged;
}

function interpolatePlaceholders(
  input: string,
  envMap: Record<string, string>
): { resolved: string; unresolvedVars: string[] } {
  const unresolved = new Set<string>();
  const resolved = input.replace(ENV_PLACEHOLDER_TOKEN_RE, (match, braced, mustache, dollar) => {
    const key = (braced || mustache || dollar) as string;
    const replacement = envMap[key];
    if (replacement !== undefined && replacement.length > 0) {
      return replacement;
    }
    unresolved.add(key);
    return match;
  });
  return { resolved, unresolvedVars: Array.from(unresolved).sort() };
}

function sanitizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return pathname || '';
  return pathname
    .split('/')
    .map((segment) => (SECRET_SEGMENT_RE.test(segment) ? '[redacted]' : segment))
    .join('/');
}

/**
 * Format an endpoint URL safely for terminal and JSON diagnostics.
 * Strips credentials, query strings, fragments, and token-like path segments.
 */
export function sanitizeEndpointTarget(rawInput: string, parsed?: URL): string {
  if (parsed) {
    const cleanPath = sanitizePathname(parsed.pathname);
    return `${parsed.protocol}//${parsed.host}${cleanPath}`;
  }

  const withoutQueryOrHash = rawInput.trim().split(/[?#]/)[0] ?? '';
  return withoutQueryOrHash.replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@]+@/, '$1');
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower === '::'
  ) {
    return true;
  }
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower);
}

export function extractLocalPort(url: URL): number | undefined {
  if (!isLocalHostname(url.hostname)) return undefined;
  if (url.port) {
    const parsed = Number.parseInt(url.port, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  if (url.protocol === 'https:') return 443;
  if (url.protocol === 'http:') return 80;
  return undefined;
}

function inferTransport(
  transportHint: string | undefined,
  urlFieldKey: string | undefined,
  parsedUrl?: URL
): 'http' | 'sse' {
  if (transportHint && transportHint.includes('sse')) {
    return 'sse';
  }
  if (transportHint && transportHint.includes('http')) {
    return 'http';
  }
  if (urlFieldKey === 'serverUrl') {
    return 'sse';
  }
  const lowerPath = parsedUrl?.pathname.toLowerCase() ?? '';
  if (lowerPath === '/sse' || lowerPath.endsWith('/sse') || lowerPath.endsWith('/events')) {
    return 'sse';
  }
  return 'http';
}

function isExplicitHttpOrSseHint(hint: string | undefined): boolean {
  if (!hint) return false;
  return (
    hint === 'http' ||
    hint === 'sse' ||
    hint === 'streamable-http' ||
    hint === 'streamable_http' ||
    hint === 'streamablehttp'
  );
}

function inspectServerEntry(
  assetName: string,
  serverName: string,
  serverCfg: Record<string, unknown>,
  baseEnv: unknown,
  localEnv?: Record<string, unknown> | null
): ConfiguredMcpTarget | null {
  const transportObj = isPlainObject(serverCfg.transport) ? serverCfg.transport : undefined;
  const rawHint =
    typeof serverCfg.transport === 'string'
      ? serverCfg.transport
      : typeof transportObj?.type === 'string'
        ? transportObj.type
        : typeof serverCfg.type === 'string'
          ? serverCfg.type
          : undefined;

  const transportHint = rawHint?.trim().toLowerCase();
  if (transportHint === 'stdio') {
    return null;
  }

  const candidateFields: Array<[string, unknown]> = [
    ['url', serverCfg.url],
    ['serverUrl', serverCfg.serverUrl],
    ['httpUrl', serverCfg.httpUrl],
    ['endpoint', serverCfg.endpoint],
    ['url', transportObj?.url],
    ['endpoint', transportObj?.endpoint],
  ];

  const matched = candidateFields.find(([, val]) => typeof val === 'string' && val.trim().length > 0);

  if (!matched) {
    if (isExplicitHttpOrSseHint(transportHint)) {
      const transport = inferTransport(transportHint, undefined, undefined);
      return {
        assetName,
        serverName,
        transport,
        sanitizedTarget: '(missing url)',
        unresolvedVars: [],
        invalidReason: `Missing endpoint URL for ${transport.toUpperCase()} MCP server`,
      };
    }
    return null;
  }

  const [fieldKey, rawVal] = matched;
  const rawUrl = (rawVal as string).trim();
  const envMap = collectEnvValues(baseEnv, serverCfg.env, localEnv);
  const { resolved, unresolvedVars } = interpolatePlaceholders(rawUrl, envMap);

  if (unresolvedVars.length > 0) {
    const transport = inferTransport(transportHint, fieldKey, undefined);
    return {
      assetName,
      serverName,
      transport,
      rawUrl,
      sanitizedTarget: sanitizeEndpointTarget(rawUrl),
      unresolvedVars,
      invalidReason: `Unresolved placeholder(s): ${unresolvedVars.join(', ')}`,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(resolved);
  } catch {
    const transport = inferTransport(transportHint, fieldKey, undefined);
    return {
      assetName,
      serverName,
      transport,
      rawUrl,
      sanitizedTarget: sanitizeEndpointTarget(resolved),
      unresolvedVars: [],
      invalidReason: 'Invalid endpoint URL syntax',
    };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    if (!isExplicitHttpOrSseHint(transportHint)) {
      return null;
    }
    const transport = inferTransport(transportHint, fieldKey, parsedUrl);
    return {
      assetName,
      serverName,
      transport,
      rawUrl,
      sanitizedTarget: sanitizeEndpointTarget(resolved, parsedUrl),
      unresolvedVars: [],
      invalidReason: `Unsupported protocol "${parsedUrl.protocol.replace(/:$/, '')}" for HTTP/SSE MCP server`,
    };
  }

  const transport = inferTransport(transportHint, fieldKey, parsedUrl);
  return {
    assetName,
    serverName,
    transport,
    rawUrl,
    parsedUrl,
    sanitizedTarget: sanitizeEndpointTarget(resolved, parsedUrl),
    localPort: extractLocalPort(parsedUrl),
    unresolvedVars: [],
  };
}

/**
 * Extract HTTP/SSE MCP server targets from a canonical mcp.json payload.
 */
export function extractMcpHttpTargets(
  assetName: string,
  mcpData: Record<string, unknown>,
  localEnv?: Record<string, unknown> | null
): ConfiguredMcpTarget[] {
  const targets: ConfiguredMcpTarget[] = [];

  const serverMap = isPlainObject(mcpData.mcpServers)
    ? mcpData.mcpServers
    : isPlainObject(mcpData.servers)
      ? mcpData.servers
      : null;

  if (serverMap) {
    for (const serverName of Object.keys(serverMap).sort()) {
      const entry = serverMap[serverName];
      if (!isPlainObject(entry)) continue;
      const target = inspectServerEntry(assetName, serverName, entry, mcpData.env, localEnv);
      if (target) targets.push(target);
    }
    return targets;
  }

  const topLevelName =
    typeof mcpData.name === 'string' && mcpData.name.trim().length > 0
      ? mcpData.name.trim()
      : assetName;
  const direct = inspectServerEntry(assetName, topLevelName, mcpData, mcpData.env, localEnv);
  if (direct) targets.push(direct);

  return targets;
}

/**
 * Non-blocking HTTP/SSE pre-flight probe.
 * Resolves immediately upon receiving response headers and destroys the stream
 * so long-lived SSE endpoints never block until timeout.
 */
export function defaultHttpProbe(
  url: URL,
  transport: 'http' | 'sse',
  timeoutMs: number = DEFAULT_MCP_PROBE_TIMEOUT_MS
): Promise<RawProbeResponse> {
  return new Promise((resolve) => {
    const startedAt = performance.now();
    const probedAt = new Date().toISOString();
    const client = url.protocol === 'https:' ? https : http;
    let settled = false;

    const finish = (result: Omit<RawProbeResponse, 'latencyMs' | 'probedAt'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      resolve({
        ...result,
        latencyMs,
        probedAt,
      });
    };

    const headers: Record<string, string> = {
      Accept:
        transport === 'sse'
          ? 'text/event-stream'
          : 'application/json, text/event-stream;q=0.9, */*;q=0.1',
      Connection: 'close',
      'User-Agent': 'stowbox-doctor',
    };

    let req: http.ClientRequest;
    try {
      req = client.request(
        url,
        {
          method: 'GET',
          headers,
          timeout: timeoutMs,
        },
        (res) => {
          const statusCode = res.statusCode;
          const rawContentType = res.headers['content-type'];
          const contentType = Array.isArray(rawContentType)
            ? rawContentType.join('; ')
            : rawContentType;
          res.destroy();
          finish({ statusCode, contentType });
        }
      );
    } catch (err) {
      const errno = err as NodeJS.ErrnoException;
      finish({
        errorCode: errno?.code,
        errorMessage: errno instanceof Error ? errno.message : 'Request failed',
      });
      return;
    }

    const hardTimer = setTimeout(() => {
      req.destroy();
      finish({ timedOut: true, errorCode: 'ETIMEDOUT' });
    }, timeoutMs);

    req.on('timeout', () => {
      req.destroy();
      finish({ timedOut: true, errorCode: 'ETIMEDOUT' });
    });

    req.on('error', (err: NodeJS.ErrnoException) => {
      finish({
        errorCode: err.code,
        errorMessage: err.message,
      });
    });

    req.end();
  });
}

function formatNetworkFailureDetail(res: RawProbeResponse, timeoutMs: number): string {
  if (res.timedOut || res.errorCode === 'ETIMEDOUT') {
    return `Timed out after ${timeoutMs}ms`;
  }
  switch (res.errorCode) {
    case 'ECONNREFUSED':
      return 'Connection refused';
    case 'ECONNRESET':
      return 'Connection reset by peer';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Host not found';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Network unreachable';
    case 'EPERM':
    case 'EACCES':
      return 'Probe blocked by local network permissions';
    default:
      return res.errorCode ? `Connection failed (${res.errorCode})` : 'Endpoint unreachable';
  }
}

function formatPeerLabel(target: ConfiguredMcpTarget): string {
  return target.serverName && target.serverName !== target.assetName
    ? `${target.assetName}/${target.serverName}`
    : target.assetName;
}

/**
 * Probe all configured HTTP/SSE MCP targets concurrently and detect local port conflicts.
 */
export async function probeMcpTargets(
  targets: ConfiguredMcpTarget[],
  options: ProbeMcpOptions = {}
): Promise<McpEndpointDiagnostic[]> {
  if (targets.length === 0) return [];

  const timeoutMs = options.timeoutMs ?? DEFAULT_MCP_PROBE_TIMEOUT_MS;
  const probeFn = options.probeFn ?? defaultHttpProbe;
  const nowFn = options.now ?? (() => new Date());

  const portGroups = new Map<number, ConfiguredMcpTarget[]>();
  for (const target of targets) {
    if (target.localPort === undefined) continue;
    const list = portGroups.get(target.localPort) ?? [];
    list.push(target);
    portGroups.set(target.localPort, list);
  }

  return Promise.all(
    targets.map(async (target): Promise<McpEndpointDiagnostic> => {
      const peersOnSamePort =
        target.localPort !== undefined
          ? (portGroups.get(target.localPort) ?? []).filter((t) => t !== target)
          : [];
      const hasStaticPortConflict = peersOnSamePort.length > 0;
      const conflictNote = hasStaticPortConflict
        ? `Conflicting local port ${target.localPort} shared with ${peersOnSamePort.map(formatPeerLabel).join(', ')}`
        : undefined;

      if (target.invalidReason || !target.parsedUrl) {
        return {
          assetName: target.assetName,
          serverName: target.serverName,
          target: target.sanitizedTarget,
          transport: target.transport,
          reachable: false,
          conflict: hasStaticPortConflict,
          latencyMs: 0,
          probedAt: nowFn().toISOString(),
          detail: conflictNote
            ? `${target.invalidReason ?? 'Invalid endpoint'}; ${conflictNote}`
            : target.invalidReason ?? 'Invalid endpoint',
        };
      }

      const probeResult = await probeFn(target.parsedUrl, target.transport, timeoutMs);

      if (probeResult.statusCode === undefined) {
        const failureDetail = formatNetworkFailureDetail(probeResult, timeoutMs);
        return {
          assetName: target.assetName,
          serverName: target.serverName,
          target: target.sanitizedTarget,
          transport: target.transport,
          reachable: false,
          conflict: hasStaticPortConflict,
          latencyMs: probeResult.latencyMs,
          probedAt: probeResult.probedAt,
          detail: conflictNote ? `${failureDetail}; ${conflictNote}` : failureDetail,
        };
      }

      const status = probeResult.statusCode;
      const contentType = (probeResult.contentType ?? '').toLowerCase();

      if (target.transport === 'sse' && status >= 200 && status < 300 && contentType.includes('text/html')) {
        return {
          assetName: target.assetName,
          serverName: target.serverName,
          target: target.sanitizedTarget,
          transport: target.transport,
          reachable: false,
          conflict: true,
          statusCode: status,
          latencyMs: probeResult.latencyMs,
          probedAt: probeResult.probedAt,
          detail: conflictNote
            ? `Unexpected HTML response on SSE endpoint (possible port conflict); ${conflictNote}`
            : 'Unexpected HTML response on SSE endpoint (possible port conflict)',
        };
      }

      if (status === 404) {
        const notFoundDetail = 'HTTP 404 (endpoint not found or port occupied by another service)';
        return {
          assetName: target.assetName,
          serverName: target.serverName,
          target: target.sanitizedTarget,
          transport: target.transport,
          reachable: false,
          conflict: hasStaticPortConflict,
          statusCode: status,
          latencyMs: probeResult.latencyMs,
          probedAt: probeResult.probedAt,
          detail: conflictNote ? `${notFoundDetail}; ${conflictNote}` : notFoundDetail,
        };
      }

      if (status >= 500) {
        const serverErrDetail = `HTTP ${status}`;
        return {
          assetName: target.assetName,
          serverName: target.serverName,
          target: target.sanitizedTarget,
          transport: target.transport,
          reachable: false,
          conflict: hasStaticPortConflict,
          statusCode: status,
          latencyMs: probeResult.latencyMs,
          probedAt: probeResult.probedAt,
          detail: conflictNote ? `${serverErrDetail}; ${conflictNote}` : serverErrDetail,
        };
      }

      return {
        assetName: target.assetName,
        serverName: target.serverName,
        target: target.sanitizedTarget,
        transport: target.transport,
        reachable: true,
        conflict: hasStaticPortConflict,
        statusCode: status,
        latencyMs: probeResult.latencyMs,
        probedAt: probeResult.probedAt,
        detail: conflictNote ? `HTTP ${status}; ${conflictNote}` : `HTTP ${status}`,
      };
    })
  );
}

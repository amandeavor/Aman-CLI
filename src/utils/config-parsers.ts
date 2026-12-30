/**
 * State-machine JSONC stripper that safely removes `//` line comments,
 * `/* ... *\/` block comments, and trailing commas outside string literals
 * without corrupting `https://` URLs or escaped quotes.
 */
export function stripJsonc(input: string): string {
  const src = input.startsWith('\uFEFF') ? input.slice(1) : input;
  let out = '';
  let i = 0;
  const len = src.length;
  let inString = false;
  let quoteChar = '"';

  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];

    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quoteChar) inString = false;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      quoteChar = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && src[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n'; // preserve line numbers
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Remove trailing commas before closing } or ] outside strings
  let cleaned = '';
  inString = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (ch === '\\' && j + 1 < out.length) {
        cleaned += out[++j];
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }

  return cleaned;
}

export function parseJsonc<T = unknown>(input: string): T {
  return JSON.parse(stripJsonc(input)) as T;
}

/**
 * Decodes a Buffer into UTF-8 text, supporting UTF-16LE BOM (PowerShell default),
 * UTF-16BE BOM, and UTF-8 BOM. Returns null for true binary files (NUL bytes without UTF-16 BOM).
 */
export function decodeTextBuffer(buf: Buffer): string | null {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // Swap byte pairs to decode UTF-16BE safely in Node
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (buf.includes(0)) return null;
  const text = buf.toString('utf8');
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function getKeyCI(obj: Record<string, unknown>, key: string): unknown {
  if (key in obj) return obj[key];
  const lower = key.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === lower) return obj[k];
  }
  return undefined;
}

/**
 * Resolves the MCP servers map from JSON/JSONC objects across:
 * - Standard: `{ mcpServers: { <name>: {...} } }`
 * - VS Code: `{ servers: { <name>: {...} } }`
 * - OpenCode V1: `{ mcp: { <name>: {...} } }`
 * - OpenCode V2: `{ mcp: { servers: { <name>: {...} } } }`
 * Case-insensitive on top-level keys (CVE-2026-27896).
 */
export function resolveMcpServersMap(obj: unknown): Record<string, Record<string, unknown>> {
  if (!obj || typeof obj !== 'object') return {};
  const record = obj as Record<string, unknown>;
  const mcpVal = getKeyCI(record, 'mcp');
  let raw: unknown = getKeyCI(record, 'mcpServers') ?? getKeyCI(record, 'servers') ?? mcpVal;
  if (!raw || typeof raw !== 'object') return {};

  // Handle OpenCode V2 nested `mcp.servers.<name>` without returning a bogus "servers" entry
  if (mcpVal && typeof mcpVal === 'object') {
    const mcpObj = mcpVal as Record<string, unknown>;
    const nestedServers = getKeyCI(mcpObj, 'servers');
    if (nestedServers && typeof nestedServers === 'object' && !Array.isArray(nestedServers)) {
      const candidate = nestedServers as Record<string, unknown>;
      // Confirm it looks like a nested server map (no direct server fields like type/command/url)
      if (
        typeof getKeyCI(candidate, 'type') !== 'string' &&
        typeof getKeyCI(candidate, 'command') !== 'string' &&
        typeof getKeyCI(candidate, 'url') !== 'string'
      ) {
        raw = candidate;
      }
    }
  }

  const result: Record<string, Record<string, unknown>> = {};
  for (const [name, cfg] of Object.entries(raw as Record<string, unknown>)) {
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
      result[name] = cfg as Record<string, unknown>;
    }
  }
  return result;
}

/**
 * Extracts MCP server names from JSON/JSONC or TOML configs.
 * When `activeOnly` is true, excludes servers marked `disabled: true` (OpenCode V2)
 * or `enabled: false` (OpenCode V1).
 */
export function extractMcpServerNames(
  content: string,
  filePath: string,
  options: { activeOnly?: boolean } = {}
): string[] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.toml')) {
    const names = new Set<string>();
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      const m = line.match(/^\[mcp_servers\.([A-Za-z0-9_."-]+)\]/);
      if (m) names.add(m[1].replace(/^["']|["']$/g, '').split('.')[0]);
    }
    return [...names];
  }

  try {
    const obj = parseJsonc<Record<string, unknown>>(content);
    const map = resolveMcpServersMap(obj);
    return Object.entries(map)
      .filter(([, cfg]) => {
        if (!options.activeOnly) return true;
        if (cfg.disabled === true) return false;
        if (cfg.enabled === false) return false;
        return true;
      })
      .map(([name]) => name);
  } catch {
    return [];
  }
}

/**
 * Returns true when a config value is a compliant env/file placeholder reference
 * rather than a hardcoded literal secret.
 */
export function isSecretPlaceholder(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v)) return true; // ${VAR} (Claude / VS Code)
  if (/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return true; // $VAR
  if (/^\{env:[A-Za-z_][A-Za-z0-9_]*\}$/.test(v)) return true; // {env:VAR} (OpenCode)
  if (/^\{file:[^}]+\}$/.test(v)) return true; // {file:...} (OpenCode)
  if (/^<[^>]+>$/.test(v)) return true; // <placeholder>
  return false;
}

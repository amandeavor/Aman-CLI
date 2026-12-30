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
 * Resolves the MCP servers map from JSON/JSONC objects across:
 * - Standard: `{ mcpServers: { <name>: {...} } }`
 * - VS Code: `{ servers: { <name>: {...} } }`
 * - OpenCode V1: `{ mcp: { <name>: {...} } }`
 * - OpenCode V2: `{ mcp: { servers: { <name>: {...} } } }`
 */
export function resolveMcpServersMap(obj: unknown): Record<string, Record<string, unknown>> {
  if (!obj || typeof obj !== 'object') return {};
  const record = obj as Record<string, unknown>;
  let raw: unknown = record.mcpServers ?? record.servers ?? record.mcp;
  if (!raw || typeof raw !== 'object') return {};

  // Handle OpenCode V2 nested `mcp.servers.<name>` without returning a bogus "servers" entry
  if (record.mcp && typeof record.mcp === 'object') {
    const mcpObj = record.mcp as Record<string, unknown>;
    if (mcpObj.servers && typeof mcpObj.servers === 'object' && !Array.isArray(mcpObj.servers)) {
      const candidate = mcpObj.servers as Record<string, unknown>;
      // Confirm it looks like a nested server map (no direct server fields like type/command/url)
      if (
        typeof candidate.type !== 'string' &&
        typeof candidate.command !== 'string' &&
        typeof candidate.url !== 'string'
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

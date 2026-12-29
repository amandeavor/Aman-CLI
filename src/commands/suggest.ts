import path from 'path';
import { exists, readJson } from '../storage/filesystem.js';
import { registryService } from '../registry/registry.service.js';
import { lockService } from '../services/lock.service.js';
import { Scope } from '../types/index.js';

export interface SuggestedAsset {
  slug: string;
  version: string;
  type: string;
  matchedTerms: string[];
  installCommand: string;
  verified: boolean;
  deprecated: boolean;
}

interface PackageJsonShape {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * Inspects workspace marker files locally (instant, zero-network, zero-token)
 * and returns normalized stack keywords to match against the trusted registry.
 */
export async function detectWorkspaceStack(cwd = process.cwd()): Promise<string[]> {
  const tags = new Set<string>();

  if (exists(path.join(cwd, 'tsconfig.json'))) tags.add('typescript');
  if (exists(path.join(cwd, 'Dockerfile')) || exists(path.join(cwd, 'docker-compose.yml'))) tags.add('docker');
  if (exists(path.join(cwd, 'Cargo.toml'))) tags.add('rust');
  if (exists(path.join(cwd, 'go.mod'))) tags.add('go');
  if (exists(path.join(cwd, 'pyproject.toml')) || exists(path.join(cwd, 'requirements.txt'))) tags.add('python');
  if (exists(path.join(cwd, 'next.config.js')) || exists(path.join(cwd, 'next.config.mjs')) || exists(path.join(cwd, 'next.config.ts'))) {
    tags.add('nextjs');
  }

  const pkgPath = path.join(cwd, 'package.json');
  if (exists(pkgPath)) {
    tags.add('node');
    const pkg = await readJson<PackageJsonShape>(pkgPath);
    const deps = new Set([
      ...Object.keys(pkg?.dependencies ?? {}),
      ...Object.keys(pkg?.devDependencies ?? {}),
    ]);
    if (deps.has('react')) tags.add('react');
    if (deps.has('next')) tags.add('nextjs');
    if (deps.has('typescript')) tags.add('typescript');
    if (deps.has('vite')) tags.add('vite');
    if (deps.has('tailwindcss')) tags.add('tailwind');
    if (deps.has('vue')) tags.add('vue');
    if (deps.has('svelte')) tags.add('svelte');
    if (deps.has('astro')) tags.add('astro');
    if (deps.has('vitest')) tags.add('vitest');
    if (deps.has('jest')) tags.add('jest');
  }

  return Array.from(tags).sort();
}

export async function suggestCommand(
  options: { project?: boolean; global?: boolean; json?: boolean } = {}
): Promise<void> {
  const scope: Scope = options.global ? 'global' : 'project';
  const stack = await detectWorkspaceStack(process.cwd());

  const installedSlugs = new Set<string>();
  try {
    const lock = await lockService.read(scope);
    for (const entry of lock.assets) {
      if (entry.slug) {
        installedSlugs.add(entry.slug);
      } else if (entry.source.kind === 'registry' && entry.source.ref) {
        // Fallback for refs shaped like "registry:@scope/name@version"
        const ref = entry.source.ref.replace(/^registry:/, '');
        const lastAt = ref.lastIndexOf('@');
        installedSlugs.add(lastAt > 0 ? ref.slice(0, lastAt) : ref);
      }
    }
  } catch {
    // Missing or unreadable lockfile does not block suggestions.
  }

  const bySlug = new Map<string, SuggestedAsset>();
  for (const term of stack) {
    const result = await registryService.search({ query: term });
    for (const hit of result.hits) {
      if (installedSlugs.has(hit.slug)) continue;
      if (hit.record.deprecated) continue;
      const existing = bySlug.get(hit.slug);
      if (existing) {
        if (!existing.matchedTerms.includes(term)) existing.matchedTerms.push(term);
        continue;
      }
      bySlug.set(hit.slug, {
        slug: hit.slug,
        version: hit.latestVersion,
        type: hit.record.type,
        matchedTerms: [term],
        installCommand: `stowbox install ${hit.slug}@${hit.latestVersion} --${scope}`,
        verified: hit.record.trust.verified,
        deprecated: Boolean(hit.record.deprecated),
      });
    }
  }

  const suggestions = Array.from(bySlug.values()).sort(
    (a, b) => b.matchedTerms.length - a.matchedTerms.length || a.slug.localeCompare(b.slug)
  );

  if (options.json) {
    console.log(JSON.stringify({ ok: true, scope, stack, suggestions }, null, 2));
    return;
  }

  console.log(`\nStowbox · Workspace suggestions (${scope})`);
  console.log(stack.length > 0 ? `Detected stack: ${stack.join(', ')}\n` : 'Detected stack: none\n');

  if (suggestions.length === 0) {
    console.log('No matching uninstalled assets found in your trusted registry.');
    console.log('Publish skills locally with: stowbox registry publish <dir> --slug @me/<name> --version 1.0.0 --type skill');
    return;
  }

  for (const item of suggestions) {
    const badge = item.verified ? ' [verified]' : '';
    console.log(`  ${item.slug}@${item.version} (${item.type})${badge}  matched: ${item.matchedTerms.join(', ')}`);
    console.log(`    Run: ${item.installCommand}`);
  }
  console.log('\nReview each asset before installing. Stowbox never auto-installs without approval.');
}

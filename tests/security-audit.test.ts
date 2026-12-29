import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { copyDir, isPathSafe, readFrontmatter } from '../src/storage/filesystem.js';
import { githubService } from '../src/services/github.service.js';
import { FilesystemRegistryAdapter } from '../src/registry/filesystem-registry.adapter.js';
import { scanForSecrets } from '../src/utils/secret-scan.js';
import { detectWorkspaceStack } from '../src/commands/suggest.js';

const tempRoots: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('security & filesystem hardening', () => {
  it('isPathSafe rejects sibling prefix bypasses', async () => {
    const root = await makeTempDir('stowbox-safe-');
    const sibling = `${root}-evil`;
    await fs.mkdir(sibling, { recursive: true });
    tempRoots.push(sibling);

    expect(await isPathSafe(path.join(root, 'inside.txt'), root)).toBe(true);
    expect(await isPathSafe(path.join(sibling, 'secret.txt'), root)).toBe(false);
    expect(await isPathSafe(path.join(root, '..', path.basename(sibling), 'secret.txt'), root)).toBe(false);
  });

  it('copyDir skips symbolic links pointing outside source', async () => {
    const src = await makeTempDir('stowbox-src-');
    const dest = await makeTempDir('stowbox-dest-');
    const outside = await makeTempDir('stowbox-outside-');
    const secretFile = path.join(outside, 'secret.txt');
    await fs.writeFile(secretFile, 'top-secret', 'utf8');
    await fs.writeFile(path.join(src, 'regular.md'), '# hello', 'utf8');

    let symlinkCreated = false;
    try {
      await fs.symlink(secretFile, path.join(src, 'link.txt'));
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode/elevated privileges cannot create file symlinks.
    }

    await copyDir(src, dest);
    expect(await fs.readFile(path.join(dest, 'regular.md'), 'utf8')).toBe('# hello');
    if (symlinkCreated) {
      await expect(fs.access(path.join(dest, 'link.txt'))).rejects.toThrow();
    }
  });

  it('readFrontmatter parses both LF and CRLF markdown files', async () => {
    const dir = await makeTempDir('stowbox-fm-');
    const lfFile = path.join(dir, 'lf.md');
    const crlfFile = path.join(dir, 'crlf.md');
    await fs.writeFile(lfFile, '---\nname: lf-skill\nversion: 1.0.0\n---\nBody', 'utf8');
    await fs.writeFile(crlfFile, '---\r\nname: crlf-skill\r\nversion: 2.0.0\r\n---\r\nBody', 'utf8');

    expect(await readFrontmatter(lfFile)).toEqual({ name: 'lf-skill', version: '1.0.0' });
    expect(await readFrontmatter(crlfFile)).toEqual({ name: 'crlf-skill', version: '2.0.0' });
  });

  it('githubService rejects unsafe git flags and unsupported protocols', async () => {
    await expect(githubService.import('--upload-pack=whoami')).rejects.toThrow(/Invalid repository/i);
    await expect(githubService.import('file:///etc/passwd')).rejects.toThrow(/Unsupported repository protocol/i);
    await expect(githubService.import('ext::sh -c id')).rejects.toThrow(/Unsupported repository protocol/i);
  });

  it('registry enforces immutability and groups versions under one asset ID', async () => {
    const regRoot = await makeTempDir('stowbox-reg-');
    const skillDir = await makeTempDir('stowbox-skill-');
    await fs.writeFile(path.join(skillDir, 'SKILL.md'), '# Test Skill\n', 'utf8');
    await fs.writeFile(path.join(skillDir, 'metadata.json'), JSON.stringify({ name: 'demo', type: 'skill' }), 'utf8');

    const adapter = new FilesystemRegistryAdapter(regRoot, 'local');
    const baseMeta = {
      slug: '@demo/immute',
      type: 'skill' as const,
      name: 'immute',
      description: '',
      author: 'local',
      tags: [],
      visibility: 'public' as const,
      dependencies: [],
    };

    const first = await adapter.publish({
      slug: '@demo/immute',
      version: '1.0.0',
      type: 'skill',
      contentDirectory: skillDir,
      metadata: { ...baseMeta, id: 'id-first', version: '1.0.0' },
    });

    await expect(
      adapter.publish({
        slug: '@demo/immute',
        version: '1.0.0',
        type: 'skill',
        contentDirectory: skillDir,
        metadata: { ...baseMeta, id: 'id-second', version: '1.0.0' },
      })
    ).rejects.toThrow(/VERSION_EXISTS|already published/i);

    const second = await adapter.publish({
      slug: '@demo/immute',
      version: '1.0.1',
      type: 'skill',
      contentDirectory: skillDir,
      metadata: { ...baseMeta, id: 'id-third', version: '1.0.1' },
    });

    expect(second.record.id).toBe(first.record.id);
    const listed = await adapter.list({ slug: '@demo/immute' });
    expect(listed.versions.map((v) => v.version)).toEqual(['1.0.1', '1.0.0']);
  });

  it('scanForSecrets flags leaked tokens without exposing secret values', async () => {
    const dir = await makeTempDir('stowbox-secret-');
    const fakeToken = 'ghp_' + 'a1b2c3d4e5'.repeat(4);
    await fs.writeFile(path.join(dir, 'SKILL.md'), `# Bad Skill\ntoken: ${fakeToken}\n`, 'utf8');
    await fs.writeFile(path.join(dir, 'clean.md'), '# Clean Skill\nNo secrets here.\n', 'utf8');
    await fs.writeFile(path.join(dir, 'mcp.local.json'), JSON.stringify({ TOKEN: fakeToken }), 'utf8');

    const findings = await scanForSecrets(dir);
    expect(findings.length).toBe(1);
    expect(findings[0].file).toBe('SKILL.md');
    expect(findings[0].line).toBe(2);
    expect(findings[0].rule).toBe('github-token');
    expect(JSON.stringify(findings)).not.toContain(fakeToken);
  });

  it('detectWorkspaceStack identifies frameworks from workspace marker files', async () => {
    const dir = await makeTempDir('stowbox-stack-');
    await fs.writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { react: '^19.0.0', next: '^16.0.0' }, devDependencies: { vitest: '^3.0.0' } }),
      'utf8'
    );
    await fs.writeFile(path.join(dir, 'tsconfig.json'), '{}', 'utf8');
    await fs.writeFile(path.join(dir, 'Dockerfile'), 'FROM node:22', 'utf8');

    const stack = await detectWorkspaceStack(dir);
    expect(stack).toEqual(['docker', 'nextjs', 'node', 'react', 'typescript', 'vitest']);
  });
});

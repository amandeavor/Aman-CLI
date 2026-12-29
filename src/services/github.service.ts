import { spawnSync } from 'child_process';
import fs from 'fs/promises';
import { exists, removeDir } from '../storage/filesystem.js';
import path from 'path';
import os from 'os';

const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function normalizeCloneUrl(source: string): string {
  const trimmed = source.trim();
  if (trimmed.startsWith('-')) {
    throw new Error(`Invalid repository source: ${source}`);
  }
  if (OWNER_REPO_RE.test(trimmed)) {
    return `https://github.com/${trimmed}.git`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid repository URL or owner/repo: ${source}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported repository protocol "${parsed.protocol}". Use https:// or owner/repo.`);
  }
  return parsed.href;
}

export class GithubService {
  /**
   * Imports a repository from GitHub or a local folder to a temporary directory.
   */
  async import(source: string): Promise<string> {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aman-import-'));

    // Handle local folder
    if (source.startsWith('.') || path.isAbsolute(source) || exists(source)) {
      const srcPath = path.resolve(process.cwd(), source);
      if (!exists(srcPath)) {
        await removeDir(tempDir);
        throw new Error(`Local path does not exist: ${srcPath}`);
      }
      try {
        const { copyDir } = await import('../storage/filesystem.js');
        await copyDir(srcPath, tempDir);
        return tempDir;
      } catch (err) {
        await removeDir(tempDir);
        throw err;
      }
    }

    let cloneUrl: string;
    try {
      cloneUrl = normalizeCloneUrl(source);
    } catch (err) {
      await removeDir(tempDir);
      throw err;
    }

    try {
      // Pass '--' so untrusted sources can never be interpreted as git flags.
      const result = spawnSync('git', ['clone', '--depth', '1', '--', cloneUrl, tempDir], {
        stdio: 'ignore',
      });
      if (result.status !== 0) {
        throw new Error('clone failed');
      }
      // Remove .git directory so it's not detected as part of the assets
      await removeDir(path.join(tempDir, '.git'));
      return tempDir;
    } catch {
      await removeDir(tempDir);
      throw new Error(`Failed to clone ${cloneUrl}. Is git installed? Does the repo exist?`);
    }
  }
}

export const githubService = new GithubService();

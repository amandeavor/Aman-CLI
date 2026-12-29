import path from 'path';
import os from 'os';
import { promises as fs } from 'fs';
import { fileURLToPath } from 'url';
import { exists, copyDir, ensureDir } from '../storage/filesystem.js';
import { environmentService } from '../services/environment.service.js';
import { Scope } from '../types/index.js';

const SKILL_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../examples/stowbox-agent'
);

export async function installStowboxSkill(scope: Scope): Promise<string[]> {
  const root =
    scope === 'project'
      ? await environmentService.ensureProjectEnvironment()
      : await environmentService.ensureActiveEnvironment();

  const baseDir = scope === 'project' ? process.cwd() : os.homedir();
  const targets = [
    path.join(root, 'skills', 'stowbox'),
    // Standard auto-discovery locations for Antigravity/Codex and Claude Code.
    path.join(baseDir, '.agents', 'skills', 'stowbox'),
    path.join(baseDir, '.claude', 'skills', 'stowbox'),
  ];

  for (const targetDir of targets) {
    await ensureDir(targetDir);
    await copyDir(SKILL_DIR, targetDir);
  }

  return targets;
}

export async function skillCommand(
  args: string[],
  options: { project?: boolean; global?: boolean; json?: boolean }
) {
  const sub = args[0] ?? 'print';
  const skillFile = path.join(SKILL_DIR, 'SKILL.md');

  if (!exists(skillFile)) {
    console.error(`Bundled agent skill not found at: ${skillFile}`);
    process.exit(1);
  }

  if (sub === 'print') {
    const content = await fs.readFile(skillFile, 'utf8');
    if (options.json) {
      console.log(JSON.stringify({ ok: true, name: 'stowbox', path: skillFile, content }, null, 2));
    } else {
      process.stdout.write(content);
    }
    return;
  }

  if (sub === 'path') {
    if (options.json) {
      console.log(JSON.stringify({ ok: true, name: 'stowbox', path: skillFile }, null, 2));
    } else {
      console.log(skillFile);
    }
    return;
  }

  if (sub === 'install') {
    const scope: Scope = options.project ? 'project' : 'global';
    const targets = await installStowboxSkill(scope);

    if (options.json) {
      console.log(
        JSON.stringify(
          { ok: true, scope, path: targets[0], paths: targets, skill: 'stowbox' },
          null,
          2
        )
      );
    } else {
      console.log(`Installed Stowbox agent skill (${scope}):`);
      for (const targetDir of targets) {
        console.log(`  → ${targetDir}`);
      }
      console.log('New chats in Antigravity, Codex, and Claude Code can now auto-discover stowbox.');
    }
    return;
  }

  console.error(`Unknown skill subcommand: "${sub}".`);
  console.error('Usage: stowbox skill [print|path|install] [--project|--global] [--json]');
  process.exit(1);
}

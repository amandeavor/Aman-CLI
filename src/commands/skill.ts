import path from 'path';
import { promises as fs } from 'fs';
import { fileURLToPath } from 'url';
import { exists, copyDir, ensureDir } from '../storage/filesystem.js';
import { environmentService } from '../services/environment.service.js';
import { Scope } from '../types/index.js';

const SKILL_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../examples/stowbox-agent'
);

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
    const root =
      scope === 'project'
        ? await environmentService.ensureProjectEnvironment()
        : await environmentService.ensureActiveEnvironment();
    const targetDir = path.join(root, 'skills', 'stowbox');
    await ensureDir(targetDir);
    await copyDir(SKILL_DIR, targetDir);

    if (options.json) {
      console.log(JSON.stringify({ ok: true, scope, path: targetDir, skill: 'stowbox' }, null, 2));
    } else {
      console.log(`Installed Stowbox agent skill → ${targetDir}`);
      console.log('Point your AI coding agent at SKILL.md so it uses stowbox deterministically.');
    }
    return;
  }

  console.error(`Unknown skill subcommand: "${sub}".`);
  console.error('Usage: stowbox skill [print|path|install] [--project|--global] [--json]');
  process.exit(1);
}

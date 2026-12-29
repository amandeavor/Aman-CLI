import path from 'path';
import { registryService } from '../registry/registry.service.js';
import { RegistryError } from '../registry/errors.js';
import { parseRegistryReference } from '../registry/slug-utils.js';
import { AssetType } from '../types/index.js';
import { assetDir, isCanonicalAssetDir } from '../storage/asset-layout.js';
import { exists } from '../storage/filesystem.js';
import { environmentService } from '../services/environment.service.js';
import { localNameFromSlug } from '../utils/slug.js';
import { getErrorMessage } from '../utils/error-message.js';

const VALID_ASSET_TYPES = new Set<AssetType>(['skill', 'prompt', 'mcp']);

function printRegistryError(err: unknown, asJson: boolean): void {
  if (err instanceof RegistryError) {
    if (asJson) {
      console.error(JSON.stringify({ ok: false, code: err.code, error: err.message }));
    } else {
      console.error(`Registry error [${err.code}]: ${err.message}`);
    }
    return;
  }
  const message = getErrorMessage(err);
  if (asJson) {
    console.error(JSON.stringify({ ok: false, code: 'ERROR', error: message }));
  } else {
    console.error(`Error: ${message}`);
  }
}

export async function registryCommand(
  args: string[],
  options: { github?: boolean; json?: boolean }
) {
  const sub = args[0];
  const rest = args.slice(1).filter((token) => token !== '--json');
  const asJson = Boolean(options.json || args.includes('--json'));

  if (options.github) {
    registryService.setBackend('github');
  }

  switch (sub) {
    case 'publish':
      await publishSubcommand(rest, asJson);
      break;
    case 'deprecate':
      await deprecateSubcommand(rest, asJson);
      break;
    case 'list':
      await listSubcommand(rest, asJson);
      break;
    case 'search':
      await searchSubcommand(rest.join(' '), asJson);
      break;
    case 'resolve':
      await resolveSubcommand(rest, asJson);
      break;
    default:
      if (sub && sub !== 'help' && sub !== '--help' && sub !== '-h') {
        console.error(`Unknown registry command: ${sub}\n`);
        process.exitCode = 1;
      }
      console.log(`Usage: stowbox registry <command>

Commands:
  publish   Publish a canonical asset directory to the registry
  deprecate Mark a published version deprecated
  list      List published versions for a slug
  search    Search the registry index
  resolve   Resolve slug@version metadata

Options:
  --json    Emit machine-readable JSON output for agents and scripts

Examples:
  stowbox registry publish ./skills/my-skill --slug @me/my-skill --version 1.0.0 --type skill --json
  stowbox registry deprecate @me/my-skill@1.0.0 --reason "Superseded" --successor @me/my-skill@1.0.1
  stowbox registry list @me/my-skill --json
  stowbox registry search react --json
  stowbox install @me/my-skill@1.0.0 --project
`);
  }
}

async function publishSubcommand(args: string[], asJson: boolean) {
  const contentArg = args[0];
  if (!contentArg) {
    console.error('Usage: stowbox registry publish <content-dir> --slug @scope/name --version X.Y.Z --type skill|prompt|mcp [--json]');
    process.exit(1);
  }

  let slug = '';
  let version = '';
  let typeArg = 'skill';
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--slug' && args[i + 1]) slug = args[++i];
    else if (args[i] === '--version' && args[i + 1]) version = args[++i];
    else if (args[i] === '--type' && args[i + 1]) typeArg = args[++i];
  }

  if (!VALID_ASSET_TYPES.has(typeArg as AssetType)) {
    console.error(`Invalid --type "${typeArg}". Expected one of: skill, prompt, mcp.`);
    process.exit(1);
  }
  const type = typeArg as AssetType;

  if (!slug || !version) {
    console.error('Required: --slug @scope/name --version X.Y.Z');
    process.exit(1);
  }

  const contentDirectory = path.resolve(contentArg);
  if (!exists(contentDirectory) || !isCanonicalAssetDir(type, contentDirectory)) {
    console.error(`Not a canonical ${type} directory: ${contentDirectory}`);
    process.exit(1);
  }

  const name = localNameFromSlug(slug);
  const id = registryService.newPublishId();

  try {
    const result = await registryService.publish({
      slug,
      version,
      type,
      contentDirectory,
      metadata: {
        id,
        slug,
        type,
        name,
        description: '',
        version,
        author: 'local',
        tags: [],
        visibility: 'public',
        dependencies: [],
      },
    });
    if (asJson) {
      console.log(JSON.stringify({ ok: true, action: 'publish', record: result.record }, null, 2));
    } else {
      console.log(`Published ${result.record.slug}@${result.record.version}`);
      console.log(`  id: ${result.record.id}`);
      console.log(`  checksum: ${result.record.integrity.checksum}`);
    }
  } catch (err) {
    printRegistryError(err, asJson);
    process.exit(1);
  }
}

async function deprecateSubcommand(args: string[], asJson: boolean) {
  const ref = parseRegistryReference(args[0] ?? '');
  if (!ref) {
    console.error('Usage: stowbox registry deprecate @scope/name@X.Y.Z --reason "..." [--successor @scope/name@X.Y.Z] [--json]');
    process.exit(1);
  }

  let reason = '';
  let successor: string | undefined;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--reason' && args[i + 1]) reason = args[++i];
    else if (args[i] === '--successor' && args[i + 1]) successor = args[++i];
  }
  if (!reason) {
    console.error('Required: --reason');
    process.exit(1);
  }

  try {
    const result = await registryService.deprecate({
      slug: ref.slug,
      version: ref.version,
      reason,
      successor,
    });
    if (asJson) {
      console.log(JSON.stringify({ ok: true, action: 'deprecate', record: result.record }, null, 2));
    } else {
      console.log(`Deprecated ${ref.slug}@${ref.version}`);
      console.log(`  reason: ${result.record.deprecated?.reason}`);
    }
  } catch (err) {
    printRegistryError(err, asJson);
    process.exit(1);
  }
}

async function listSubcommand(args: string[], asJson: boolean) {
  const slug = args[0];
  if (!slug?.startsWith('@')) {
    console.error('Usage: stowbox registry list @scope/name [--json]');
    process.exit(1);
  }
  try {
    const result = await registryService.list({ slug });
    if (asJson) {
      console.log(JSON.stringify({ ok: true, ...result }, null, 2));
    } else {
      console.log(`${result.slug} (${result.id})`);
      for (const v of result.versions) {
        const dep = v.deprecated ? ' [deprecated]' : '';
        console.log(`  ${v.version}${dep}  ${v.integrity.checksum}`);
      }
    }
  } catch (err) {
    printRegistryError(err, asJson);
    process.exit(1);
  }
}

async function searchSubcommand(query: string, asJson: boolean) {
  const result = await registryService.search({ query });
  if (asJson) {
    console.log(JSON.stringify({ ok: true, query, hits: result.hits }, null, 2));
    return;
  }
  for (const hit of result.hits) {
    const dep = hit.record.deprecated ? ' [deprecated]' : '';
    const verified = hit.record.trust.verified ? ' verified' : '';
    console.log(`${hit.slug}@${hit.latestVersion}${dep}${verified}  downloads:${hit.record.trust.downloads}`);
  }
  if (result.hits.length === 0) {
    console.log('No matches.');
  }
}

async function resolveSubcommand(args: string[], asJson: boolean) {
  const ref = parseRegistryReference(args[0] ?? '');
  if (!ref) {
    console.error('Usage: stowbox registry resolve @scope/name@X.Y.Z [--json]');
    process.exit(1);
  }
  try {
    const resolved = await registryService.resolve(ref);
    console.log(JSON.stringify(asJson ? { ok: true, record: resolved.record } : resolved.record, null, 2));
  } catch (err) {
    printRegistryError(err, asJson);
    process.exit(1);
  }
}

/** Publish from an installed global asset path (convenience for bootstrapping). */
export async function publishInstalledAsset(
  localName: string,
  type: AssetType,
  slug: string,
  version: string
): Promise<void> {
  const root = environmentService.getActiveEnvironmentDir();
  const typeRoot =
    type === 'skill'
      ? path.join(root, 'skills')
      : type === 'prompt'
        ? path.join(root, 'prompts')
        : path.join(root, 'mcps');
  const contentDirectory = assetDir(type, typeRoot, localName);
  await registryService.publish({
    slug,
    version,
    type,
    contentDirectory,
    metadata: {
      id: registryService.newPublishId(),
      slug,
      type,
      name: localName,
      description: '',
      version,
      author: 'local',
      tags: [],
      visibility: 'public',
      dependencies: [],
    },
  });
}

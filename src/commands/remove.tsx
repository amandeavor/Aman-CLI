import React, { useEffect, useState } from 'react';
import { render, Box, useApp } from 'ink';
import { assetService } from '../services/asset.service.js';
import { Confirm } from '../ui/components/Confirm.js';
import { Narrator } from '../ui/components/Narrator.js';
import { AssetType, NarratorState, Scope } from '../types/index.js';
import { titleize } from '../ui/marketplaceDisplay.js';
import { ASSET_TAB_ORDER } from '../ui/assetDisplay.js';
import { getErrorMessage } from '../utils/error-message.js';

interface RemoveOptions {
  project?: boolean;
  p?: boolean;
  global?: boolean;
  g?: boolean;
  yes?: boolean;
  y?: boolean;
}

interface RemoveAppProps {
  name: string;
  scope: Scope;
  skipConfirm: boolean;
}

const RemoveApp: React.FC<RemoveAppProps> = ({ name, scope, skipConfirm }) => {
  const { exit } = useApp();
  const [confirmed, setConfirmed] = useState(skipConfirm);
  const [state, setState] = useState<NarratorState>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!confirmed) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function doRemove() {
      setState('installing');
      setMessage(`Removing ${titleize(name)}...`);

      const types: AssetType[] = ['skill', 'prompt', 'mcp'];
      let removed = false;
      const errors: string[] = [];

      for (const t of types) {
        try {
          const result = await assetService.remove(name, t, scope);
          if (result) removed = true;
        } catch (err: unknown) {
          errors.push(`${t}: ${getErrorMessage(err)}`);
        }
      }

      if (cancelled) return;

      if (removed) {
        setState('success');
        setMessage(`Removed ${titleize(name)} from ${scope === 'project' ? 'project' : 'global'}`);
      } else if (errors.length > 0) {
        setState('error');
        setMessage(`Failed to remove ${titleize(name)}: ${errors[0]}`);
      } else {
        setState('error');
        setMessage(`Could not find ${titleize(name)} in ${scope === 'project' ? 'project' : 'global'}`);
      }
      timer = setTimeout(() => exit(), 800);
    }

    void doRemove();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [confirmed, exit, name, scope]);

  if (!confirmed) {
    return (
      <Box paddingX={1}>
        <Confirm
          message={`Remove ${titleize(name)}?`}
          onConfirm={() => setConfirmed(true)}
          onCancel={() => {
            console.log('  Cancelled.');
            exit();
          }}
        />
      </Box>
    );
  }

  return (
    <Box paddingX={1}>
      <Narrator state={state} message={message} />
    </Box>
  );
};

export async function removeCommand(args: string[], options: RemoveOptions) {
  const name = args.join(' ').trim();
  if (!name) {
    console.log('  Usage: stowbox remove <name> [--global|--project] [--yes]');
    return;
  }

  const scope: Scope = options.project || options.p ? 'project' : 'global';
  const skipConfirm = Boolean(options.yes || options.y);

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    let removed = false;
    for (const type of ASSET_TAB_ORDER) {
      if (await assetService.remove(name, type, scope)) {
        removed = true;
      }
    }
    if (removed) {
      console.log(`Removed ${titleize(name)} from ${scope === 'project' ? 'project' : 'global'}`);
      return;
    }
    console.error(`Could not find ${titleize(name)} in ${scope === 'project' ? 'project' : 'global'}`);
    process.exit(1);
  }

  const { waitUntilExit } = render(<RemoveApp name={name} scope={scope} skipConfirm={skipConfirm} />);
  await waitUntilExit();
}

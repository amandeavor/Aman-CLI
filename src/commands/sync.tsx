import React, { useEffect, useState, useCallback, useRef } from 'react';
import { render, Box, Text, useApp, useInput } from 'ink';
import { CustomSelectInput } from '../ui/components/CustomSelect.js';
import TextInput from 'ink-text-input';
import { environmentService } from '../services/environment.service.js';
import { lockService } from '../services/lock.service.js';
import { exists } from '../storage/filesystem.js';
import { Narrator } from '../ui/components/Narrator.js';
import { Header } from '../ui/components/Header.js';
import { NarratorState } from '../types/index.js';
import { theme } from '../ui/theme.js';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { useResponsiveLayout, MIN_COLUMNS, MIN_ROWS } from '../ui/layout.js';
import { TooSmallScreen } from '../ui/components/TooSmallScreen.js';
import { ProgressBar } from '../ui/animations/ProgressBar.js';
import { TransitionScreen } from '../ui/animations/TransitionScreen.js';
import { getErrorMessage } from '../utils/error-message.js';
import { scanForSecrets } from '../utils/secret-scan.js';

const execFileAsync = promisify(execFile);

type SyncScreen =
  | 'checking'
  | 'not_connected_menu'
  | 'gh_cli_required'
  | 'mode_select'
  | 'repo_input'
  | 'setup_loading'
  | 'local_storage_info'
  | 'sync_loading'
  | 'done';

interface SyncAppProps {
  action: 'push' | 'pull';
}

function getErrorStderr(err: unknown): string {
  if (err && typeof err === 'object' && 'stderr' in err) {
    const stderr = (err as { stderr?: unknown }).stderr;
    if (typeof stderr === 'string') return stderr;
    if (Buffer.isBuffer(stderr)) return stderr.toString('utf8');
  }
  return getErrorMessage(err);
}

function parseGitError(err: unknown): string {
  const stderr = getErrorStderr(err);
  const lower = stderr.toLowerCase();

  if (lower.includes('repository not found') || lower.includes('does not exist')) {
    return 'GitHub repository not found. Verify the repo name or run "gh repo create" to establish it.';
  }
  if (lower.includes('permission to') && lower.includes('denied')) {
    return 'Permission denied. Ensure your GitHub CLI account has push access to this repository.';
  }
  if (lower.includes('authentication failed') || lower.includes('could not read from remote repository')) {
    return 'GitHub authentication failed. Please run "gh auth login" to refresh your session.';
  }
  if (lower.includes('detached head')) {
    return 'Git is in a detached HEAD state. Run "git checkout main" manually in the environment directory first.';
  }
  if (lower.includes('conflict') || lower.includes('non-fast-forward') || lower.includes('updates were rejected')) {
    return 'Push conflict: remote changes exist. Run "stowbox sync pull" first to merge differences.';
  }
  if (lower.includes('branch') && (lower.includes('does not exist') || lower.includes('not found'))) {
    return 'Target branch does not exist on the remote repository.';
  }
  if (lower.includes('remote rejected')) {
    return 'Remote repository rejected the push. Check remote branch restrictions or permissions.';
  }
  if (lower.includes('could not resolve host') || lower.includes('network') || lower.includes('connection')) {
    return 'Network failure. Check your internet connection and try again.';
  }

  return stderr.trim() || 'Git operation failed';
}

async function runGit(repoDir: string, args: string[]): Promise<void> {
  await execFileAsync('git', ['-C', repoDir, ...args]);
}

async function stageAndCommitIfDirty(repoDir: string): Promise<void> {
  await runGit(repoDir, ['add', '.']);
  let hasChanges = false;
  try {
    await runGit(repoDir, ['diff', '--cached', '--quiet']);
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 1) hasChanges = true;
    else throw err;
  }
  if (hasChanges) {
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
    await runGit(repoDir, ['commit', '-m', `Sync environment: ${timestamp}`]);
  }
}

async function syncWithRemote(repoDir: string, action: 'push' | 'pull', allowUpstreamFallback = false): Promise<void> {
  const argsFor = (branch: string) =>
    action === 'push' ? ['push', 'origin', branch] : ['pull', '--rebase', 'origin', branch];

  let lastErr: unknown = null;
  for (const branch of ['main', 'master']) {
    try {
      await runGit(repoDir, argsFor(branch));
      return;
    } catch (err: unknown) {
      lastErr = err;
    }
  }

  if (allowUpstreamFallback) {
    try {
      const fallbackArgs =
        action === 'push' ? ['push', '-u', 'origin', 'HEAD'] : ['pull', '--rebase', 'origin', 'HEAD'];
      await runGit(repoDir, fallbackArgs);
      return;
    } catch (err: unknown) {
      throw lastErr ?? err;
    }
  }

  if (lastErr) throw lastErr;
}

export const SyncApp: React.FC<SyncAppProps & { onBack?: () => void }> = ({ action, onBack }) => {
  const { exit } = useApp();
  const { rows, isTooSmall, physicalColumns, physicalRows } = useResponsiveLayout();
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleExit = useCallback(() => {
    if (onBack) onBack();
    else exit();
  }, [onBack, exit]);

  const schedule = useCallback((fn: () => void, ms: number) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(fn, ms);
  }, []);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const [screenState, setScreenState] = useState<SyncScreen>('checking');
  const [githubMode, setGithubMode] = useState<'create' | 'existing'>('create');
  const [repoName, setRepoName] = useState('');
  const [repoError, setRepoError] = useState<string | undefined>();
  const [setupState, setSetupState] = useState<NarratorState>('idle');
  const [setupMessage, setSetupMessage] = useState('');
  const [mochiState, setMochiState] = useState<NarratorState>('searching');
  const [message, setMessage] = useState('');

  useInput((input, key) => {
    if (key.escape || input === 'q') {
      if (screenState === 'mode_select') {
        setScreenState('not_connected_menu');
      } else if (screenState === 'repo_input') {
        setScreenState('mode_select');
      } else if (screenState === 'gh_cli_required') {
        setScreenState('not_connected_menu');
      } else if (
        screenState === 'not_connected_menu' ||
        screenState === 'local_storage_info' ||
        screenState === 'done'
      ) {
        handleExit();
      }
    }
  });

  // Check connection on start
  useEffect(() => {
    if (screenState === 'checking') {
      const storage = environmentService.getStorage();
      if (storage.type === 'github' && storage.repository) {
        setScreenState('sync_loading');
      } else {
        setScreenState('not_connected_menu');
      }
    }
  }, [screenState]);

  // Handle local storage info auto-exit
  useEffect(() => {
    if (screenState === 'local_storage_info') {
      const t = setTimeout(() => handleExit(), 3000);
      return () => clearTimeout(t);
    }
  }, [screenState, handleExit]);

  async function handleSetupAndSync(repo: string) {
    setScreenState('setup_loading');
    setSetupState('installing');
    setSetupMessage(`Setting up GitHub repository: ${repo}...`);
    try {
      await environmentService.initGithub({ repository: repo, mode: githubMode });
      setSetupState('success');
      setSetupMessage('GitHub connected successfully! Starting sync...');
      schedule(() => setScreenState('sync_loading'), 1200);
    } catch (err: unknown) {
      setSetupState('error');
      setSetupMessage(`Setup failed: ${getErrorMessage(err)}`);
      schedule(() => handleExit(), 2500);
    }
  }

  useEffect(() => {
    if (screenState !== 'sync_loading') return;
    let active = true;

    async function runSync() {
      try {
        setProgress(10);
        const storage = environmentService.getStorage();
        if (storage.type !== 'github' || !storage.repository) {
          if (!active) return;
          setMochiState('error');
          setMessage('No GitHub storage configured.');
          setScreenState('done');
          schedule(() => handleExit(), 2000);
          return;
        }

        const repoDir = environmentService.getActiveEnvironmentDir();
        if (!exists(repoDir)) {
          if (!active) return;
          setMochiState('error');
          setMessage(`Active environment directory does not exist: ${repoDir}`);
          setScreenState('done');
          schedule(() => handleExit(), 2000);
          return;
        }

        setProgress(25);
        try {
          await runGit(repoDir, ['status']);
        } catch {
          try {
            await runGit(repoDir, ['init']);
            await runGit(repoDir, ['remote', 'add', 'origin', `https://github.com/${storage.repository}.git`]);
          } catch {
            if (!active) return;
            setMochiState('error');
            setMessage('Git is not installed or configured correctly in the environment directory.');
            setScreenState('done');
            schedule(() => handleExit(), 2000);
            return;
          }
        }

        setProgress(35);
        const beforeLock = await lockService.read('global');
        const beforeSkills = beforeLock.assets.filter((a) => a.type === 'skill').length;
        const beforePrompts = beforeLock.assets.filter((a) => a.type === 'prompt').length;
        const beforeMcps = beforeLock.assets.filter((a) => a.type === 'mcp').length;

        if (!active) return;

        if (action === 'push') {
          setMochiState('syncing');
          setMessage(`Pushing to ${storage.repository}...`);
          setProgress(50);

          try {
            const findings = await scanForSecrets(repoDir);
            if (findings.length > 0) {
              const first = findings[0];
              throw new Error(
                `Push blocked: ${findings.length} potential secret(s) detected (e.g. ${first.file}:${first.line} [${first.rule}]). Move secrets into mcps/**/mcp.local.json before pushing.`
              );
            }
            await stageAndCommitIfDirty(repoDir);
            if (!active) return;
            setProgress(70);
            await syncWithRemote(repoDir, 'push', true);
            if (!active) return;

            setProgress(100);
            setMochiState('success');
            setMessage(
              `Synced ${beforeMcps} MCP${beforeMcps !== 1 ? 's' : ''}, ${beforePrompts} prompt${beforePrompts !== 1 ? 's' : ''}, ${beforeSkills} skill${beforeSkills !== 1 ? 's' : ''}`
            );
          } catch (err: unknown) {
            throw new Error(parseGitError(err));
          }
        } else {
          setMochiState('syncing');
          setMessage(`Pulling from ${storage.repository}...`);
          setProgress(50);

          try {
            await syncWithRemote(repoDir, 'pull', true);
            if (!active) return;
            setProgress(80);

            const afterLock = await lockService.read('global');
            const afterSkills = afterLock.assets.filter((a) => a.type === 'skill').length;
            const afterPrompts = afterLock.assets.filter((a) => a.type === 'prompt').length;
            const afterMcps = afterLock.assets.filter((a) => a.type === 'mcp').length;

            if (!active) return;
            setProgress(100);
            setMochiState('success');
            setMessage(
              `Pulled ${afterMcps} MCP${afterMcps !== 1 ? 's' : ''}, ${afterPrompts} prompt${afterPrompts !== 1 ? 's' : ''}, ${afterSkills} skill${afterSkills !== 1 ? 's' : ''}`
            );
          } catch (err: unknown) {
            throw new Error(parseGitError(err));
          }
        }

        setScreenState('done');
        schedule(() => handleExit(), 1500);
      } catch (err: unknown) {
        if (!active) return;
        setProgress(0);
        setMochiState('error');
        setMessage(`Sync error: ${getErrorMessage(err)}`);
        setScreenState('done');
        schedule(() => handleExit(), 2500);
      }
    }

    void runSync();
    return () => {
      active = false;
    };
  }, [screenState, action, handleExit, schedule]);

  // Keep early return AFTER all hooks to satisfy React's Rules of Hooks.
  if (isTooSmall) {
    return <TooSmallScreen columns={physicalColumns} rows={physicalRows} minColumns={MIN_COLUMNS} minRows={MIN_ROWS} />;
  }

  if (screenState === 'checking') {
    return (
      <Box paddingX={1} height={rows} justifyContent="center" alignItems="center">
        <Narrator state="searching" message="Checking connection..." />
      </Box>
    );
  }

  if (screenState === 'not_connected_menu') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows} justifyContent="space-between">
        <Box flexDirection="column">
          <Header compact />
          <Text bold color={theme.accent}>GitHub is not connected.</Text>
          <Box marginTop={1}>
            <CustomSelectInput
              items={[
                { label: 'Connect GitHub', value: 'connect' },
                { label: 'Use Local Storage Only', value: 'local' },
                { label: 'Back', value: 'back' },
              ]}
              onSelect={(item) => {
                if (item.value === 'connect') {
                  if (!environmentService.isGithubCliAvailable()) {
                    setScreenState('gh_cli_required');
                  } else {
                    setScreenState('mode_select');
                  }
                } else if (item.value === 'local') {
                  setScreenState('local_storage_info');
                } else {
                  handleExit();
                }
              }}
            />
          </Box>
        </Box>
        <Box>
          <Text color={theme.dim}>press enter to select · esc exit</Text>
        </Box>
      </Box>
    );
  }

  if (screenState === 'gh_cli_required') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows} justifyContent="space-between">
        <Box flexDirection="column">
          <Header compact />
          <Text bold color={theme.error}>GitHub CLI is required.</Text>
          <Box marginTop={1}>
            <Text>Please install it via https://cli.github.com or using your package manager:</Text>
          </Box>
          <Box flexDirection="column" marginTop={1} marginLeft={2}>
            <Text color={theme.secondary}>• Windows:  winget install GitHub.cli</Text>
            <Text color={theme.secondary}>• macOS:    brew install gh</Text>
            <Text color={theme.secondary}>• Linux:    sudo apt install gh</Text>
          </Box>
          <Box marginTop={1}>
            <CustomSelectInput
              items={[
                { label: 'Continue With Local Storage', value: 'local' },
                { label: 'Back', value: 'back' },
              ]}
              onSelect={async (item) => {
                if (item.value === 'local') {
                  setScreenState('setup_loading');
                  setSetupState('installing');
                  setSetupMessage('Configuring local folder...');
                  try {
                    await environmentService.initLocal({});
                    setSetupState('success');
                    setSetupMessage('Local environment initialized!');
                    schedule(() => setScreenState('local_storage_info'), 1200);
                  } catch (err: unknown) {
                    setSetupState('error');
                    setSetupMessage(`Setup failed: ${getErrorMessage(err)}`);
                    schedule(() => handleExit(), 2500);
                  }
                } else {
                  setScreenState('not_connected_menu');
                }
              }}
            />
          </Box>
        </Box>
        <Box>
          <Text color={theme.dim}>press enter to select</Text>
        </Box>
      </Box>
    );
  }

  if (screenState === 'mode_select') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows} justifyContent="space-between">
        <Box flexDirection="column">
          <Header compact />
          <Text bold color={theme.accent}>Connect GitHub</Text>
          <Box marginTop={1}>
            <CustomSelectInput
              items={[
                { label: 'Create New Repository', value: 'create' },
                { label: 'Use Existing Repository', value: 'existing' },
              ]}
              onSelect={(item) => {
                setGithubMode(item.value as 'create' | 'existing');
                setScreenState('repo_input');
              }}
            />
          </Box>
        </Box>
        <Box>
          <Text color={theme.dim}>press enter to select · esc go back</Text>
        </Box>
      </Box>
    );
  }

  if (screenState === 'repo_input') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows} justifyContent="space-between">
        <Box flexDirection="column">
          <Header compact />
          <Text bold color={theme.accent}>
            {githubMode === 'existing' ? 'Which GitHub repo should Stowbox use?' : 'Name your Stowbox GitHub repo.'}
          </Text>
          <Box marginTop={1} flexDirection="row">
            <Text color={theme.primary}>Repository Name: </Text>
            <TextInput
              value={repoName}
              onChange={(val) => {
                setRepoName(val);
                setRepoError(undefined);
              }}
              placeholder={githubMode === 'existing' ? 'github-user/repo' : 'stowbox-environment'}
              onSubmit={async (val) => {
                const trimmed = val.trim();
                if (!trimmed) {
                  setRepoError('Enter a repository name to continue.');
                  return;
                }
                await handleSetupAndSync(trimmed);
              }}
            />
          </Box>
          {repoError && <Text color={theme.error}>{repoError}</Text>}
        </Box>
        <Box>
          <Text color={theme.dim}>press enter to submit · esc go back</Text>
        </Box>
      </Box>
    );
  }

  if (screenState === 'setup_loading') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows} justifyContent="space-between">
        <Box flexDirection="column">
          <Header compact />
          <Narrator state={setupState} message={setupMessage} />
        </Box>
      </Box>
    );
  }

  if (screenState === 'local_storage_info') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows} justifyContent="space-between">
        <Box flexDirection="column">
          <Header compact />
          <Text color={theme.warning}>Local storage does not support cloud sync.</Text>
          <Box marginTop={1}>
            <Text color={theme.dim}>Please connect a GitHub repository to enable push/pull workflows.</Text>
          </Box>
        </Box>
        <Box>
          <Text color={theme.dim}>press esc or q to exit</Text>
        </Box>
      </Box>
    );
  }

  if (screenState === 'sync_loading') {
    return (
      <Box flexDirection="column" paddingX={1} height={rows}>
        <Header compact />
        <Narrator state={mochiState} message={message} />
        <Box marginTop={1}>
          <ProgressBar progress={progress} />
        </Box>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" paddingX={1} height={rows}>
      <Header compact />
      <Narrator state={mochiState} message={message} />
    </Box>
  );
};

export async function syncCommand(args: string[]) {
  const action = args[0];
  if (action !== 'push' && action !== 'pull') {
    console.error('  Usage: stowbox sync <push|pull>');
    process.exit(1);
  }

  if (!process.stdin.isTTY) {
    console.log(`  ◌ Non-interactive mode: executing sync ${action}...`);
    try {
      const storage = environmentService.getStorage();
      if (storage.type !== 'github' || !storage.repository) {
        console.error('  ✗ Sync error: No GitHub storage configured. Run "stowbox init" first.');
        process.exit(1);
      }
      const repoDir = environmentService.getActiveEnvironmentDir();

      if (action === 'push') {
        const findings = await scanForSecrets(repoDir);
        if (findings.length > 0) {
          console.error(`  ✗ Push blocked: ${findings.length} potential secret(s) detected:`);
          for (const finding of findings.slice(0, 5)) {
            console.error(`    - ${finding.file}:${finding.line} [${finding.rule}]`);
          }
          console.error('  Move secrets into mcps/**/mcp.local.json before pushing. Secret values are never printed.');
          process.exit(1);
        }
        await stageAndCommitIfDirty(repoDir);
        await syncWithRemote(repoDir, 'push', false);
        console.log(`  ✓ Synced environment to ${storage.repository}`);
      } else {
        await syncWithRemote(repoDir, 'pull', false);
        console.log(`  ✓ Pulled environment changes from ${storage.repository}`);
      }
      return;
    } catch (err: unknown) {
      console.error(`  ✗ Sync error: ${parseGitError(err)}`);
      process.exit(1);
    }
  }

  const { waitUntilExit } = render(
    <TransitionScreen message={`Starting repository sync (${action})...`}>
      <SyncApp action={action} />
    </TransitionScreen>
  );
  await waitUntilExit();
}

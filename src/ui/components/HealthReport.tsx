import React from 'react';
import { Box, Text } from 'ink';
import { HealthCheck } from '../../types/index.js';
import { theme } from '../theme.js';

interface HealthReportProps {
  checks: HealthCheck[];
}

export const HealthReport: React.FC<HealthReportProps> = ({ checks }) => {
  const passed = checks.filter((c) => c.status === 'pass').length;
  const failed = checks.filter((c) => c.status === 'fail').length;
  const warned = checks.filter((c) => c.status === 'warn').length;

  return (
    <Box flexDirection="column">
      {checks.map((check, i) => {
        const icon = check.status === 'pass' ? '✓' : check.status === 'fail' ? '✗' : '!';
        const iconColor = check.status === 'pass' ? theme.success : check.status === 'fail' ? theme.error : theme.warning;

        return (
          <Box key={i} flexDirection="column">
            <Box>
              <Text color={iconColor} bold>{icon} </Text>
              <Box width={20}>
                <Text bold>{check.name}</Text>
              </Box>
              <Text color={theme.dim}>{check.message}</Text>
            </Box>
            {check.endpoints && check.endpoints.length > 0 && (
              <Box flexDirection="column">
                {check.endpoints.map((ep, j) => {
                  const epOk = ep.reachable && !ep.conflict;
                  const epIcon = epOk ? '✓' : '!';
                  const epColor = epOk ? theme.success : theme.warning;
                  const label =
                    ep.serverName && ep.serverName !== ep.assetName
                      ? `${ep.assetName}/${ep.serverName}`
                      : ep.assetName;
                  const statusText = ep.detail
                    ? ep.detail
                    : ep.statusCode
                      ? `HTTP ${ep.statusCode}`
                      : epOk
                        ? 'reachable'
                        : 'unreachable';

                  return (
                    <Box key={j}>
                      <Text color={theme.dim}>    </Text>
                      <Text color={epColor} bold>{epIcon} </Text>
                      <Text color={theme.secondary}>{label}</Text>
                      <Text color={theme.dim}>
                        {` [${ep.transport.toUpperCase()}] ${ep.target} · ${statusText} (${ep.latencyMs}ms · ${ep.probedAt})`}
                      </Text>
                    </Box>
                  );
                })}
              </Box>
            )}
            {check.fix && (
              <Text color={theme.dim}>    Fix: {check.fix}</Text>
            )}
          </Box>
        );
      })}

      <Box marginTop={1}>
        <Text color={theme.dim}>
          {passed} passed
          {failed > 0 ? `, ${failed} failed` : ''}
          {warned > 0 ? `, ${warned} warnings` : ''}
        </Text>
      </Box>
    </Box>
  );
};

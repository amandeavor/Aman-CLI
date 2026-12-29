import { config } from '../config/index.js';

export const darkPalette = {
  primary: '#F6B44D',       // Signature Stowbox Amber
  accent: '#B7D4AC',        // Calm Sage supporting accent
  highlight: '#F6B44D',     // Highlight (Primary Amber)
  cyan: '#7DD3FC',          // Soft Sky
  secondary: '#C8CDC5',     // Warm Neutral
  success: '#86EFAC',       // Crisp Mint
  error: '#FCA5A5',         // Soft Coral
  warning: '#FCD34D',       // Warm Gold
  dim: '#8A9188',           // Muted Sage Gray
  border: '#4C544D',        // Neutral Border
  borderMuted: '#343C35',   // Hairline Frame
  text: '#F2F3ED',          // Warm Off-White
};

export const lightPalette = {
  primary: '#D97706',       // High-contrast Dark Amber
  accent: '#7C3AED',        // High-contrast Violet
  highlight: '#D97706',     // Highlight
  cyan: '#0891B2',          // Cyan 600
  secondary: '#475569',     // Slate 600
  success: '#059669',       // Emerald 600
  error: '#DC2626',         // Red 600
  warning: '#D97706',       // Amber 600
  dim: '#64748B',           // Slate 500
  border: '#CBD5E1',        // Slate 300
  borderMuted: '#E2E8F0',   // Slate 200
  text: '#0F172A',          // Slate 900
};

function getActivePalette() {
  const activeTheme = config.getTheme();
  return activeTheme === 'light' ? lightPalette : darkPalette;
}

export const theme = {
  get primary() { return getActivePalette().primary; },
  get accent() { return getActivePalette().accent; },
  get highlight() { return getActivePalette().highlight; },
  get cyan() { return getActivePalette().cyan; },
  get secondary() { return getActivePalette().secondary; },
  get success() { return getActivePalette().success; },
  get error() { return getActivePalette().error; },
  get warning() { return getActivePalette().warning; },
  get dim() { return getActivePalette().dim; },
  get border() { return getActivePalette().border; },
  get borderMuted() { return getActivePalette().borderMuted; },
  get text() { return getActivePalette().text; },
};


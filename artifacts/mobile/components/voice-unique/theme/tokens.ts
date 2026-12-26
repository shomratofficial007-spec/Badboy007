/**
 * Badboy Voice — Unique Design Tokens
 * Dark glass + electric accent. No purple clone.
 */

export const colors = {
  void: '#07070A',
  surface: '#0E0E14',
  elevated: '#16161F',
  glass: 'rgba(22, 22, 31, 0.72)',
  border: 'rgba(255,255,255,0.06)',
  borderActive: 'rgba(0, 245, 212, 0.45)',

  text: '#F4F4F5',
  textDim: '#A1A1AA',
  textMute: '#71717A',

  accent: '#00F5D4',       // electric mint
  accentSoft: 'rgba(0, 245, 212, 0.12)',
  accentGlow: 'rgba(0, 245, 212, 0.25)',

  female: '#FF6B9D',
  femaleSoft: 'rgba(255, 107, 157, 0.12)',
  male: '#4CC9F0',
  maleSoft: 'rgba(76, 201, 240, 0.12)',

  danger: '#FF4D6D',
  success: '#00F5D4',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 14,
  lg: 20,
  xl: 28,
  xxl: 40,
} as const;

export const radius = {
  sm: 10,
  md: 16,
  lg: 22,
  pill: 999,
} as const;

export const type = {
  hero: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.4 },
  title: { fontSize: 16, fontWeight: '600' as const, letterSpacing: -0.2 },
  body: { fontSize: 14, fontWeight: '500' as const },
  caption: { fontSize: 12, fontWeight: '400' as const },
  micro: { fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.3 },
} as const;

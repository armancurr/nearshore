/**
 * Central palette (§3.1). THE ONLY place colors are defined.
 *
 * Colors are placeholders; the final look is decided in Phase 8. Scene,
 * gameplay and HUD code must read colors from here (or from shared
 * materials/tint uniforms built from here), never hard-code hex values.
 */
export interface Palette {
  sky: string;
  fog: string;
  fogNear: number;
  fogFar: number;
  sun: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  water: string;
  /** Terrain height gradient, low → high. */
  terrain: { shore: string; low: string; high: string; peak: string };
  foliageTint: string;
  /** Ending-world accents: ash, embers, cracked-ground glow. */
  ash: string;
  ember: string;
  ui: {
    text: string;
    textMuted: string;
    panel: string;
    ok: string;
    warn: string;
    error: string;
  };
}

export const palette: Palette = {
  sky: '#c9b8a6',
  fog: '#c9b8a6',
  fogNear: 40,
  fogFar: 260,
  sun: '#ffd9b0',
  sunIntensity: 2.2,
  hemiSky: '#d8cfc4',
  hemiGround: '#4a4036',
  hemiIntensity: 1.1,
  water: '#3f6f76',
  terrain: { shore: '#c8b48a', low: '#5f7a3e', high: '#4b5a34', peak: '#7a746c' },
  foliageTint: '#5a7d3a',
  ash: '#8d8680',
  ember: '#ff6a2b',
  ui: {
    text: '#f4efe8',
    textMuted: '#c8c0b6',
    panel: 'rgba(20, 18, 16, 0.55)',
    ok: '#8fd18a',
    warn: '#f2c46b',
    error: '#ff7a6b',
  },
};

/** Exposes UI colors as CSS custom properties so stylesheets stay palette-driven. */
export function applyPaletteToCss(p: Palette, root: HTMLElement = document.documentElement): void {
  for (const [key, value] of Object.entries(p.ui)) {
    root.style.setProperty(`--ui-${key}`, value);
  }
}

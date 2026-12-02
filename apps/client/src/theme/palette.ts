/**
 * Central palette (§3.1). THE ONLY place colors are defined.
 *
 * Colors are placeholders; the final look is decided in Phase 8. Scene,
 * gameplay and HUD code must read colors from here (or from shared
 * materials/tint uniforms built from here), never hard-code hex values.
 */

/** One time-of-day look. The sky driver blends between these. */
export interface LightingKey {
  skyTop: string;
  /** Horizon color; fog uses the same color so distance fades into the sky. */
  skyHorizon: string;
  fogNear: number;
  fogFar: number;
  /** Color/intensity of the directional light (the sun by day, the moon by night). */
  light: string;
  lightIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
}

export type LightingKeyName = 'dawn' | 'day' | 'dusk' | 'night' | 'collapse';

export interface Palette {
  lighting: Record<LightingKeyName, LightingKey>;
  sunDisc: string;
  moonDisc: string;
  stars: string;
  water: {
    /** Body color of deep water, and of the shallows over sand. */
    deep: string;
    shallow: string;
    /** Light scattered through backlit wave crests. */
    scatter: string;
    foam: string;
    /** How fast the water turns opaque with depth (per meter of view path). */
    clarity: number;
    /** Fog color/range when the camera is underwater. */
    underwater: string;
    underwaterFar: number;
  };
  /** Terrain colors by height/slope band. */
  /**
   * Multiplied into the photo ground textures (white = as photographed), per
   * terrain layer. `seabed` tints sand below sea level.
   */
  terrain: {
    sand: string;
    grass: string;
    forest: string;
    rock: string;
    trail: string;
    seabed: string;
  };
  /** Multiplied into the nature pack's and rock scans' textures; white keeps them as authored. */
  vegetationTint: {
    foliage: string;
    flowers: string;
    bark: string;
    rock: string;
  };
  /** Procedural grass blades: root → tip gradient, plus a dry variant. */
  grass: {
    root: string;
    mid: string;
    tip: string;
    dryRoot: string;
    dryTip: string;
  };
  /** Ending-world accents: ash, embers, cracked-ground glow. */
  ash: string;
  ember: string;
  ui: {
    text: string;
    textMuted: string;
    panel: string;
    overlay: string;
    crosshair: string;
    ok: string;
    warn: string;
    error: string;
  };
}

export const palette: Palette = {
  lighting: {
    dawn: {
      skyTop: '#6f7d9c',
      skyHorizon: '#e9a982',
      fogNear: 30,
      fogFar: 210,
      light: '#ffb37a',
      lightIntensity: 1.6,
      hemiSky: '#c9a99a',
      hemiGround: '#3e342e',
      hemiIntensity: 0.8,
    },
    day: {
      skyTop: '#8fa9c0',
      skyHorizon: '#d8cbb8',
      fogNear: 50,
      fogFar: 270,
      light: '#fff1dc',
      lightIntensity: 2.6,
      hemiSky: '#dcd5cb',
      hemiGround: '#4a4036',
      hemiIntensity: 1.1,
    },
    dusk: {
      skyTop: '#4d4f72',
      skyHorizon: '#de8460',
      fogNear: 30,
      fogFar: 200,
      light: '#ff8f5a',
      lightIntensity: 1.4,
      hemiSky: '#a98a8a',
      hemiGround: '#352b28',
      hemiIntensity: 0.65,
    },
    night: {
      skyTop: '#070b16',
      skyHorizon: '#1c2638',
      fogNear: 8,
      fogFar: 120,
      light: '#9fb6e0',
      lightIntensity: 0.55,
      hemiSky: '#3a4a66',
      hemiGround: '#141210',
      hemiIntensity: 0.45,
    },
    collapse: {
      skyTop: '#140907',
      skyHorizon: '#5e2616',
      fogNear: 8,
      fogFar: 110,
      light: '#ff9a6a',
      lightIntensity: 0.5,
      hemiSky: '#6a3a2a',
      hemiGround: '#1a0e0a',
      hemiIntensity: 0.45,
    },
  },
  sunDisc: '#fff4e0',
  moonDisc: '#dfe6f2',
  stars: '#e8ecf5',
  water: {
    deep: '#0b3442',
    shallow: '#4f9f93',
    scatter: '#4fbf9f',
    foam: '#eef3ef',
    clarity: 0.2,
    underwater: '#1f4248',
    underwaterFar: 28,
  },
  terrain: {
    sand: '#ffffff',
    grass: '#ffffff',
    forest: '#ffffff',
    rock: '#ffffff',
    trail: '#ffffff',
    seabed: '#8c9a8a',
  },
  vegetationTint: {
    foliage: '#ffffff',
    flowers: '#ffffff',
    bark: '#ffffff',
    rock: '#ffffff',
  },
  grass: {
    root: '#34451c',
    mid: '#5c7c2a',
    tip: '#a6bc5c',
    dryRoot: '#5a5430',
    dryTip: '#c4b474',
  },
  ash: '#8d8680',
  ember: '#ff6a2b',
  ui: {
    text: '#f4efe8',
    textMuted: '#c8c0b6',
    panel: 'rgba(20, 18, 16, 0.55)',
    overlay: 'rgba(14, 12, 10, 0.62)',
    crosshair: 'rgba(244, 239, 232, 0.85)',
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

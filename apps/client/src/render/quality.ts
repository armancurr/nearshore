const PRESETS = {
  low: { pixelRatio: 0.8, shadowSize: 0, anisotropy: 2, antialias: false, grassSpacing: 2.1, lodScale: 0.68, drawScale: 0.75, far: 900, waterSegments: 100, detail: false },
  medium: { pixelRatio: 1.5, shadowSize: 2048, anisotropy: 8, antialias: true, grassSpacing: 1.25, lodScale: 1, drawScale: 0.9, far: 1050, waterSegments: 160, detail: false },
  high: { pixelRatio: 3, shadowSize: 4096, anisotropy: 16, antialias: true, grassSpacing: 1, lodScale: 1.12, drawScale: 1, far: 1200, waterSegments: 224, detail: true },
} as const;

export type GraphicsPreset = keyof typeof PRESETS;
const STORAGE_KEY = 'nearshore.graphics';

export function parseGraphicsPreset(value: string | null): GraphicsPreset | undefined {
  if (value === 'low' || value === 'performance') return 'low';
  if (value === 'medium' || value === 'balanced') return 'medium';
  if (value === 'high' || value === 'ultra') return 'high';
}

export function savedGraphicsPreset(): GraphicsPreset | undefined {
  try {
    return parseGraphicsPreset(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return undefined;
  }
}

export function saveGraphicsPreset(preset: GraphicsPreset): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, preset);
    return true;
  } catch {
    return false;
  }
}

export function graphicsQuality(search: string, saved?: GraphicsPreset) {
  const params = new URLSearchParams(search);
  const name = parseGraphicsPreset(params.get('quality')) ?? saved ?? 'high';
  const scale = Number(params.get('scale') ?? 1);
  return { name, ...PRESETS[name], scale: scale >= 0.5 && scale <= 1 ? scale : 1 };
}

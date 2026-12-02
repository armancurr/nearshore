const PRESETS = {
  performance: { pixelRatio: 1, shadowSize: 1024, anisotropy: 4, antialias: false, grassSpacing: 1.35 },
  balanced: { pixelRatio: 1.5, shadowSize: 2048, anisotropy: 8, antialias: true, grassSpacing: 1 },
  high: { pixelRatio: 2, shadowSize: 3072, anisotropy: 16, antialias: true, grassSpacing: 1 },
} as const;

export function graphicsQuality(search: string) {
  const requested = new URLSearchParams(search).get('quality');
  const name = requested === 'performance' || requested === 'high' ? requested : 'balanced';
  return { name, ...PRESETS[name] };
}

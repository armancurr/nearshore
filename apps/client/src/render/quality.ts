const PRESETS = {
  performance: { pixelRatio: 1, shadowSize: 1024, anisotropy: 4, antialias: false, grassSpacing: 1.35, detail: false },
  balanced: { pixelRatio: 1.5, shadowSize: 2048, anisotropy: 8, antialias: true, grassSpacing: 1, detail: false },
  high: { pixelRatio: 2, shadowSize: 3072, anisotropy: 16, antialias: true, grassSpacing: 1, detail: false },
  ultra: { pixelRatio: 3, shadowSize: 4096, anisotropy: 16, antialias: true, grassSpacing: 1, detail: true },
} as const;

export function graphicsQuality(search: string) {
  const params = new URLSearchParams(search);
  const requested = params.get('quality');
  const name = requested === 'performance' || requested === 'balanced' || requested === 'high' ? requested : 'ultra';
  const scale = Number(params.get('scale') ?? 1);
  return { name, ...PRESETS[name], scale: scale >= 0.5 && scale <= 1 ? scale : 1 };
}

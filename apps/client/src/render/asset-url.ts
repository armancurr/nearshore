declare const __ASSET_PATHS__: Readonly<Record<string, string>>;

/** Development paths stay stable for hot reload. Production paths identify immutable bytes. */
export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}assets/${__ASSET_PATHS__[path] ?? path}`;
}

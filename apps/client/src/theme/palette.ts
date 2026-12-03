/**
 * Central palette (§3.1). THE ONLY place colors are defined.
 *
 * Every world color comes from the swatches chosen for the game (2026-12-02):
 * sky, land and flora (4 colors each); the sea is mixed from them. Colors
 * below are either a swatch or a `mix()` of two swatches, never a free hex.
 *
 * Photo textures (terrain, rock scans, nature-pack foliage) are not tinted
 * but *gradient-mapped*: their brightness detail is remapped onto a
 * dark → mid → light ramp built from the swatches, so a mossy rock keeps its
 * cracks and lichen but comes out in slate and mist, and leaves keep their
 * veins but come out plum and wine.
 *
 * Scene, gameplay and HUD code must read colors from here (or from shared
 * materials/uniforms built from here), never hard-code hex values.
 */

/** The game's swatches. Use these (or mixes of them) for everything in the world. */
export const swatches = {
  /** Sky, clouds, sea, light. */
  sky: {
    abyss: '#0b132b',
    night: '#1c2541',
    dusk: '#3a506b',
    glow: '#5bc0be',
  },
  /** Ground, sand, rock, boulders. */
  land: {
    shadow: '#37353e',
    slate: '#44444e',
    clay: '#715a5a',
    mist: '#d3dad9',
  },
  /** Trees, plants, grass, flowers. */
  flora: {
    bone: '#f3f4f4',
    wine: '#853953',
    plum: '#612d53',
    char: '#2c2c2c',
  },
} as const;

/** Linear blend of two `#rrggbb` colors in sRGB, `t` = 0 → a, 1 → b. */
export function mix(a: string, b: string, t: number): string {
  const pa = Number.parseInt(a.slice(1), 16);
  const pb = Number.parseInt(b.slice(1), 16);
  let out = 0;
  for (const shift of [16, 8, 0]) {
    const ca = (pa >> shift) & 0xff;
    const cb = (pb >> shift) & 0xff;
    out |= Math.round(ca + (cb - ca) * t) << shift;
  }
  return `#${out.toString(16).padStart(6, '0')}`;
}

/** Gradient map: a texture's darkest detail → `dark`, average → `mid`, brightest → `light`. */
export interface Ramp {
  dark: string;
  mid: string;
  light: string;
}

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
  /** Sunlit tops and shaded bellies of the clouds. */
  cloudLit: string;
  cloudShade: string;
}

export type LightingKeyName = 'dawn' | 'day' | 'dusk' | 'night' | 'collapse' | 'storm';

/** Which ramp a nature-pack or rock-scan material is recolored with. */
export type VegetationLook =
  | 'foliage'
  | 'oak'
  | 'ash'
  | 'aspen'
  | 'blossom'
  | 'conifer'
  | 'undergrowth'
  | 'flowers'
  | 'bark'
  | 'deadwood'
  | 'rock';

export interface Palette {
  lighting: Record<LightingKeyName, LightingKey>;
  sunDisc: string;
  moonDisc: string;
  stars: string;
  /** Cloud cover: 0 = clear, 1 = overcast. */
  cloudCover: number;
  /** Weather (Phase 9): rain streaks, lightning, and the color fog banks fade to. */
  weather: {
    rain: string;
    bolt: string;
    /** What the sky and hemisphere light jump toward in a lightning flash. */
    flash: string;
    fog: string;
  };
  water: {
    /** Body color of deep water, and of the shallows over sand. */
    deep: string;
    shallow: string;
    /** Light scattered through backlit wave crests. */
    scatter: string;
    /** The sky reflection is recolored toward this, so the sea keeps its own color at a glance. */
    reflectionTint: string;
    /** 0 = mirror the sky as is, 1 = reflection fully in `reflectionTint`. */
    reflectionTintStrength: number;
    /** How much of the fog the sea takes (the land takes all of it). */
    fogAmount: number;
    foam: string;
    /** How fast the water turns opaque with depth (per meter of view path). */
    clarity: number;
    /** Fog color/range when the camera is underwater. */
    underwater: string;
    underwaterFar: number;
  };
  /** Gradient maps for the photo ground textures, per terrain layer; `seabed` tints ground below sea level. */
  terrain: {
    sand: Ramp;
    grass: Ramp;
    forest: Ramp;
    rock: Ramp;
    trail: Ramp;
    seabed: string;
  };
  /** Gradient maps for the nature pack's and rock scans' textures. */
  vegetation: Record<VegetationLook, Ramp>;
  /** Procedural grass blades: root → tip gradient, plus a dry variant. */
  grass: {
    root: string;
    mid: string;
    tip: string;
    dryRoot: string;
    dryTip: string;
  };
  /** Item props (pickups and the held item). */
  items: {
    /** Gradient map for a scanned prop's textures, by item id. */
    ramps: Record<string, Ramp>;
    /** Ramp for items not listed in `ramps`. */
    fallback: Ramp;
    /** Procedural props: battery case, its label band and terminals, wire spool. */
    batteryCase: string;
    batteryLabel: string;
    terminalPositive: string;
    terminalNegative: string;
    wire: string;
    spool: string;
    /** Glow on the item under the crosshair. */
    highlight: string;
    /** Key light for inventory icons. */
    iconLight: string;
    iconAmbient: string;
  };
  /** Escape sites (grey-box blockouts until the final art pass). */
  station: {
    concrete: string;
    steel: string;
    hull: string;
    hullAccent: string;
    engine: string;
    hutWall: string;
    hutRoof: string;
    console: string;
    /** Emissive console screens: broken faults, all fixed. */
    screen: string;
    screenFixed: string;
    /** The control hut's ceiling lamp. */
    lamp: string;
    /** Repair-spot status lamp over a broken fault (a fixed one uses `screenFixed`). */
    faultLamp: string;
    /** Rocket exhaust: the flame core, its outer glow, and the launch smoke. */
    flameCore: string;
    flame: string;
    smoke: string;
    /** White steam (the pod's launch). */
    steam: string;
    /** Weathered timber: boardwalks, the canopy lab, the balloon basket. */
    wood: string;
    /** Rusted steel: the wreck, old fittings. */
    rust: string;
    /** Painted ship hull. */
    hullPaint: string;
    /** Balloon envelope fabric and its stripes. */
    canvas: string;
    canvasStripe: string;
    /** Woven basket. */
    wicker: string;
    /** The dark inside of a shaft or hold. */
    pit: string;
    /** Steel cable: guy wires, tethers. */
    cable: string;
    /** Aviation warning light on top of a mast. */
    aviation: string;
    /** Gradient maps for site dressing scans (barrels, crates, generator), by model name. */
    decor: Record<string, Ramp>;
  };
  /** The Nearshore, the rescue ship in the sky (§2). */
  nearshore: {
    hull: string;
    plating: string;
    dark: string;
    accent: string;
    /** Engine glow, lit windows and the docking bay. */
    engine: string;
    windows: string;
    bay: string;
    /** Navigation lights: port, starboard, strobe. */
    port: string;
    starboard: string;
    strobe: string;
  };
  /** Other players (grey-box capsules until the character art pass): a body color per seat, the visor. */
  avatars: {
    bodies: string[];
    visor: string;
  };
  rider: {
    skin: string;
    hair: string;
    shirt: string;
    shorts: string;
    scarf: string;
    sandals: string;
  };
  boatFittings: { rail: string; rubber: string; rope: string };
  /** Per-leaf tint variation on tree foliage: cool and warm ends (near white: they multiply the ramp). */
  foliageTints: readonly [string, string];
  shoreBird: string;
  /** The map (M): sea by depth, land by height, trails, markers. */
  map: {
    deep: string;
    shallow: string;
    sand: string;
    low: string;
    high: string;
    peak: string;
    trail: string;
    coast: string;
    site: string;
    player: string;
    /** The Nearshore's route and the ship on it. */
    route: string;
    ship: string;
    label: string;
    labelShadow: string;
  };
  /** Ending-world accents: ash, embers, cracked-ground glow. */
  ash: string;
  ember: string;
  ui: {
    text: string;
    textMuted: string;
    panel: string;
    overlay: string;
    /** Behind everything before the world has drawn (loading screen, page background). */
    backdrop: string;
    crosshair: string;
    /** Inventory slot background, its border, and the selected slot's border. */
    slot: string;
    slotBorder: string;
    slotSelected: string;
    /** Inspect panel: a broken fault's marker, a part you're carrying. */
    fault: string;
    have: string;
    ok: string;
    warn: string;
    error: string;
  };
}

const { sky, land, flora } = swatches;

/**
 * The ocean, mixed from the sky it mirrors rather than a blue of its own: a
 * dark petrol slate with a breath of plum out deep, a muted glacial teal over
 * the sand, and the sky's own teal on the reflections.
 */
const sea = {
  ink: mix(mix(mix(sky.abyss, sky.dusk, 0.35), sky.glow, 0.12), flora.plum, 0.08),
  shoal: mix(mix(sky.dusk, sky.glow, 0.55), land.slate, 0.2),
  sheen: mix(sky.dusk, sky.glow, 0.35),
};

export const palette: Palette = {
  lighting: {
    dawn: {
      skyTop: sky.night,
      skyHorizon: mix(sky.glow, sky.dusk, 0.3),
      fogNear: 60,
      fogFar: 720,
      light: mix(flora.bone, sky.glow, 0.45),
      lightIntensity: 1.6,
      hemiSky: mix(sky.glow, sky.dusk, 0.5),
      hemiGround: land.shadow,
      hemiIntensity: 0.8,
      cloudLit: mix(sky.glow, flora.bone, 0.35),
      cloudShade: sky.dusk,
    },
    day: {
      skyTop: mix(sky.dusk, sky.night, 0.35),
      skyHorizon: sky.glow,
      fogNear: 90,
      fogFar: 1000,
      light: mix(flora.bone, sky.glow, 0.15),
      lightIntensity: 2.6,
      hemiSky: mix(sky.glow, sky.dusk, 0.3),
      hemiGround: land.shadow,
      hemiIntensity: 1.1,
      cloudLit: mix(sky.glow, flora.bone, 0.55),
      cloudShade: mix(sky.dusk, sky.glow, 0.3),
    },
    dusk: {
      skyTop: sky.abyss,
      skyHorizon: mix(sky.dusk, sky.glow, 0.45),
      fogNear: 45,
      fogFar: 560,
      light: sky.glow,
      lightIntensity: 1.3,
      hemiSky: sky.dusk,
      hemiGround: sky.abyss,
      hemiIntensity: 0.65,
      cloudLit: mix(sky.glow, flora.wine, 0.35),
      cloudShade: sky.night,
    },
    night: {
      skyTop: sky.abyss,
      skyHorizon: sky.night,
      fogNear: 10,
      fogFar: 240,
      light: mix(sky.dusk, sky.glow, 0.5),
      lightIntensity: 0.55,
      hemiSky: sky.dusk,
      hemiGround: sky.abyss,
      hemiIntensity: 0.45,
      cloudLit: mix(sky.dusk, sky.night, 0.4),
      cloudShade: sky.abyss,
    },
    collapse: {
      skyTop: sky.abyss,
      skyHorizon: mix(flora.wine, sky.abyss, 0.3),
      fogNear: 8,
      fogFar: 180,
      light: mix(flora.wine, flora.bone, 0.35),
      lightIntensity: 0.5,
      hemiSky: flora.plum,
      hemiGround: sky.abyss,
      hemiIntensity: 0.45,
      cloudLit: flora.wine,
      cloudShade: sky.abyss,
    },
    /** Heavy overcast: the day key darkened under storm cloud (blended in by the weather). */
    storm: {
      skyTop: mix(sky.dusk, land.slate, 0.5),
      skyHorizon: mix(sky.dusk, land.mist, 0.3),
      fogNear: 20,
      fogFar: 480,
      light: mix(land.mist, sky.dusk, 0.3),
      lightIntensity: 0.9,
      hemiSky: mix(sky.dusk, land.mist, 0.4),
      hemiGround: land.slate,
      hemiIntensity: 1.05,
      cloudLit: mix(land.slate, land.mist, 0.35),
      cloudShade: mix(sky.night, land.shadow, 0.5),
    },
  },
  weather: {
    rain: mix(land.mist, sky.glow, 0.25),
    bolt: flora.bone,
    flash: mix(flora.bone, sky.glow, 0.35),
    fog: mix(land.mist, sky.dusk, 0.45),
  },
  sunDisc: flora.bone,
  moonDisc: land.mist,
  stars: mix(flora.bone, sky.glow, 0.25),
  cloudCover: 0.45,
  water: {
    deep: sea.ink,
    shallow: sea.shoal,
    scatter: mix(sky.glow, flora.bone, 0.2),
    reflectionTint: sea.sheen,
    reflectionTintStrength: 0.22,
    fogAmount: 0.78,
    foam: flora.bone,
    clarity: 0.17,
    underwater: mix(sea.ink, sky.abyss, 0.3),
    underwaterFar: 28,
  },
  terrain: {
    sand: { dark: land.clay, mid: mix(land.clay, land.mist, 0.55), light: land.mist },
    // Ground under the grass field: close to the blades' roots, so the sward reads as one.
    grass: { dark: mix(land.shadow, flora.plum, 0.2), mid: mix(land.slate, flora.plum, 0.22), light: mix(land.clay, flora.wine, 0.15) },
    forest: { dark: land.shadow, mid: land.clay, light: mix(land.clay, land.mist, 0.35) },
    rock: { dark: land.shadow, mid: mix(land.slate, land.clay, 0.4), light: mix(land.slate, land.mist, 0.7) },
    trail: { dark: land.slate, mid: mix(land.clay, land.mist, 0.4), light: land.mist },
    seabed: mix(land.slate, sea.ink, 0.5),
  },
  vegetation: {
    foliage: { dark: flora.plum, mid: flora.wine, light: mix(flora.wine, flora.bone, 0.35) },
    // Tree species: variations on the foliage ramp, darker (ash) and lighter (aspen).
    oak: { dark: flora.plum, mid: flora.wine, light: mix(flora.wine, flora.bone, 0.35) },
    ash: { dark: mix(flora.plum, flora.char, 0.25), mid: mix(flora.wine, flora.plum, 0.35), light: mix(flora.wine, flora.bone, 0.25) },
    aspen: { dark: mix(flora.plum, flora.wine, 0.4), mid: mix(flora.wine, flora.bone, 0.15), light: mix(flora.wine, flora.bone, 0.5) },
    blossom: { dark: flora.plum, mid: flora.wine, light: flora.bone },
    conifer: { dark: flora.char, mid: flora.plum, light: flora.wine },
    undergrowth: { dark: flora.plum, mid: flora.wine, light: mix(flora.wine, flora.bone, 0.3) },
    flowers: { dark: flora.wine, mid: mix(flora.wine, flora.bone, 0.5), light: flora.bone },
    bark: { dark: flora.char, mid: mix(flora.char, flora.plum, 0.45), light: mix(flora.plum, flora.bone, 0.25) },
    deadwood: { dark: flora.char, mid: mix(flora.char, flora.bone, 0.45), light: flora.bone },
    rock: { dark: land.shadow, mid: mix(land.slate, land.mist, 0.25), light: mix(land.slate, land.mist, 0.7) },
  },
  grass: {
    root: mix(flora.plum, flora.wine, 0.4),
    mid: mix(flora.wine, flora.bone, 0.2),
    tip: mix(flora.wine, flora.bone, 0.55),
    dryRoot: mix(flora.plum, land.clay, 0.5),
    dryTip: mix(mix(flora.bone, flora.wine, 0.4), land.clay, 0.3),
  },
  items: {
    ramps: {
      fuel_can: { dark: flora.char, mid: flora.wine, light: mix(flora.wine, flora.bone, 0.55) },
      gas_canister: { dark: sky.night, mid: sky.dusk, light: mix(sky.glow, flora.bone, 0.3) },
      circuit_board: { dark: sky.abyss, mid: mix(sky.dusk, sky.glow, 0.5), light: flora.bone },
      flashlight: { dark: flora.char, mid: land.clay, light: land.mist },
      crowbar: { dark: flora.char, mid: mix(flora.wine, flora.plum, 0.4), light: mix(flora.wine, flora.bone, 0.45) },
    },
    /** Bare steel. */
    fallback: { dark: land.slate, mid: mix(land.slate, land.mist, 0.55), light: flora.bone },
    batteryCase: mix(flora.char, land.slate, 0.4),
    batteryLabel: sky.glow,
    terminalPositive: flora.wine,
    terminalNegative: flora.char,
    wire: mix(land.clay, flora.wine, 0.5),
    spool: mix(land.clay, land.mist, 0.35),
    highlight: mix(sky.glow, flora.bone, 0.4),
    iconLight: flora.bone,
    iconAmbient: mix(sky.dusk, land.mist, 0.5),
  },
  station: {
    concrete: mix(land.slate, land.mist, 0.55),
    steel: mix(land.shadow, land.slate, 0.5),
    hull: flora.bone,
    hullAccent: flora.wine,
    engine: flora.char,
    hutWall: mix(land.clay, land.mist, 0.45),
    hutRoof: land.shadow,
    console: mix(land.slate, land.mist, 0.4),
    screen: flora.wine,
    screenFixed: sky.glow,
    lamp: mix(flora.bone, sky.glow, 0.2),
    faultLamp: mix(flora.wine, flora.bone, 0.2),
    flameCore: mix(flora.bone, sky.glow, 0.15),
    flame: mix(flora.wine, flora.bone, 0.45),
    smoke: mix(land.mist, land.slate, 0.25),
    steam: mix(land.mist, flora.bone, 0.6),
    wood: mix(land.clay, land.shadow, 0.4),
    rust: mix(flora.wine, land.clay, 0.6),
    hullPaint: mix(sky.dusk, land.slate, 0.55),
    canvas: mix(flora.bone, land.mist, 0.35),
    canvasStripe: flora.wine,
    wicker: mix(land.clay, flora.bone, 0.3),
    pit: mix(flora.char, sky.abyss, 0.5),
    cable: land.shadow,
    aviation: mix(flora.wine, flora.bone, 0.15),
    decor: {
      Barrel_01: { dark: flora.char, mid: mix(flora.plum, land.slate, 0.5), light: land.mist },
      portable_generator: { dark: flora.char, mid: mix(sky.dusk, land.slate, 0.4), light: land.mist },
      wooden_crate_02: { dark: land.shadow, mid: land.clay, light: mix(land.clay, land.mist, 0.6) },
      old_military_crate: { dark: land.shadow, mid: mix(land.slate, land.clay, 0.5), light: land.mist },
    },
  },
  nearshore: {
    hull: mix(flora.bone, land.mist, 0.5),
    plating: mix(land.mist, land.slate, 0.35),
    dark: mix(land.shadow, sky.night, 0.4),
    accent: flora.wine,
    engine: mix(sky.glow, flora.bone, 0.35),
    windows: mix(flora.bone, sky.glow, 0.25),
    bay: mix(sky.glow, flora.bone, 0.5),
    port: mix(flora.wine, flora.bone, 0.2),
    starboard: sky.glow,
    strobe: flora.bone,
  },
  avatars: {
    bodies: [
      sky.glow,
      flora.wine,
      land.mist,
      sky.dusk,
      land.clay,
      mix(flora.wine, flora.bone, 0.5),
      mix(sky.glow, flora.bone, 0.5),
      flora.plum,
    ],
    visor: flora.char,
  },
  rider: {
    skin: '#a06947',
    hair: '#2b211a',
    shirt: '#c9af78',
    shorts: '#565d42',
    scarf: '#8b4d3a',
    sandals: '#4f3b2c',
  },
  boatFittings: { rail: '#8b938d', rubber: '#333633', rope: '#a28d60' },
  foliageTints: [mix(flora.bone, sky.glow, 0.3), mix(flora.bone, flora.wine, 0.15)],
  shoreBird: '#34353c',
  map: {
    deep: mix(sea.ink, sky.abyss, 0.4),
    shallow: mix(sea.shoal, sea.ink, 0.35),
    sand: mix(land.mist, land.clay, 0.25),
    low: mix(land.clay, flora.plum, 0.35),
    high: land.slate,
    peak: mix(land.mist, land.slate, 0.3),
    trail: mix(flora.bone, land.clay, 0.25),
    coast: flora.bone,
    site: sky.glow,
    player: flora.bone,
    route: mix(flora.wine, flora.bone, 0.35),
    ship: mix(flora.wine, flora.bone, 0.15),
    label: flora.bone,
    labelShadow: sky.abyss,
  },
  ash: '#8d8680',
  ember: '#ff6a2b',
  ui: {
    text: '#f4efe8',
    textMuted: '#c8c0b6',
    panel: 'rgba(20, 18, 16, 0.55)',
    overlay: 'rgba(14, 12, 10, 0.62)',
    backdrop: sky.abyss,
    crosshair: 'rgba(244, 239, 232, 0.85)',
    slot: 'rgba(20, 18, 16, 0.45)',
    slotBorder: 'rgba(244, 239, 232, 0.18)',
    slotSelected: 'rgba(244, 239, 232, 0.9)',
    fault: '#ff7a6b',
    have: '#8fd18a',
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

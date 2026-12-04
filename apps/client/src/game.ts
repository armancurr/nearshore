import * as THREE from 'three';
import { content } from '@nearshore/content';
import { MATCH_DURATION_MS } from '@nearshore/shared';
import {
  createMatchWorld,
  ESCAPES_PER_MATCH,
  WORLD_FEATURES,
  type WorldFeatures,
  CRATE_OPENER,
  PLACE_KINDS,
  distributeLoot,
  guaranteedLoot,
  rollFaults,
  nearshoreAt,
  nearshoreOrbit,
  formatClock,
  generateArchipelago,
  CHARACTER_STEP,
  PLAYER_MOVEMENT,
  remainingFaults,
  SEA_LEVEL,
  skyStateAt,
  boatSpeedScale,
  lightningBetween,
  lightningHolds,
  swellScale,
  weatherAt,
  weatherForecast,
  weatherName,
  type Forecast,
  type WeatherState,
  spawnFor,
  type MatchOutcome,
} from '@nearshore/sim';
import { InputManager } from './input/input.ts';
import { PlayerController } from './player/controller.ts';
import { INTERPOLATION_DELAY_MS, joinMatch, type NetGame } from './net/net-game.ts';
import { matchSocketUrl } from './net/session.ts';
import { createAvatars } from './world/avatars.ts';
import { Character, loadCharacterModels } from './world/characters.ts';
import { createCompanion } from './world/companion.ts';
import type { Hud } from './hud/hud.ts';
import type { GraphicsSettings } from './hud/graphics-settings.ts';
import { palette } from './theme/palette.ts';
import { createSky } from './world/sky.ts';
import { createTerrainMaterial, createTerrainMesh, loadTerrainTextures } from './world/terrain.ts';
import { createGrassField } from './world/grass-field.ts';
import { createGroundAtlas } from './world/ground-atlas.ts';
import { buildVegetation, loadNatureModels, PLANTS_URL, ROCKS_URL, TREES_URL, ULTRA_ROCKS_URL } from './world/vegetation.ts';
import { createWater, swellHeight } from './world/water.ts';
import { createFootprints } from './world/footprints.ts';
import { createShoreBirds } from './world/shore-birds.ts';
import { loadSoloArchipelago } from './world/world-cache.ts';
import { GROUND_DETAIL_LAYER } from './render/layers.ts';
import { createPiers, loadMarinaModels } from './world/marina.ts';
import { createVehicles, VEHICLE_KINDS, type Vehicle } from './world/vehicles.ts';
import { loadHorseModel } from './world/horses.ts';
import { warmUp } from './render/warmup.ts';
import { createFrameMetrics } from './render/frame-metrics.ts';
import { benchmarkView } from './render/benchmark-view.ts';
import type { Interactable } from './player/interact.ts';
import { loadItemModels, renderItemIcons } from './world/props.ts';
import { createWorldItemsView } from './world/world-items.ts';
import { createViewmodel } from './player/viewmodel.ts';
import { createScavenging } from './player/scavenge.ts';
import { createInteraction } from './player/interact.ts';
import { createEscapes } from './escape/escapes.ts';
import { createMap } from './hud/map.ts';
import { createNearshoreShip } from './world/nearshore-ship.ts';
import { createPlaces } from './world/places.ts';
import { createScanMaterials, createShore } from './world/scans.ts';
import { createWeatherView } from './world/weather.ts';

/** Fixed movement step (the render loop interpolates between steps); one input each. */
const STEP = CHARACTER_STEP;
const MAX_FRAME = 0.1;
/** How long to watch the rocket climb before the win screen, seconds. */
const LIFTOFF_WATCH = 7;
/** Then the docking shot at the Nearshore, before the end screen. */
const DOCK_WATCH = 6.5;
/** Debug time scales, cycled with [ and ]. */
const TIME_SCALES = [1, 5, 20, 60] as const;
/** Over-the-shoulder camera (V): pivot height above the feet, distance back, offset right, pitch limits. */
const SHOULDER = { height: 1.55, distance: 3.4, side: 0.55, minPitch: -1.1, maxPitch: 0.75 };
/** Height of a vehicle's aim points above its origin: the deck, the seat, a horse's barrel. */
const aimHeightOf = (v: Vehicle) => (v.kind === 'boat' ? 1.2 : v.kind === 'horse' ? 1.1 : 0.7);
/** Chase camera while driving: pitch limits (distance and height are per vehicle, world/vehicles.ts). */
const CHASE = { minPitch: -0.85, maxPitch: 0.2 } as const;
/** Seconds without mouse/stick look before the chase camera swings back behind the vehicle. */
const CHASE_RECENTER_DELAY = 1.2;
/**
 * Title screen: the camera circles the main island from above until the first
 * start. Distance and height from the island's middle (m), seconds per turn.
 */
const TITLE_ORBIT = { radius: 640, height: 340, lookHeight: 70, period: 180 } as const;
/** Then it flies down into the player's eyes over this many seconds. */
const TITLE_DESCENT = 1.6;
/** The title view is lit as at this match minute (morning sun), easing back to the real clock on the way down. */
const TITLE_SKY_MINUTE = 3;
/** Benchmark views are lit as at match minute 3, like the title view. */
const BENCHMARK_SKY_MS = 180_000;

export interface GameOptions {
  seed: number;
  /** Match minute to start at (debug: jump straight to dusk or night). */
  startMinute: number;
  /** Join this named match on the server instead of playing solo (dev, until matchmaking). */
  match: string | null;
  /** Display name online. */
  name: string;
  serverUrl: string;
  /** Dev: which escapes to place (`?escapes=radio_mast,silo` or `all`), instead of the seeded pick. Solo only. */
  escapes: readonly string[] | 'all' | null;
}

/** Reads `?seed=`, `?t=` (start minute), `?match=`, `?name=` and `?escapes=` from the URL. */
export function optionsFromUrl(serverUrl: string, search = window.location.search): GameOptions {
  const params = new URLSearchParams(search);
  const seed = Number.parseInt(params.get('seed') ?? '', 10);
  const minute = Number.parseFloat(params.get('t') ?? '');
  const match = params.get('match');
  return {
    seed: Number.isFinite(seed) ? seed >>> 0 : 1,
    startMinute: Number.isFinite(minute) ? Math.min(30, Math.max(0, minute)) : 0,
    match: match && /^[\w-]{1,64}$/.test(match) ? match : null,
    name: params.get('name')?.slice(0, 24) || 'Stranger',
    serverUrl,
    escapes: params.get('escapes') === 'all' ? 'all' : (params.get('escapes')?.split(',').filter(Boolean) ?? null),
  };
}

/** A clear-sky version of `w` for the title view, back to `w` itself as `t` goes 0 → 1. */
function titleWeather(w: WeatherState, t: number): WeatherState {
  if (t >= 1) return w;
  const k = THREE.MathUtils.smootherstep(t, 0, 1);
  const clear = { cloud: Math.min(w.cloud, 0.3), rain: 0, fog: 0, storm: 0 };
  return {
    cloud: THREE.MathUtils.lerp(clear.cloud, w.cloud, k),
    rain: THREE.MathUtils.lerp(clear.rain, w.rain, k),
    fog: THREE.MathUtils.lerp(clear.fog, w.fog, k),
    storm: THREE.MathUtils.lerp(clear.storm, w.storm, k),
  };
}

/** URL for another match: a new island, or the same seed again. */
function matchUrl(seed: number): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('match');
  url.searchParams.set('seed', String(seed));
  url.searchParams.delete('t');
  return url.toString();
}

/**
 * A match: one island, a first-person controller, the 30-minute clock driving
 * day and night, scavenging, and the Summit Space Station to repair and
 * launch. Escape before 30:00 to win. Solo by default; with `?match=` the
 * server owns movement and the clock (Phase 4), while items and the escape
 * are still local to each player for now.
 */
export async function startGame(canvas: HTMLCanvasElement, hud: Hud, options: GameOptions, graphics: GraphicsSettings) {
  let net: NetGame | null = null;
  if (options.match) {
    hud.setLoading(`Joining match “${options.match}”`);
    net = await joinMatch(matchSocketUrl(options.serverUrl, options.match), options.name, (text, warn) => hud.setNet(text, warn));
  }
  const seed = net ? net.first.seed : options.seed;

  hud.setLoading('Generating islands');
  const archipelago = net ? generateArchipelago(seed) : await loadSoloArchipelago(seed);
  const forced = net ? null : options.escapes;
  const escapeRules = forced === null || forced === 'all' ? content.escapes : content.escapes.filter((e) => forced.includes(e.id));
  // `?escapes=` brings escapes back for a play-test even while they're switched off.
  const features: WorldFeatures = forced === null ? WORLD_FEATURES : { ...WORLD_FEATURES, escapes: true };
  const world = forced === null
    ? createMatchWorld(archipelago, content.vegetationSets, content.escapes, ESCAPES_PER_MATCH, features)
    : createMatchWorld(archipelago, content.vegetationSets, escapeRules, escapeRules.length, features);
  const mainIsland = archipelago.islands[0]!.terrain;
  const spawn = spawnFor(world.spawns, seed, net?.seat ?? 0);

  const { quality } = graphics;
  const params = new URLSearchParams(window.location.search);
  const benchmark = import.meta.env.DEV && !net ? benchmarkView(params.get('benchmark')) : null;
  if (benchmark || params.get('stats') === '1') {
    hud.toggleDebug();
    hud.setDebug('Sampling frame timings…');
  }
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance' });
  const anisotropy = Math.min(quality.anisotropy, renderer.capabilities.getMaxAnisotropy());
  const frameMetrics = createFrameMetrics(renderer.getContext());
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = quality.shadowSize > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Two passes per frame (world + held item): reset the stats once per frame ourselves.
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, 0.1, quality.far);
  camera.layers.enable(GROUND_DETAIL_LAYER);

  const sky = createSky(scene, palette, quality.detail, quality.far);
  if (renderer.shadowMap.enabled) {
    sky.light.shadow.mapSize.setScalar(Math.min(quality.shadowSize, renderer.capabilities.maxTextureSize));
  }
  const orbit = nearshoreOrbit(archipelago);
  const ship = features.nearshore ? createNearshoreShip(scene, palette) : null;
  // Weather (Phase 9): the seeded forecast, and the rain and lightning drawn from it.
  const seededForecast = weatherForecast(seed);
  /** The forecast in play: the seeded one, or a fixed sky set from the dev console. */
  let forecast: Forecast = seededForecast;
  const weatherView = createWeatherView(scene, palette, (x, z) => archipelago.heightAt(x, z));
  let lastWeatherMs = 0;
  const groundAtlas = createGroundAtlas(archipelago, world.clearings);
  const water = createWater(groundAtlas, palette, quality.detail, quality.waterSegments);
  scene.add(water.mesh);
  const grass = createGrassField(groundAtlas, palette, quality.grassSpacing, quality.detail);
  grass.group.traverse((object) => object.layers.set(GROUND_DETAIL_LAYER));
  scene.add(grass.group);
  const footprints = createFootprints(archipelago, palette);
  footprints.mesh.layers.set(GROUND_DETAIL_LAYER);
  scene.add(footprints.mesh);
  const shoreBirds = createShoreBirds(seed, spawn, palette);
  scene.add(shoreBirds.group);

  hud.setLoading('Loading the world');
  const [terrainTextures, plantModels, rockModels, treeModels, itemModels, marinaModels, characterModels, horseModel] = await Promise.all([
    loadTerrainTextures(anisotropy, quality.detail),
    loadNatureModels(PLANTS_URL, anisotropy),
    loadNatureModels(quality.detail ? ULTRA_ROCKS_URL : ROCKS_URL, anisotropy),
    loadNatureModels(TREES_URL, anisotropy),
    loadItemModels(content.items, palette, anisotropy),
    loadMarinaModels(anisotropy),
    loadCharacterModels(anisotropy),
    world.horses.length > 0 ? loadHorseModel(anisotropy) : Promise.resolve(null),
  ]);
  const terrainSurface = createTerrainMaterial(terrainTextures, palette, quality.detail);
  const { lodScale, drawScale } = quality;
  for (const island of archipelago.islands) scene.add(createTerrainMesh(island.terrain, terrainSurface.material, lodScale));

  const models = new Map([...plantModels, ...rockModels, ...treeModels]);
  const vegetation = archipelago.islands.map((island) => {
    const set = content.vegetationSets.find((s) => s.id === island.vegetation);
    if (!set) throw new Error(`vegetation set "${island.vegetation}" missing from content`);
    const v = buildVegetation(island.terrain, set, models, palette, {
      clearings: world.clearings,
      lodScale,
      drawScale,
      reflections: quality.detail,
      shadowScale: quality.detail ? 1.3 : renderer.shadowMap.enabled ? 1 : 0,
    });
    scene.add(v.group);
    return v;
  });
  const plantCount = vegetation.reduce((n, v) => n + v.instanceCount, 0);
  scene.add(createPiers(world.marinas, marinaModels));
  const scans = createScanMaterials(palette);
  const placesView = createPlaces(world.places, palette, itemModels, rockModels, scans);
  scene.add(createShore(world.shore, rockModels, scans));
  scene.add(placesView.group);
  const vehicles = createVehicles(world.marinas, marinaModels, archipelago, palette, features, world.horses, horseModel);
  scene.add(vehicles.group);
  const avatars = createAvatars(characterModels);
  scene.add(avatars.group);
  // Your own body: seen over the shoulder (V) and on horseback; first person hides it.
  const me = new Character(characterModels[(net?.seat ?? 0) % characterModels.length]!);
  me.root.visible = false;
  scene.add(me.root);
  // Solo: player 2 walks the path by your spawn (online the other players are real).
  const companion = net ? null : createCompanion(characterModels[1 % characterModels.length]!, archipelago, spawn);
  if (companion) scene.add(companion.root);

  const icons = renderItemIcons(itemModels, content.items, palette);
  const worldItems = createWorldItemsView(archipelago, itemModels);
  scene.add(worldItems.group);
  const viewmodel = createViewmodel(itemModels);
  // Loot (§Phase 8): what this match's escapes need is always out there somewhere, the rest is rolled per spot.
  const repairs = world.sites.flatMap((site) => {
    const def = content.escapes.find((e) => e.id === site.escape);
    if (!def) return [];
    const picked = new Set(rollFaults(def, seed));
    return def.faults.filter((f) => picked.has(f.id)).map((f) => f.repair);
  });
  const lootSpots = world.places.flatMap((p) => p.loot);
  const tools = new Set([CRATE_OPENER, ...repairs.flatMap((r) => (r.tool ? [r.tool] : []))]);
  const lootContents = distributeLoot(lootSpots, content.lootTables, guaranteedLoot(repairs), seed, tools);
  const scavenging = createScavenging({
    spots: lootSpots,
    contents: lootContents,
    ground: archipelago,
    items: content.items,
    view: worldItems,
    viewmodel,
    hud,
    icons,
  });
  const escapes = createEscapes({
    layouts: world.sites,
    defs: content.escapes,
    items: content.items,
    hud,
    icons,
    inventory: { get: () => scavenging.inventory, set: (inv) => scavenging.setInventory(inv) },
    matchSeed: seed,
    scene,
    palette,
    props: itemModels,
    ground: archipelago,
    islandName: (i) => archipelago.islands[i]?.name ?? 'an island',
    held: (ms) => lightningHolds(forecast, ms),
  });
  const interaction = createInteraction(hud);
  const map = createMap(archipelago, palette);
  map.setMarkers([
    ...escapes.markers(),
    ...world.marinas.map(({ layout }) => ({ x: layout.end.x, z: layout.end.z, label: 'Pier', kind: 'marina' as const })),
  ]);

  // Spawn on a beach trailhead, facing up the trail (online: wherever the server has us).
  const player = new PlayerController(world.collision, spawn, spawn.yaw);
  const resume = net?.spawnState();
  if (resume) {
    player.reconcile(resume.state, []);
    player.yaw = resume.yaw;
  }

  const input = new InputManager(canvas);
  graphics.onOpen(() => input.release());
  /** Set once the match is decided; the loop keeps rendering the world behind the result screen. */
  let ended: MatchOutcome | null = null;
  /**
   * False on the title screen (the aerial orbit, solo clock stopped) until the
   * first click or gamepad button; then the camera flies down to the player.
   */
  let started = false;
  /** Seconds since the start, for the descent from the title view. */
  let sinceStart = 0;
  /** Set once the world is warmed up: clicks during loading don't start the match. */
  let ready = false;
  const overlay = document.getElementById('overlay')!;
  const requestPlay = () => {
    if (ready && !ended && !benchmark) void input.requestPointerLock();
  };
  canvas.addEventListener('click', requestPlay);
  overlay.addEventListener('click', requestPlay);
  input.onActiveChange((active) => {
    started ||= active;
    if (active) graphics.markPlayed();
    if (!ended && !benchmark) hud.setPlaying(active, started);
  });

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w === 0 || h === 0) return;
    // Keep Ultra within a 12 MP framebuffer even on large 5K/6K displays.
    const bufferCap = Math.sqrt(12_000_000 / (w * h));
    const pixelRatio = Math.min(window.devicePixelRatio, quality.pixelRatio, bufferCap) * quality.scale;
    renderer.setDrawingBufferSize(w, h, pixelRatio);
    water.resize(w, h, pixelRatio, renderer.capabilities.maxTextureSize);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    viewmodel.resize(w / h);
  };
  window.addEventListener('resize', resize);
  resize();

  /** Match clock: local solo; online it's the server's (§7.4 clock sync). */
  const serverElapsed = () => (net ? Math.min(Math.max(net.session.serverNow() - net.first.startedAt, 0), MATCH_DURATION_MS) : 0);
  let elapsedMs = net ? serverElapsed() : options.startMinute * 60_000;

  if (import.meta.env.DEV) {
    // Dev console helpers: nearshore.teleport(x, z), nearshore.setMinute(12), …
    Object.assign(window, {
      nearshore: {
        archipelago,
        terrain: mainIsland,
        player,
        scene,
        renderer,
        /** The view camera (nearshore.camera() is the dev camera helper). */
        view: camera,
        teleport: (x: number, z: number, yaw = player.yaw, pitch = 0) => {
          player.teleport({ x, y: Math.max(archipelago.heightAt(x, z), 0), z });
          player.yaw = yaw;
          player.pitch = pitch;
        },
        /** Solo only: online the clock is the server's. */
        setMinute: (minute: number) => {
          if (!net) elapsedMs = minute * 60_000;
        },
        net,
        /** Put an item in the inventory, e.g. nearshore.give('fuel_can'). */
        give: (item: string) => scavenging.give(item),
        items: () => [...scavenging.worldItems()],
        escape: () => escapes.entries.map((e) => e.escape.state),
        /** Inspect and fix every fault (then board at the lift gate). */
        fixAll: () => escapes.fixAll(),
        /** Turn the view toward a world point, e.g. nearshore.lookAt(nearshore.spots().console). */
        lookAt: ({ x, y, z }: { x: number; y: number; z: number }) => {
          const dx = x - camera.position.x;
          const dz = z - camera.position.z;
          player.yaw = Math.atan2(-dx, -dz);
          player.pitch = Math.atan2(y - camera.position.y, Math.hypot(dx, dz));
        },
        /** Repair/boarding spots of the station, in world space. */
        spots: (index = 0) => Object.fromEntries(escapes.entries[index]?.site.spots ?? []),
        /** Island names and middles; nearshore.toIsland(2) lands on island 2's first trailhead. */
        islands: () => archipelago.islands.map((i) => ({ name: i.name, ...i.terrain.center, sites: i.terrain.sites })),
        toIsland: (index: number) => {
          const t = archipelago.islands[index]?.terrain;
          const head = t?.trails.trailheads[0];
          if (head) player.teleport({ x: head.x, y: t.heightAt(head.x, head.z), z: head.z });
        },
        /** Park the camera at `from` looking at `to` ({x,y,z}); nearshore.camera() returns to the player. */
        camera: (from?: { x: number; y: number; z: number }, to?: { x: number; y: number; z: number }) => {
          devCamera = from && to ? { from: new THREE.Vector3(from.x, from.y, from.z), to: new THREE.Vector3(to.x, to.y, to.z) } : null;
        },
        /** Stand on island `index`'s pier, next to its moored boat. */
        toMarina: (index = 0) => {
          const m = world.marinas.find((w) => w.island === index) ?? world.marinas[0];
          if (!m) return;
          const { end, dirX, dirZ } = m.layout;
          player.teleport({ x: end.x - dirX * 4, y: end.y, z: end.z - dirZ * 4 });
          // Face the moored boat.
          const boat = vehicles.list.find((v) => v.island === m.island && (v.kind === 'boat' || v.kind === 'jet_ski'))?.state ?? { x: end.x + dirX * 4, z: end.z + dirZ * 4 };
          const dx = boat.x - (end.x - dirX * 4);
          const dz = boat.z - (end.z - dirZ * 4);
          player.yaw = Math.atan2(-dx, -dz);
          player.pitch = Math.atan2(SEA_LEVEL + 1.2 - (end.y + PLAYER_MOVEMENT.eyeHeight), Math.hypot(dx, dz));
        },
        /** Board vehicle `index` from anywhere (dev; boats come first, nearshore.vehicles() lists them). */
        board: (index = 0) => board(index),
        /** Every vehicle: kind, island, where it is. */
        vehicles: () => vehicles.list.map((v) => ({ i: v.index, kind: v.kind, island: v.island, x: v.state.x, z: v.state.z })),
        /** Stand next to vehicle `index`, facing it. */
        toVehicle: (index = 0) => {
          const v = vehicles.list[index];
          if (!v) return;
          leaveVehicle();
          // Where its driver would step off: on the pier, the beach, or in the water beside it.
          const at = vehicles.leave(world.collision, v);
          player.teleport(at);
          const dx = v.state.x - at.x;
          const dz = v.state.z - at.z;
          player.yaw = Math.atan2(-dx, -dz);
          // Look at its seat.
          player.pitch = Math.atan2(v.object.position.y + aimHeightOf(v) - (at.y + PLAYER_MOVEMENT.eyeHeight), Math.hypot(dx, dz));
        },
        /** This match's escapes: where they are. */
        sites: () => escapes.entries.map((e) => ({ escape: e.def.id, island: e.island, ...e.site.center })),
        /** Teleport to escape site `index` (nearshore.sites() lists them), by default on its trail side; `at` is local. */
        toStation: (index = 0, at = { x: 0, y: 0.1, z: 6 }, yaw?: number) => {
          const layout = escapes.entries[index]?.layout;
          if (!layout) return;
          player.teleport(layout.toWorld(at));
          if (yaw !== undefined) {
            player.yaw = layout.yaw + yaw;
            player.pitch = 0;
          }
        },
        /** Huts, outposts and bunkers: where they are and what their crates and shelves hold. */
        places: () =>
          world.places.map((p) => ({ id: p.id, kind: p.kind, island: p.island, ...p.center, loot: p.loot.map((s) => `${s.kind}:${(lootContents.get(s.id) ?? []).join(',')}`) })),
        /** Stand at place `index`'s door, facing in (or at local `at`). */
        toPlace: (index = 0, at?: { x: number; y: number; z: number }) => {
          const p = world.places[index];
          if (!p) return;
          const w = p.toWorld(at ?? { x: PLACE_KINDS[p.kind].door, y: 0, z: PLACE_KINDS[p.kind].half[1] + 3 });
          player.teleport({ x: w.x, y: Math.max(w.y, archipelago.heightAt(w.x, w.z)) + 0.1, z: w.z });
          player.yaw = p.yaw;
          player.pitch = -0.1;
        },
        /** The weather now, and the whole forecast (match minute → state). */
        weather: () => ({ now: weatherAt(forecast, elapsedMs), name: weatherName(weatherAt(forecast, elapsedMs)), forecast: forecast.keys.map((k) => ({ minute: k.ms / 60_000, ...k.state })) }),
        /** Dev: hold the weather at fixed values (any of cloud, rain, fog, storm, 0..1); no argument goes back to the forecast. */
        setWeather: (w?: Partial<WeatherState>) => {
          if (!w) {
            forecast = seededForecast;
            return;
          }
          const state = { ...weatherAt(forecast, elapsedMs), ...w };
          forecast = { seed, keys: [{ ms: 0, state }, { ms: MATCH_DURATION_MS, state }] };
        },
        /** How bright the current lightning flash is (0..1). */
        flash: () => weatherView.flash,
        /** Lagoon rocks and driftwood (world positions). */
        shore: () => world.shore.map((p) => ({ model: p.model, look: p.look, x: p.x, y: p.y, z: p.z })),
        /** Stand by loot spot `spot` of place `index`, looking at it. */
        toLoot: (index = 0, spot = 0) => {
          const p = world.places[index];
          const s = p?.loot[spot];
          if (!p || !s) return;
          const door = p.toWorld({ x: PLACE_KINDS[p.kind].door, y: 0, z: 0 });
          const d = Math.hypot(door.x - s.x, door.z - s.z) || 1;
          const x = s.x + ((door.x - s.x) / d) * 1.3;
          const z = s.z + ((door.z - s.z) / d) * 1.3;
          player.teleport({ x, y: p.center.y + 0.1, z });
          player.yaw = Math.atan2(-(s.x - x), -(s.z - z));
          player.pitch = Math.atan2(s.y - (p.center.y + PLAYER_MOVEMENT.eyeHeight), 1.3);
        },
        /** Park the camera on place `index`, from local `from` looking at its middle. */
        viewPlace: (index = 0, from = { x: 10, y: 6, z: 12 }, at = { x: 0, y: 1.5, z: 0 }) => {
          const p = world.places[index];
          if (!p) return;
          const a = p.toWorld(from);
          const b = p.toWorld(at);
          devCamera = { from: new THREE.Vector3(a.x, a.y, a.z), to: new THREE.Vector3(b.x, b.y, b.z) };
        },
        /** Where the Nearshore is now. */
        ship: () => nearshoreAt(orbit, elapsedMs),
        /** Dev: fix site `index` and start its launch, standing at the launch spot. */
        launch: (index = 0) => {
          const entry = escapes.entries[index];
          if (!entry) return;
          const at = entry.site.spots.get(entry.def.launch.spot)!;
          player.teleport({ x: at.x, y: at.y + 0.5, z: at.z });
          entry.escape.launchNow();
        },
        /** Park the camera on site `index`, from local (x, y, z) looking at its center (dev screenshots). */
        viewSite: (index = 0, from = { x: 14, y: 9, z: 16 }, at = { x: 0, y: 2, z: 0 }) => {
          const layout = escapes.entries[index]?.layout;
          if (!layout) return;
          const a = layout.toWorld(from);
          const b = layout.toWorld(at);
          devCamera = { from: new THREE.Vector3(a.x, a.y, a.z), to: new THREE.Vector3(b.x, b.y, b.z) };
        },
      },
    });
  }
  let timeScaleIndex = 0;
  let accumulator = 0;
  let last = performance.now();
  const feet = new THREE.Vector3();
  const viewDir = new THREE.Vector3();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let eyeHeight = NaN;
  const zero = { x: 0, y: 0 };
  /** Real seconds since liftoff, for the climb before the win screen. */
  let sinceLiftoff = 0;
  /** Dev: a fixed camera (nearshore.camera(from, to)); null follows the player. */
  let devCamera: { from: THREE.Vector3; to: THREE.Vector3 } | null = benchmark;

  /** The vehicle being driven, or null on foot. */
  let driving: Vehicle | null = null;
  const lastWake = new THREE.Vector2(Infinity, Infinity);
  let wakeSource: Vehicle | 'swimmer' | null = null;
  let lookIdle = 0;
  const chaseTarget = new THREE.Vector3();
  /** Over-the-shoulder view (V) instead of first person. */
  let thirdPerson = false;
  const shoulderTarget = new THREE.Vector3();
  const riderHips = new THREE.Vector3();
  function board(index: number) {
    const v = vehicles.list[index];
    if (!v || net) return;
    driving = v;
    player.yaw = v.state.yaw;
    player.pitch = -0.28;
    lookIdle = 0;
  }
  function leaveVehicle() {
    if (driving === null) return;
    const spot = vehicles.leave(world.collision, driving);
    player.teleport(spot);
    player.yaw = driving.state.yaw;
    player.pitch = 0;
    driving = null;
  }
  /** Aim points along every vehicle: E to board from the pier, the beach or the water. */
  const vehicleTargets: Interactable[] = vehicles.list.flatMap((v) => {
    const length = vehicles.length(v);
    const kind = VEHICLE_KINDS[v.kind];
    const height = aimHeightOf(v);
    return [-0.4, -0.2, 0, 0.2, 0.4].map(
      (f): Interactable => ({
        get x() {
          return v.object.position.x - Math.sin(v.state.yaw) * f * length;
        },
        get y() {
          return v.object.position.y + height;
        },
        get z() {
          return v.object.position.z - Math.cos(v.state.yaw) * f * length;
        },
        aimHeight: 0,
        range: kind.reach,
        prompt: () => (net ? { text: 'Vehicles are solo-only for now', blocked: true } : { text: kind.board }),
        interact: () => {
          board(v.index);
          return true;
        },
      }),
    );
  });


  const finish = (outcome: MatchOutcome, entry: (typeof escapes.entries)[number] | null) => {
    ended = outcome;
    input.release();
    const state = entry?.escape.state;
    const faults = state?.faults.length ?? 0;
    const fixed = state ? faults - remainingFaults(state) : 0;
    const escapeName = entry?.def.name ?? 'none';
    const seedStat = { label: 'Island', value: `seed ${seed}` };
    const again = () => window.location.assign(matchUrl(Math.floor(Math.random() * 2 ** 31)));
    const retry = () => window.location.assign(net ? window.location.href : matchUrl(seed));
    if (outcome.kind === 'escaped') {
      hud.showResult({
        outcome: 'escaped',
        title: 'ESCAPED',
        text: `One seat off the globe, and it was yours. ${formatClock(MATCH_DURATION_MS - outcome.atMs)} before the world ended.`,
        stats: [
          { label: 'Escape', value: escapeName },
          { label: 'Time to escape', value: formatClock(outcome.atMs) },
          { label: 'Faults repaired', value: `${fixed} / ${faults}` },
          seedStat,
        ],
        onAgain: again,
        onRetry: retry,
      });
    } else {
      hud.showResult({
        outcome: 'lost',
        title: 'THE WORLD ENDED',
        text: 'You were still on the globe at 30:00.',
        stats: [
          { label: 'Nearest escape', value: escapeName },
          { label: 'Faults repaired', value: state?.inspected ? `${fixed} / ${faults}` : 'never inspected' },
          seedStat,
        ],
        onAgain: again,
        onRetry: retry,
      });
    }
  };

  /** Title view: circling the main island, `seconds` into the turn. */
  const titleCenter = new THREE.Vector3(mainIsland.center.x, TITLE_ORBIT.lookHeight, mainIsland.center.z);
  const titlePose = (seconds: number, out: THREE.Object3D) => {
    const a = (seconds / TITLE_ORBIT.period) * Math.PI * 2;
    out.position.set(
      titleCenter.x + Math.sin(a) * TITLE_ORBIT.radius,
      TITLE_ORBIT.height,
      titleCenter.z + Math.cos(a) * TITLE_ORBIT.radius,
    );
    out.lookAt(titleCenter);
  };
  /** Where the descent starts from: the title view at the moment of the click. */
  const descentFrom = new THREE.Object3D();
  const titleEye = new THREE.Quaternion();
  titlePose(0, camera);

  hud.setLoading('Preparing graphics');
  await warmUp(renderer, scene, camera, vehicles.riders);
  ready = true;
  if (benchmark) hud.showBenchmark();
  else hud.setPlaying(false, false);
  last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;

    renderer.info.reset();
    const settingsOpen = graphics.open;
    input.poll(settingsOpen);
    if (input.pressed('pause')) input.release();
    const controlsActive = input.active && !settingsOpen;
    if (input.pressed('debugOverlay')) {
      hud.toggleDebug();
      frameMetrics.reset();
      if (hud.debugVisible) hud.setDebug('Sampling frame timings…');
    }
    const profiling = hud.debugVisible;
    if (input.pressed('map') && !ended && started) map.setOpen(!map.open);
    if (input.pressed('camera') && started) thirdPerson = !thirdPerson;
    if (net) timeScaleIndex = 0;
    else if (input.pressed('debugTimeFaster')) timeScaleIndex = Math.min(timeScaleIndex + 1, TIME_SCALES.length - 1);
    if (!net && input.pressed('debugTimeSlower')) timeScaleIndex = Math.max(timeScaleIndex - 1, 0);

    // The title view gets a clear morning sky (fog and dawn would hide the islands from up there);
    // the forecast and the real time of day come back on the way down.
    const descent = started ? Math.min(sinceStart / TITLE_DESCENT, 1) : 0;
    const weather = benchmark ? { cloud: 0.25, fog: 0.12, rain: 0, storm: 0 } : titleWeather(weatherAt(forecast, elapsedMs), descent);
    // Aboard: the player stops, the camera goes to the launch (a `hold` launch only for the pickup).
    const launch = escapes.launching(elapsedMs);
    const toLiftoffMs = launch?.remainingMs ?? null;
    const aboard = launch?.aboard ?? false;
    // Your body: always on horseback, on foot only over the shoulder.
    me.root.visible = started && !aboard && (driving?.kind === 'horse' || (thirdPerson && driving === null));
    const launchView = aboard ? launch?.entry.launchView : undefined;
    if (launchView && !launchView.active) {
      if (driving !== null) leaveVehicle();
      launchView.begin();
      timeScaleIndex = 0;
    }
    const timeScale = aboard ? 1 : TIME_SCALES[timeScaleIndex]!;

    const look = input.consumeLook(dt);
    if (!aboard) {
      player.addLook(look.yaw, look.pitch);
      // Online: correct the prediction from the newest server state first.
      net?.reconcile(player);
      accumulator += dt;
      while (accumulator >= STEP) {
        const move = controlsActive && !ended ? input.move() : zero;
        if (driving === null) {
          const used = player.fixedStep({ move, sprint: input.held('sprint'), jump: input.consume('jump') });
          net?.recordInput(used, player.pitch);
        }
        vehicles.step(world.collision, driving, { throttle: move.y, steer: move.x, sprint: input.held('sprint') }, STEP, boatSpeedScale(weather));
        accumulator -= STEP;
      }
      vehicles.update(accumulator / STEP, dt, now / 1000, camera.position, driving, swellScale(weather));
      if (driving === null) {
        player.renderPosition(accumulator / STEP, dt, feet);
        if (!player.grounded || reducedMotion.matches || Math.abs(eyeHeight - feet.y) > 0.35) eyeHeight = feet.y;
        if (!Number.isFinite(eyeHeight)) eyeHeight = feet.y;
        eyeHeight = THREE.MathUtils.clamp(THREE.MathUtils.damp(eyeHeight, feet.y, 19, dt), feet.y - 0.09, feet.y + 0.09);
        if (thirdPerson) {
          // Over the right shoulder, pulled in where the ground behind would cut the view.
          const pitch = THREE.MathUtils.clamp(player.pitch, SHOULDER.minPitch, SHOULDER.maxPitch);
          const { yaw } = player;
          shoulderTarget.set(feet.x, eyeHeight + SHOULDER.height, feet.z);
          const back = Math.cos(pitch) * SHOULDER.distance;
          camera.position.set(
            shoulderTarget.x + Math.sin(yaw) * back + Math.cos(yaw) * SHOULDER.side,
            shoulderTarget.y - Math.sin(pitch) * SHOULDER.distance,
            shoulderTarget.z + Math.cos(yaw) * back - Math.sin(yaw) * SHOULDER.side,
          );
          camera.position.y = Math.max(camera.position.y, archipelago.heightAt(camera.position.x, camera.position.z) + 0.6);
          camera.rotation.set(pitch, yaw, 0, 'YXZ');
        } else {
          camera.position.set(feet.x, eyeHeight + PLAYER_MOVEMENT.eyeHeight, feet.z);
          camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
        }
        me.root.position.set(feet.x, eyeHeight, feet.z);
        me.root.rotation.set(0, player.yaw, 0);
        me.update(dt, { speed: player.speed, grounded: player.grounded, swimming: player.mode === 'swim', pose: 'stand' });
      } else {
        eyeHeight = NaN;
        // Chase camera: orbit with the mouse, swing back behind the vehicle when the look is left alone.
        const vehicle = driving;
        const chase = VEHICLE_KINDS[vehicle.kind].chase;
        vehicles.seat(vehicle, feet);
        if (vehicle.kind === 'horse') {
          // Astride: hips on the saddle, turned and tipped with the horse.
          me.root.quaternion.copy(vehicle.object.quaternion);
          me.update(dt, { speed: 0, grounded: true, swimming: false, pose: 'ride' });
          me.root.position.copy(feet).sub(me.pelvisOffset(riderHips));
        }
        lookIdle = Math.abs(look.yaw) + Math.abs(look.pitch) > 1e-4 ? 0 : lookIdle + dt;
        if (lookIdle > CHASE_RECENTER_DELAY && Math.abs(vehicle.state.speed) > 1.5) {
          const behind = vehicle.state.yaw + (vehicle.state.speed < 0 ? Math.PI : 0);
          const diff = Math.atan2(Math.sin(behind - player.yaw), Math.cos(behind - player.yaw));
          player.yaw += diff * (1 - Math.exp(-1.8 * dt));
        }
        const pitch = THREE.MathUtils.clamp(player.pitch, CHASE.minPitch, CHASE.maxPitch);
        player.pitch = pitch;
        chaseTarget.copy(vehicle.object.position).y += chase.lookHeight;
        camera.position.set(
          chaseTarget.x + Math.sin(player.yaw) * Math.cos(pitch) * chase.distance,
          chaseTarget.y - Math.sin(pitch) * chase.distance,
          chaseTarget.z + Math.cos(player.yaw) * Math.cos(pitch) * chase.distance,
        );
        camera.position.y = Math.max(
          camera.position.y,
          SEA_LEVEL + 0.8,
          archipelago.heightAt(camera.position.x, camera.position.z) + 1.2,
        );
        camera.lookAt(chaseTarget);
      }
      if (!started) {
        titlePose(now / 1000, camera);
        descentFrom.position.copy(camera.position);
        descentFrom.quaternion.copy(camera.quaternion);
      } else if (sinceStart < TITLE_DESCENT) {
        // Ease from the frozen title view into wherever the player is looking now.
        sinceStart += dt;
        const t = THREE.MathUtils.smootherstep(sinceStart / TITLE_DESCENT, 0, 1);
        titleEye.copy(camera.quaternion);
        camera.position.lerpVectors(descentFrom.position, camera.position, t);
        camera.quaternion.slerpQuaternions(descentFrom.quaternion, titleEye, t);
      }
      if (devCamera) {
        camera.position.copy(devCamera.from);
        camera.lookAt(devCamera.to);
      }
    }

    // The match clock stops when it's decided. Solo it waits on the title screen; online it's the server's.
    if (!ended || ended.kind === 'lost') {
      if (net) elapsedMs = serverElapsed();
      else if (started && !benchmark && !settingsOpen) elapsedMs = Math.min(elapsedMs + dt * 1000 * timeScale, MATCH_DURATION_MS);
    }
    const { outcome, entry: decided } = escapes.outcome(elapsedMs);
    if (outcome.kind === 'escaped') {
      elapsedMs = outcome.atMs;
      sinceLiftoff += dt;
    }
    if (!ended && outcome.kind === 'lost') finish(outcome, decided);
    if (!ended && outcome.kind === 'escaped' && sinceLiftoff >= LIFTOFF_WATCH + DOCK_WATCH) finish(outcome, decided);
    // The Nearshore keeps flying after the clock stops on an escape.
    const shipPose = nearshoreAt(orbit, elapsedMs + (outcome.kind === 'escaped' ? sinceLiftoff * 1000 : 0));

    escapes.animate(elapsedMs, outcome.kind === 'escaped' ? { entry: decided, seconds: sinceLiftoff } : null, dt, now / 1000);
    if (aboard && launchView) {
      const toLiftoff = outcome.kind === 'escaped' ? -sinceLiftoff : (toLiftoffMs ?? 0) / 1000;
      if (outcome.kind === 'escaped' && sinceLiftoff >= LIFTOFF_WATCH) {
        const t = sinceLiftoff - LIFTOFF_WATCH;
        launchView.dock(t, shipPose, camera);
        hud.setCountdown(t > DOCK_WATCH - 2 ? 'DOCKED' : null);
      } else {
        launchView.update(dt, toLiftoff, camera, sky.lighting, renderer.domElement.height);
        hud.setCountdown(
          toLiftoff > 0 ? `T−${Math.ceil(toLiftoff)}${launch?.holding ? ' · HOLDING · LIGHTNING' : ''}` : sinceLiftoff < 2.5 ? 'LIFTOFF' : null,
        );
      }
    }
    // Fog and storm cloud hide the Nearshore up at its altitude.
    ship?.update(shipPose, camera, sky.lighting.skyHorizon, now / 1000, Math.max(weather.fog * 0.9, weather.storm * 0.7, weather.cloud * 0.35));
    if (ship && map.open) map.setShip(orbit.points, shipPose);
    hud.setCinematic(aboard || ended !== null);
    hud.setTitleView(!benchmark && descent < 1);

    // Lightning since last frame (none across a jump in the clock).
    const strikes =
      elapsedMs > lastWeatherMs && elapsedMs - lastWeatherMs < 2000
        ? lightningBetween(forecast, lastWeatherMs, elapsedMs, 0, 0, archipelago.bound)
        : [];
    lastWeatherMs = elapsedMs;
    weatherView.update(weather, camera, dt, now / 1000, strikes, placesView.indoors);
    hud.setWeather(weatherName(weather));

    const seconds = now / 1000;
    const swell = swellScale(weather);
    const eye = camera.position;
    const depth = SEA_LEVEL - archipelago.heightAt(eye.x, eye.z);
    const surface = SEA_LEVEL + swellHeight(eye.x, eye.z, seconds, depth, 0, swell);
    const immersion = THREE.MathUtils.smoothstep(surface - eye.y, -0.075, 0.14) *
      THREE.MathUtils.smoothstep(depth, 0, 0.2);
    const skyState = skyStateAt(
      benchmark ? BENCHMARK_SKY_MS
        : descent >= 1 ? elapsedMs
        : THREE.MathUtils.lerp(TITLE_SKY_MINUTE * 60_000, elapsedMs, THREE.MathUtils.smootherstep(descent, 0, 1)),
    );
    camera.updateMatrixWorld();
    sky.update(skyState, immersion, started ? feet : titleCenter, seconds, weather, weatherView.flash);
    shoreBirds.update(seconds, skyState.daylight, weather.storm, immersion);
    terrainSurface.updateWeather(seconds, swell, weather.rain, dt);
    water.update(camera, sky.lighting, seconds, swell, immersion);

    const waterVehicle = driving && (driving.kind === 'boat' || driving.kind === 'jet_ski') ? driving : null;
    const inWater = driving === null && feet.y < SEA_LEVEL - 0.12;
    const wake = waterVehicle ?? (inWater ? 'swimmer' : null);
    if (wake !== wakeSource) {
      wakeSource = wake;
      lastWake.set(Infinity, Infinity);
    }
    if (wake !== null) {
      const x = waterVehicle?.state.x ?? feet.x;
      const z = waterVehicle?.state.z ?? feet.z;
      const speed = Math.abs(waterVehicle?.state.speed ?? player.speed);
      const stride = waterVehicle ? 0.85 : 0.48;
      if ((speed > 0.22 || (wake === 'swimmer' && lastWake.x === Infinity)) &&
        (x - lastWake.x) ** 2 + (z - lastWake.y) ** 2 >= stride ** 2) {
        lastWake.set(x, z);
        const stern = waterVehicle ? waterVehicle.hull.length * 0.44 : 0;
        const yaw = waterVehicle?.state.yaw ?? 0;
        water.wake(x + Math.sin(yaw) * stern, z + Math.cos(yaw) * stern, seconds,
          waterVehicle ? Math.min(0.95, speed * 0.11) : Math.min(0.75, 0.34 + speed * 0.11));
      }
    }
    footprints.update(feet, player.yaw, driving === null && !aboard && player.grounded && player.speed > 0.25, seconds);
    placesView.update(feet, dt);
    worldItems.update(camera.position);
    companion?.update(dt);
    if (net) {
      avatars.update(net.remotes(net.session.serverNow() - INTERPOLATION_DELAY_MS), dt);
      hud.setPlayers(avatars.count + 1);
    }

    grass.update(camera, seconds, sky.lighting, weather.storm);
    camera.getWorldDirection(viewDir);
    for (const v of vegetation) v.update(camera, seconds, sky.lighting, weather.storm, water.reflecting);
    escapes.beginFrame(elapsedMs);
    const playing = controlsActive && !aboard && !ended;
    if (driving !== null && playing) {
      hud.setPrompt(VEHICLE_KINDS[driving.kind].leave, 'E');
      if (input.pressed('interact')) leaveVehicle();
    } else {
      interaction.update(
        input,
        camera.position,
        viewDir,
        playing ? [...scavenging.interactables(), ...escapes.interactables(), ...vehicleTargets] : [],
        dt * 1000,
      );
    }
    if (playing && driving === null) scavenging.update(input, { feet, yaw: player.yaw });
    escapes.update(input, feet, now / 1000);
    viewmodel.update(dt, camera, sky.lighting, player.speed, player.grounded || player.mode === 'swim');

    const renderStart = profiling ? performance.now() : 0;
    const query = profiling && frameMetrics.beginRender(renderStart);
    try {
      renderer.render(scene, camera);
      if (started && !benchmark && !aboard && driving === null && !thirdPerson) viewmodel.render(renderer);
    } finally {
      if (query) frameMetrics.endRender();
    }
    const renderEnd = profiling ? performance.now() : 0;
    hud.setClock(elapsedMs, timeScale);
    map.update(feet.x, feet.z, player.yaw);

    const sample = profiling ? frameMetrics.record(now, renderStart, renderEnd, performance.now()) : null;
    if (sample) {
      const { render, memory, programs } = renderer.info;
      hud.setDebug(
        [
          `${sample.fps.toFixed(0)} fps · p95 ${sample.p95.toFixed(1)} ms · ${quality.name} · ${canvas.width}×${canvas.height}`,
          `CPU ${sample.updateMs.toFixed(1)} ms update + DOM · ${sample.submitMs.toFixed(1)} ms render submit · GPU ${sample.gpuMs === null ? '—' : `${sample.gpuMs.toFixed(1)} ms`}`,
          `${render.calls} draws · ${(render.triangles / 1e6).toFixed(2)}M submitted tris · ${memory.textures} textures · ${memory.geometries} geometries · ${programs?.length ?? 0} programs`,
          driving !== null
            ? `pos ${feet.x.toFixed(1)} ${feet.y.toFixed(1)} ${feet.z.toFixed(1)} · ${driving.kind} ${driving.index} · ${driving.state.speed.toFixed(1)} m/s`
            : `pos ${feet.x.toFixed(1)} ${feet.y.toFixed(1)} ${feet.z.toFixed(1)} · ${player.mode}${player.grounded || player.mode === 'swim' ? '' : ' (air)'} · ${player.speed.toFixed(1)} m/s`,
          `hour ${skyState.hour.toFixed(2)} · daylight ${skyState.daylight.toFixed(2)} · collapse ${skyState.collapse.toFixed(2)}`,
          `seed ${seed} · ${archipelago.islandAt(feet.x, feet.z)?.name ?? 'open sea'} · ${plantCount} plants · ${world.collision.shapeCount} solids`,
          net
            ? `online seat ${net.seat} · rtt ${net.session.rtt.toFixed(0)} ms · ${net.pendingInputs} unacked · ${avatars.count} others`
            : 'solo',
          `inventory ${scavenging.inventory.entries.map((e) => e.item).join(', ') || 'empty'}`,
        ].join('\n'),
      );
    }
  });

  return {
    dispose() {
      net?.session.close();
      renderer.setAnimationLoop(null);
      frameMetrics.reset();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('click', requestPlay);
      overlay.removeEventListener('click', requestPlay);
      graphics.onOpen(undefined);
      input.dispose();
      water.dispose();
      grass.dispose();
      footprints.dispose();
      shoreBirds.dispose();
      renderer.dispose();
    },
  };
}

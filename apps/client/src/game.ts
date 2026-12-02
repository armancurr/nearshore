import * as THREE from 'three';
import { content } from '@nearshore/content';
import { MATCH_DURATION_MS } from '@nearshore/shared';
import { findSpawnPoint, formatClock, generateIsland, PLAYER_MOVEMENT, remainingFaults, skyStateAt, type MatchOutcome } from '@nearshore/sim';
import { InputManager } from './input/input.ts';
import { createPhysics } from './physics/physics.ts';
import { PlayerController } from './player/controller.ts';
import type { Hud } from './hud/hud.ts';
import { palette } from './theme/palette.ts';
import { createSky } from './world/sky.ts';
import { createTerrainMesh, loadTerrainTextures } from './world/terrain.ts';
import { createGrassModels } from './world/grass.ts';
import { buildVegetation, loadNatureModels, ROCKS_URL } from './world/vegetation.ts';
import { createWater } from './world/water.ts';
import { loadItemModels, renderItemIcons } from './world/props.ts';
import { createWorldItemsView } from './world/world-items.ts';
import { createViewmodel } from './player/viewmodel.ts';
import { createScavenging } from './player/scavenge.ts';
import { createInteraction } from './player/interact.ts';
import { buildSummitStation } from './world/station.ts';
import { createEscape } from './escape/escape.ts';
import { createLaunchView } from './escape/launch-view.ts';

/** Fixed physics step (the render loop interpolates between steps). */
const STEP = 1 / 60;
const MAX_FRAME = 0.1;
/** How long to watch the rocket climb before the win screen, seconds. */
const LIFTOFF_WATCH = 7;
/** Debug time scales, cycled with [ and ]. */
const TIME_SCALES = [1, 5, 20, 60] as const;

export interface GameOptions {
  seed: number;
  /** Match minute to start at (debug: jump straight to dusk or night). */
  startMinute: number;
}

/** Reads `?seed=` and `?t=` (start minute) from the URL. */
export function optionsFromUrl(search = window.location.search): GameOptions {
  const params = new URLSearchParams(search);
  const seed = Number.parseInt(params.get('seed') ?? '', 10);
  const minute = Number.parseFloat(params.get('t') ?? '');
  return {
    seed: Number.isFinite(seed) ? seed >>> 0 : 1,
    startMinute: Number.isFinite(minute) ? Math.min(30, Math.max(0, minute)) : 0,
  };
}

/** URL for another match: a new island, or the same seed again. */
function matchUrl(seed: number): string {
  const url = new URL(window.location.href);
  url.searchParams.set('seed', String(seed));
  url.searchParams.delete('t');
  return url.toString();
}

/**
 * Solo match (Phase 3): one island, a first-person controller, the 30-minute
 * clock driving day and night, scavenging, and the Summit Space Station to
 * repair and launch. Escape before 30:00 to win.
 */
export async function startGame(canvas: HTMLCanvasElement, hud: Hud, options: GameOptions) {
  hud.setLoading('Generating island…');
  const terrain = generateIsland(options.seed);
  const spawn = findSpawnPoint(terrain, options.seed);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Two passes per frame (world + held item): reset the stats once per frame ourselves.
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, 0.1, 1500);

  const sky = createSky(scene, palette);
  const water = createWater(terrain, palette);
  scene.add(water.mesh);

  hud.setLoading('Loading terrain and vegetation…');
  const [terrainTextures, natureModels, rockModels, itemModels] = await Promise.all([
    loadTerrainTextures(renderer),
    loadNatureModels(),
    loadNatureModels(ROCKS_URL),
    loadItemModels(content.items, palette),
  ]);
  scene.add(createTerrainMesh(terrain, terrainTextures, palette));

  const set = content.vegetationSets.find((s) => s.id === 'jungle');
  if (!set) throw new Error('vegetation set "jungle" missing from content');
  const models = new Map([...natureModels, ...rockModels, ...createGrassModels(palette)]);
  const summit = terrain.sites.summit;
  const vegetation = buildVegetation(terrain, set, models, palette, {
    clearings: [
      { x: spawn.x, z: spawn.z, radius: 3 },
      { x: summit.x, z: summit.z, radius: summit.radius + 3 },
    ],
  });
  scene.add(vegetation.group);

  const icons = renderItemIcons(itemModels, content.items, palette);
  const worldItems = createWorldItemsView(terrain, itemModels);
  scene.add(worldItems.group);
  const station = buildSummitStation(terrain, palette, itemModels);
  scene.add(station.group);
  const escapeDef = content.escapes.find((e) => e.id === 'summit_space_station');
  if (!escapeDef) throw new Error('escape "summit_space_station" missing from content');
  const viewmodel = createViewmodel(itemModels);
  const scavenging = createScavenging({
    terrain,
    items: content.items,
    view: worldItems,
    viewmodel,
    hud,
    icons,
  });
  const escape = createEscape({
    def: escapeDef,
    items: content.items,
    site: station,
    hud,
    icons,
    inventory: { get: () => scavenging.inventory, set: (inv) => scavenging.setInventory(inv) },
    matchSeed: options.seed,
    padRadius: summit.radius,
  });
  const launchView = createLaunchView(scene, station, terrain, palette);
  const interaction = createInteraction(hud);

  hud.setLoading('Starting physics…');
  const physics = await createPhysics(terrain, [...vegetation.solids, ...station.solids], station.boxes);
  // Spawn on a beach trailhead, facing up the trail.
  const player = new PlayerController(physics, spawn, spawn.yaw);

  const input = new InputManager(canvas);
  /** Set once the match is decided; the loop keeps rendering the world behind the result screen. */
  let ended: MatchOutcome | null = null;
  canvas.addEventListener('click', () => {
    if (!ended) void input.requestPointerLock();
  });
  document.getElementById('overlay')?.addEventListener('click', () => void input.requestPointerLock());
  input.onActiveChange((active) => {
    if (!ended) hud.setPlaying(active);
  });
  hud.setPlaying(false);

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    viewmodel.resize(w / h);
  };
  window.addEventListener('resize', resize);
  resize();

  let elapsedMs = options.startMinute * 60_000;

  if (import.meta.env.DEV) {
    // Dev console helpers: nearshore.teleport(x, z), nearshore.setMinute(12), …
    Object.assign(window, {
      nearshore: {
        terrain,
        player,
        scene,
        teleport: (x: number, z: number, yaw = player.yaw, pitch = 0) => {
          player.teleport({ x, y: terrain.heightAt(x, z), z });
          player.yaw = yaw;
          player.pitch = pitch;
        },
        setMinute: (minute: number) => {
          elapsedMs = minute * 60_000;
        },
        /** Put an item in the inventory, e.g. nearshore.give('fuel_can'). */
        give: (item: string) => scavenging.give(item),
        items: () => [...scavenging.worldItems()],
        escape: () => escape.state,
        /** Inspect and fix every fault (then board at the lift gate). */
        fixAll: () => escape.fixAll(),
        /** Turn the view toward a world point, e.g. nearshore.lookAt(nearshore.spots().console). */
        lookAt: ({ x, y, z }: { x: number; y: number; z: number }) => {
          const dx = x - camera.position.x;
          const dz = z - camera.position.z;
          player.yaw = Math.atan2(-dx, -dz);
          player.pitch = Math.atan2(y - camera.position.y, Math.hypot(dx, dz));
        },
        /** Repair/boarding spots of the station, in world space. */
        spots: () => Object.fromEntries(station.spots),
        /** Teleport to the summit station's pad. */
        toStation: () => {
          player.teleport({ x: summit.x, y: summit.y, z: summit.z });
        },
      },
    });
  }
  let timeScaleIndex = 0;
  let accumulator = 0;
  let last = performance.now();
  let fps = 60;
  const feet = new THREE.Vector3();
  const viewDir = new THREE.Vector3();
  const zero = { x: 0, y: 0 };
  /** Real seconds since liftoff, for the climb before the win screen. */
  let sinceLiftoff = 0;

  const finish = (outcome: MatchOutcome) => {
    ended = outcome;
    input.release();
    const faults = escape.state.faults.length;
    const fixed = faults - remainingFaults(escape.state);
    const seedStat = { label: 'Island', value: `seed ${options.seed}` };
    const again = () => window.location.assign(matchUrl(Math.floor(Math.random() * 2 ** 31)));
    const retry = () => window.location.assign(matchUrl(options.seed));
    if (outcome.kind === 'escaped') {
      hud.showResult({
        outcome: 'escaped',
        title: 'ESCAPED',
        text: `One seat off the globe, and it was yours. ${formatClock(MATCH_DURATION_MS - outcome.atMs)} before the world ended.`,
        stats: [
          { label: 'Escape', value: escapeDef.name },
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
          { label: 'Escape', value: escapeDef.name },
          { label: 'Faults repaired', value: escape.state.inspected ? `${fixed} / ${faults}` : 'never inspected' },
          seedStat,
        ],
        onAgain: again,
        onRetry: retry,
      });
    }
  };

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    fps = THREE.MathUtils.lerp(fps, 1 / Math.max(dt, 1e-4), 0.05);

    renderer.info.reset();
    input.poll();
    if (input.pressed('pause')) input.release();
    if (input.pressed('debugOverlay')) hud.toggleDebug();
    if (input.pressed('debugTimeFaster')) timeScaleIndex = Math.min(timeScaleIndex + 1, TIME_SCALES.length - 1);
    if (input.pressed('debugTimeSlower')) timeScaleIndex = Math.max(timeScaleIndex - 1, 0);

    // Aboard the rocket: the player stops, the camera goes to the pad.
    const toLiftoffMs = escape.launchRemaining(elapsedMs);
    const aboard = toLiftoffMs !== null;
    if (aboard && !launchView.active) {
      launchView.begin();
      timeScaleIndex = 0;
    }
    const timeScale = aboard ? 1 : TIME_SCALES[timeScaleIndex]!;

    const look = input.consumeLook(dt);
    if (!aboard) {
      player.addLook(look.yaw, look.pitch);
      accumulator += dt;
      while (accumulator >= STEP) {
        player.fixedStep(STEP, {
          move: input.active && !ended ? input.move() : zero,
          sprint: input.held('sprint'),
          jump: input.consume('jump'),
        });
        accumulator -= STEP;
      }
      player.renderPosition(accumulator / STEP, feet);
      camera.position.set(feet.x, feet.y + PLAYER_MOVEMENT.eyeHeight, feet.z);
      camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
    }

    // The match clock stops when it's decided.
    if (!ended || ended.kind === 'lost') elapsedMs = Math.min(elapsedMs + dt * 1000 * timeScale, MATCH_DURATION_MS);
    const outcome = escape.outcome(elapsedMs);
    if (outcome.kind === 'escaped') {
      elapsedMs = outcome.atMs;
      sinceLiftoff += dt;
    }
    if (!ended && outcome.kind === 'lost') finish(outcome);
    if (!ended && outcome.kind === 'escaped' && sinceLiftoff >= LIFTOFF_WATCH) finish(outcome);

    if (aboard) {
      const toLiftoff = outcome.kind === 'escaped' ? -sinceLiftoff : (toLiftoffMs ?? 0) / 1000;
      launchView.update(dt, toLiftoff, camera, sky.lighting, renderer.domElement.height);
      hud.setCountdown(toLiftoff > 0 ? `T−${Math.ceil(toLiftoff)}` : sinceLiftoff < 2.5 ? 'LIFTOFF' : null);
    }
    hud.setCinematic(aboard || ended !== null);

    const skyState = skyStateAt(elapsedMs);
    sky.update(skyState, camera, feet, now / 1000);
    water.update(camera, sky.lighting, now / 1000);
    vegetation.update(camera.position, now / 1000);
    worldItems.update(camera.position);

    camera.updateMatrixWorld();
    camera.getWorldDirection(viewDir);
    escape.beginFrame(elapsedMs);
    const playing = !aboard && !ended;
    interaction.update(
      input,
      camera.position,
      viewDir,
      playing ? [...scavenging.interactables(), ...escape.interactables()] : [],
      dt * 1000,
    );
    if (playing) scavenging.update(input, { feet, yaw: player.yaw });
    escape.update(input, feet, now / 1000);
    viewmodel.update(dt, camera, sky.lighting, player.speed, player.grounded || player.mode === 'swim');

    renderer.render(scene, camera);
    if (!aboard) viewmodel.render(renderer);
    hud.setClock(elapsedMs, timeScale);

    if (hud.debugVisible) {
      const info = renderer.info.render;
      hud.setDebug(
        [
          `${fps.toFixed(0)} fps · ${info.calls} calls · ${(info.triangles / 1e6).toFixed(2)}M tris`,
          `pos ${feet.x.toFixed(1)} ${feet.y.toFixed(1)} ${feet.z.toFixed(1)} · ${player.mode}${player.grounded || player.mode === 'swim' ? '' : ' (air)'} · ${player.speed.toFixed(1)} m/s`,
          `hour ${skyState.hour.toFixed(2)} · daylight ${skyState.daylight.toFixed(2)} · collapse ${skyState.collapse.toFixed(2)}`,
          `seed ${options.seed} · ${vegetation.instanceCount} plants · ${vegetation.solids.length} solids`,
          `inventory ${scavenging.inventory.entries.map((e) => e.item).join(', ') || 'empty'}`,
        ].join('\n'),
      );
    }
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', resize);
      input.dispose();
      renderer.dispose();
    },
  };
}

import * as THREE from 'three';
import { content } from '@nearshore/content';
import { MATCH_DURATION_MS } from '@nearshore/shared';
import { findSpawnPoint, generateIsland, PLAYER_MOVEMENT, skyStateAt } from '@nearshore/sim';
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

/** Fixed physics step (the render loop interpolates between steps). */
const STEP = 1 / 60;
const MAX_FRAME = 0.1;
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

/**
 * Phase 1 single-player sandbox: one island, a first-person controller and the
 * 30-minute match clock driving day and night.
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
    matchSeed: options.seed,
    padRadius: summit.radius,
  });
  const interaction = createInteraction(hud);

  hud.setLoading('Starting physics…');
  const physics = await createPhysics(terrain, [...vegetation.solids, ...station.solids], station.boxes);
  // Spawn on a beach trailhead, facing up the trail.
  const player = new PlayerController(physics, spawn, spawn.yaw);

  const input = new InputManager(canvas);
  canvas.addEventListener('click', () => void input.requestPointerLock());
  document.getElementById('overlay')?.addEventListener('click', () => void input.requestPointerLock());
  input.onActiveChange((active) => hud.setPlaying(active));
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
    const timeScale = TIME_SCALES[timeScaleIndex]!;

    const look = input.consumeLook(dt);
    player.addLook(look.yaw, look.pitch);

    accumulator += dt;
    while (accumulator >= STEP) {
      player.fixedStep(STEP, {
        move: input.active ? input.move() : zero,
        sprint: input.held('sprint'),
        jump: input.consume('jump'),
      });
      accumulator -= STEP;
    }

    player.renderPosition(accumulator / STEP, feet);
    camera.position.set(feet.x, feet.y + PLAYER_MOVEMENT.eyeHeight, feet.z);
    camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

    elapsedMs = Math.min(elapsedMs + dt * 1000 * timeScale, MATCH_DURATION_MS);
    const skyState = skyStateAt(elapsedMs);
    sky.update(skyState, camera, feet, now / 1000);
    water.update(camera, sky.lighting, now / 1000);
    vegetation.update(camera.position, now / 1000);
    worldItems.update(camera.position);

    camera.updateMatrixWorld();
    camera.getWorldDirection(viewDir);
    interaction.update(input, camera.position, viewDir, [...scavenging.interactables(), ...escape.interactables]);
    scavenging.update(input, { feet, yaw: player.yaw });
    escape.update(input, feet, scavenging.inventory);
    viewmodel.update(dt, camera, sky.lighting, player.speed, player.grounded || player.mode === 'swim');

    renderer.render(scene, camera);
    viewmodel.render(renderer);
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

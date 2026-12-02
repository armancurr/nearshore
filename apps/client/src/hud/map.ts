import * as THREE from 'three';
import type { Archipelago } from '@nearshore/sim';
import type { Palette } from '../theme/palette.ts';

/** A point of interest on the map. */
export interface MapMarker {
  x: number;
  z: number;
  label: string;
  kind: 'site' | 'marina';
}

/** Map texels per side; the whole archipelago fits in it. */
const TEXELS = 512;

/**
 * The map (M, §Phase 5): the archipelago drawn once from the heightmaps
 * (sea by depth, land by height with hill shading, trails), with the islands'
 * names, escape sites and the player on top. North (−z) is up.
 */
export function createMap(archipelago: Archipelago, palette: Palette) {
  const p = palette.map;
  const frame = mapFrame(archipelago);
  const toMap = (x: number, z: number, size: number) => ({
    u: ((x - frame.x0) / frame.side) * size,
    v: ((z - frame.z0) / frame.side) * size,
  });

  const base = document.createElement('canvas');
  base.width = base.height = TEXELS;
  paintTerrain(base, archipelago, palette, frame);

  const root = document.createElement('div');
  root.className = 'hud-map';
  root.hidden = true;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const hint = document.createElement('p');
  hint.className = 'hud-map-hint';
  hint.textContent = 'M to close';
  root.append(canvas, hint);
  document.getElementById('hud')?.append(root);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  let markers: MapMarker[] = [];
  let route: readonly { x: number; z: number }[] = [];
  let ship: { x: number; z: number; yaw: number } | null = null;
  let open = false;

  const label = (text: string, u: number, v: number, size: number, weight = 600) => {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = p.labelShadow;
    ctx.strokeText(text, u, v);
    ctx.fillStyle = p.label;
    ctx.fillText(text, u, v);
  };

  return {
    get open() {
      return open;
    },
    setOpen(value: boolean) {
      open = value;
      root.hidden = !value;
    },
    setMarkers(list: MapMarker[]) {
      markers = list;
    },
    /** The Nearshore's loop and where it is now (yaw 0 = flying north / −z). */
    setShip(path: readonly { x: number; z: number }[], at: { x: number; z: number; yaw: number } | null) {
      route = path;
      ship = at;
    },
    /** Redraws with the player at (x, z) facing `yaw` (0 = north / −z). Only while open. */
    update(x: number, z: number, yaw: number) {
      if (!open) return;
      const S = canvas.width;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(base, 0, 0, S, S);

      for (const island of archipelago.islands) {
        const { x: cx, z: cz } = island.terrain.center;
        const { u, v } = toMap(cx, cz - island.terrain.params.radius * 1.05, S);
        label(island.name.toUpperCase(), u, v - 8, 22, 700);
      }
      if (route.length > 1) {
        ctx.save();
        ctx.setLineDash([10, 9]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = p.route;
        ctx.beginPath();
        route.forEach((pt, i) => {
          const { u, v } = toMap(pt.x, pt.z, S);
          if (i === 0) ctx.moveTo(u, v);
          else ctx.lineTo(u, v);
        });
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
      if (ship) {
        const { u, v } = toMap(ship.x, ship.z, S);
        ctx.save();
        ctx.translate(u, v);
        ctx.rotate(-ship.yaw);
        ctx.beginPath();
        ctx.moveTo(0, -16);
        ctx.lineTo(5, 10);
        ctx.lineTo(0, 7);
        ctx.lineTo(-5, 10);
        ctx.closePath();
        ctx.fillStyle = p.ship;
        ctx.strokeStyle = p.labelShadow;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fill();
        ctx.restore();
        label('NEARSHORE', u, v - 22, 14, 700);
      }
      for (const m of markers) {
        const { u, v } = toMap(m.x, m.z, S);
        ctx.fillStyle = m.kind === 'site' ? p.site : p.coast;
        ctx.strokeStyle = p.labelShadow;
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (m.kind === 'site') {
          ctx.moveTo(u, v - 9);
          ctx.lineTo(u + 9, v);
          ctx.lineTo(u, v + 9);
          ctx.lineTo(u - 9, v);
        } else {
          ctx.arc(u, v, 6, 0, Math.PI * 2);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        label(m.label, u, v + 26, 15, 500);
      }

      // The player: an arrow pointing the way they face.
      const { u, v } = toMap(x, z, S);
      ctx.save();
      ctx.translate(u, v);
      ctx.rotate(-yaw);
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.lineTo(9, 10);
      ctx.lineTo(0, 5);
      ctx.lineTo(-9, 10);
      ctx.closePath();
      ctx.fillStyle = p.player;
      ctx.strokeStyle = p.labelShadow;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    },
  };
}

interface MapFrame {
  x0: number;
  z0: number;
  side: number;
}

/** The square of world the map shows: every island, with some sea around. */
function mapFrame(archipelago: Archipelago): MapFrame {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const island of archipelago.islands) {
    const { x, z } = island.terrain.center;
    const r = island.terrain.params.radius * 1.3 + 60;
    x0 = Math.min(x0, x - r);
    z0 = Math.min(z0, z - r);
    x1 = Math.max(x1, x + r);
    z1 = Math.max(z1, z + r);
  }
  const side = Math.max(x1 - x0, z1 - z0);
  return { x0: (x0 + x1) / 2 - side / 2, z0: (z0 + z1) / 2 - side / 2, side };
}

function paintTerrain(canvas: HTMLCanvasElement, archipelago: Archipelago, palette: Palette, frame: MapFrame): void {
  const p = palette.map;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const n = canvas.width;
  const cell = frame.side / n;
  const image = ctx.createImageData(n, n);
  const c = {
    deep: new THREE.Color(p.deep),
    shallow: new THREE.Color(p.shallow),
    sand: new THREE.Color(p.sand),
    low: new THREE.Color(p.low),
    high: new THREE.Color(p.high),
    peak: new THREE.Color(p.peak),
    trail: new THREE.Color(p.trail),
    coast: new THREE.Color(p.coast),
  };
  const out = new THREE.Color();
  const sun = new THREE.Vector3(-0.6, 0.6, -0.5).normalize();
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = frame.x0 + (i + 0.5) * cell;
      const z = frame.z0 + (j + 0.5) * cell;
      const h = archipelago.heightAt(x, z);
      if (h < 0) {
        out.copy(c.shallow).lerp(c.deep, THREE.MathUtils.smoothstep(-h, 0, 10));
        // A pale line where the sea meets the land.
        if (h > -0.6) out.lerp(c.coast, 0.5);
      } else {
        if (h < 2.2) out.copy(c.sand);
        else if (h < 30) out.copy(c.low).lerp(c.high, THREE.MathUtils.smoothstep(h, 4, 30));
        else out.copy(c.high).lerp(c.peak, THREE.MathUtils.smoothstep(h, 30, 60));
        const nrm = archipelago.normalAt(x, z);
        const shade = 0.55 + 0.6 * Math.max(0, nrm.x * sun.x + nrm.y * sun.y + nrm.z * sun.z);
        out.multiplyScalar(shade);
        if (archipelago.trailDistanceAt(x, z) < Math.max(1.6, cell * 0.55)) out.lerp(c.trail, 0.85);
      }
      const k = (j * n + i) * 4;
      // THREE.Color is linear; the canvas wants sRGB.
      const srgb = out.clone().convertLinearToSRGB();
      image.data[k] = Math.round(THREE.MathUtils.clamp(srgb.r, 0, 1) * 255);
      image.data[k + 1] = Math.round(THREE.MathUtils.clamp(srgb.g, 0, 1) * 255);
      image.data[k + 2] = Math.round(THREE.MathUtils.clamp(srgb.b, 0, 1) * 255);
      image.data[k + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

export type GameMap = ReturnType<typeof createMap>;

import { createRng } from './rng.ts';
import { clamp, lerp } from './noise.ts';

/**
 * Trail network: rough dirt roads from the beach up to the summit and the
 * other peaks. Planned with Dijkstra over a coarse grid, with a cost that
 * punishes steep grades, so trails switch back up steep slopes the way real
 * hiking trails do. Then smoothed and cut into the heightmap as a level tread
 * with banked shoulders.
 */

export interface TrailParams {
  /** Planning grid spacing, in meters. */
  gridSpacing: number;
  /** Trails that start on the beach, spread around the island. */
  trailheads: number;
  /** Peaks besides the summit that get a branch trail. */
  extraPeaks: number;
  /** Half-width of the flat tread, in meters. */
  halfWidth: number;
  /**
   * Steepest bank (rise over run) between the tread and the untouched ground.
   * Cuts and fills are graded back to this slope, like a real road cut.
   */
  bankSlope: number;
  /** Grade (rise over run) a trail is happy to climb. */
  comfortGrade: number;
  /** Grades above this are nearly forbidden. */
  maxGrade: number;
}

export const DEFAULT_TRAILS: TrailParams = {
  gridSpacing: 4,
  trailheads: 3,
  extraPeaks: 2,
  halfWidth: 1.7,
  bankSlope: 0.7,
  comfortGrade: 0.12,
  maxGrade: 0.42,
};

export interface TrailPoint {
  x: number;
  /** Height of the tread. */
  y: number;
  z: number;
}

export interface Trail {
  /** Points about 1 m apart; the first point is the trail's start. */
  points: TrailPoint[];
  /** main/trailhead start on a beach; peak and site trails branch off the network. */
  kind: 'main' | 'trailhead' | 'peak' | 'site';
}

export interface TrailNetwork {
  trails: Trail[];
  /** Beach ends of the trailhead trails (trails[0] is the main trail to the summit). */
  trailheads: TrailPoint[];
  summit: TrailPoint;
  peaks: TrailPoint[];
}

type HeightAt = (x: number, z: number) => number;

interface Grid {
  n: number;
  spacing: number;
  origin: number;
  h: Float32Array;
}

/** Trails stay above the surf line. */
const MIN_TRAIL_HEIGHT = 0.8;

export function planTrails(
  heightAt: HeightAt,
  size: number,
  seed: number,
  p: TrailParams,
  /** Escape sites that get a branch trail from the network (local frame). */
  destinations: readonly { x: number; z: number }[] = [],
): TrailNetwork {
  const n = Math.floor(size / p.gridSpacing) + 1;
  const origin = -size / 2;
  const h = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      h[iz * n + ix] = heightAt(origin + ix * p.gridSpacing, origin + iz * p.gridSpacing);
    }
  }
  const grid: Grid = { n, spacing: p.gridSpacing, origin, h };
  const world = (i: number) => ({
    x: origin + (i % n) * p.gridSpacing,
    z: origin + Math.floor(i / n) * p.gridSpacing,
  });

  // Summit = highest node.
  let summit = 0;
  for (let i = 1; i < h.length; i++) if (h[i]! > h[summit]!) summit = i;
  const s = world(summit);
  const summitH = h[summit]!;

  const connected = reachableFrom(grid, summit);
  const peaks = findPeaks(grid, summit, p.extraPeaks).filter((i) => connected[i]);
  const heads = findTrailheads(grid, s, seed, p.trailheads, connected);

  const onNetwork = new Uint8Array(n * n);
  const trails: Trail[] = [];
  /** `junction` = which end touches the existing network (its height is pinned to match). */
  const addTrail = (path: number[], kind: Trail['kind'], junction: 'start' | 'end' | null) => {
    if (path.length < 2) return;
    const pts = resample(chaikin(path.map(world), 3), 1);
    const startPin = junction === 'start' ? networkHeightAt(trails, pts[0]!) : null;
    const endPin = junction === 'end' ? networkHeightAt(trails, pts[pts.length - 1]!) : null;
    for (const i of path) onNetwork[i] = 1;
    trails.push({ points: profile(pts, heightAt, startPin, endPin), kind });
  };

  // Main trail: first trailhead up to the summit.
  if (heads.length > 0) {
    const path = shortestPath(grid, [summit], heads[0]!, p, onNetwork);
    if (path) addTrail(path.reverse(), 'main', null);
  }
  // Other trailheads climb until they meet the network.
  for (const head of heads.slice(1)) {
    const path = shortestPath(grid, networkNodes(onNetwork), head, p, onNetwork);
    if (path) addTrail(path.reverse(), 'trailhead', 'end');
  }
  // Branches from the network out to the other peaks.
  for (const peak of peaks) {
    const path = shortestPath(grid, networkNodes(onNetwork), peak, p, onNetwork);
    if (path) addTrail(path, 'peak', 'start');
  }

  // Branches out to the escape sites (cliff top, canopy clearing, lagoon shore).
  for (const d of destinations) {
    const target = nearestConnected(grid, connected, d);
    if (target === null || onNetwork[target]) continue;
    const path = shortestPath(grid, networkNodes(onNetwork), target, p, onNetwork);
    if (path) addTrail(path, 'site', 'start');
  }

  return {
    trails,
    trailheads: trails.filter((t) => t.kind === 'main' || t.kind === 'trailhead').map((t) => t.points[0]!),
    summit: { x: s.x, y: summitH, z: s.z },
    peaks: peaks.map((i) => ({ ...world(i), y: h[i]! })),
  };
}

export interface TrailRouter {
  /**
   * Least-cost walking route from the nearest of `from` to `to` (both
   * snapped to the planning grid), as grid points from the reached source to
   * `to`; null if there is none. Routes prefer trail already marked.
   */
  route(from: readonly { x: number; z: number }[], to: { x: number; z: number }): { x: number; z: number }[] | null;
  /** Marks a laid trail, so later routes are drawn to share it. */
  mark(points: readonly { x: number; z: number }[]): void;
}

/** The trail planner's grid search on its own, for networks laid out by hand (a massif's paths). */
export function createTrailRouter(heightAt: HeightAt, size: number, p: TrailParams): TrailRouter {
  const n = Math.floor(size / p.gridSpacing) + 1;
  const origin = -size / 2;
  const h = new Float32Array(n * n);
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) h[iz * n + ix] = heightAt(origin + ix * p.gridSpacing, origin + iz * p.gridSpacing);
  }
  const grid: Grid = { n, spacing: p.gridSpacing, origin, h };
  const onNetwork = new Uint8Array(n * n);
  const node = (q: { x: number; z: number }) =>
    clamp(Math.round((q.z - origin) / p.gridSpacing), 1, n - 2) * n + clamp(Math.round((q.x - origin) / p.gridSpacing), 1, n - 2);
  const world = (i: number) => ({ x: origin + (i % n) * p.gridSpacing, z: origin + Math.floor(i / n) * p.gridSpacing });
  return {
    route(from, to) {
      const path = shortestPath(grid, [...new Set(from.map(node))], node(to), p, onNetwork);
      return path ? path.map(world) : null;
    },
    mark(points) {
      for (const q of points) onNetwork[node(q)] = 1;
    },
  };
}

/** Grid node nearest to a point that is reachable land, searching outward a little. */
function nearestConnected(grid: Grid, connected: Uint8Array, at: { x: number; z: number }): number | null {
  const { n, spacing, origin } = grid;
  const cx = Math.round((at.x - origin) / spacing);
  const cz = Math.round((at.z - origin) / spacing);
  let best: number | null = null;
  let bestD = Infinity;
  const reach = 6;
  for (let dz = -reach; dz <= reach; dz++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const ix = cx + dx;
      const iz = cz + dz;
      if (ix < 1 || iz < 1 || ix >= n - 1 || iz >= n - 1) continue;
      const i = iz * n + ix;
      if (!connected[i]) continue;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}

function networkNodes(onNetwork: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < onNetwork.length; i++) if (onNetwork[i]) out.push(i);
  return out;
}

/** Tread height of the nearest existing trail point (for joining branches). */
function networkHeightAt(trails: readonly Trail[], at: { x: number; z: number }): number | null {
  let best = Infinity;
  let y: number | null = null;
  for (const t of trails) {
    for (const q of t.points) {
      const d = (q.x - at.x) ** 2 + (q.z - at.z) ** 2;
      if (d < best) {
        best = d;
        y = q.y;
      }
    }
  }
  return y;
}

/** Local maxima well up the island, away from the summit and each other. */
function findPeaks(grid: Grid, summit: number, count: number): number[] {
  const { n, h } = grid;
  const summitH = h[summit]!;
  const r = Math.round(28 / grid.spacing);
  const minSep = 70 / grid.spacing;
  const candidates: number[] = [];
  for (let iz = r; iz < n - r; iz++) {
    for (let ix = r; ix < n - r; ix++) {
      const i = iz * n + ix;
      const v = h[i]!;
      if (v < Math.max(12, summitH * 0.15) || i === summit) continue;
      let isMax = true;
      for (let dz = -r; dz <= r && isMax; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if ((dx || dz) && h[(iz + dz) * n + ix + dx]! > v) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) candidates.push(i);
    }
  }
  candidates.sort((a, b) => h[b]! - h[a]!);
  const chosen: number[] = [];
  const sep = (a: number, b: number) => Math.hypot((a % n) - (b % n), Math.floor(a / n) - Math.floor(b / n));
  for (const c of candidates) {
    if (chosen.length >= count) break;
    if (sep(c, summit) < minSep || chosen.some((o) => sep(c, o) < minSep)) continue;
    chosen.push(c);
  }
  return chosen;
}

/** Gentle beach spots spread evenly around the summit. */
function findTrailheads(
  grid: Grid,
  summit: { x: number; z: number },
  seed: number,
  count: number,
  connected: Uint8Array,
): number[] {
  const { n, h, spacing, origin } = grid;
  const rng = createRng(seed);
  const start = rng.next() * Math.PI * 2;
  const candidates: { i: number; angle: number; dist: number }[] = [];
  for (let iz = 1; iz < n - 1; iz++) {
    for (let ix = 1; ix < n - 1; ix++) {
      const i = iz * n + ix;
      const v = h[i]!;
      if (v < 1.0 || v > 4.5 || !connected[i]) continue;
      const gx = (h[i + 1]! - h[i - 1]!) / (2 * spacing);
      const gz = (h[i + n]! - h[i - n]!) / (2 * spacing);
      if (Math.hypot(gx, gz) > 0.25) continue;
      const x = origin + ix * spacing - summit.x;
      const z = origin + iz * spacing - summit.z;
      candidates.push({ i, angle: Math.atan2(z, x), dist: Math.hypot(x, z) });
    }
  }
  const heads: number[] = [];
  for (let k = 0; k < count; k++) {
    const bearing = start + (k * Math.PI * 2) / count;
    let best: (typeof candidates)[number] | null = null;
    for (const c of candidates) {
      const off = Math.abs(Math.atan2(Math.sin(c.angle - bearing), Math.cos(c.angle - bearing)));
      if (off > 0.6) continue;
      // Furthest out along the bearing = nearest the sea.
      if (!best || c.dist > best.dist) best = c;
    }
    if (best) heads.push(best.i);
  }
  return heads;
}

/** Land nodes connected to `start` (sandbars and islets cut off by water are excluded). */
function reachableFrom(grid: Grid, start: number): Uint8Array {
  const { n, h } = grid;
  const seen = new Uint8Array(n * n);
  const stack = [start];
  seen[start] = 1;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const ix = i % n;
    const iz = (i - ix) / n;
    for (const [dx, dz] of NEIGHBORS) {
      const jx = ix + dx;
      const jz = iz + dz;
      if (jx < 1 || jz < 1 || jx >= n - 1 || jz >= n - 1) continue;
      const j = jz * n + jx;
      if (seen[j] || h[j]! < MIN_TRAIL_HEIGHT) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return seen;
}

/** The 16 grid moves (incl. knight moves), ordered by angle so ±1 index ≈ ±22.5°. */
const NEIGHBORS: readonly (readonly [number, number])[] = (
  [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
    [2, 1], [2, -1], [-2, 1], [-2, -1],
    [1, 2], [1, -2], [-1, 2], [-1, -2],
  ] as const
)
  .slice()
  .sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
const DIRS = NEIGHBORS.length;
/** Max heading change per step, in NEIGHBORS indices (2 ≈ 45°). Hairpins become arcs. */
const MAX_TURN = 2;
/** Cost per index of heading change, in meters, so trails don't wiggle. */
const TURN_COST = 0.6;

/**
 * A* from any of `sources` to `target` over (grid node, heading) states, so a
 * trail can't turn more than MAX_TURN per step: switchbacks come out as wide
 * arcs whose legs don't overlap. Returns node indices from the reached source
 * to the target, or null if unreachable.
 */
function shortestPath(
  grid: Grid,
  sources: readonly number[],
  target: number,
  p: TrailParams,
  onNetwork: Uint8Array,
): number[] | null {
  const { n, h, spacing } = grid;
  const dist = new Float64Array(n * n * DIRS).fill(Infinity);
  const prev = new Int32Array(n * n * DIRS).fill(-1);
  const heap = new MinHeap();
  const tx = target % n;
  const tz = (target - tx) / n;
  // Every step costs at least its length, so straight-line distance is admissible.
  const heuristic = (i: number) => {
    const ix = i % n;
    return Math.hypot(ix - tx, (i - ix) / n - tz) * spacing;
  };
  for (const s of sources) {
    for (let d = 0; d < DIRS; d++) {
      dist[s * DIRS + d] = 0;
      heap.push(heuristic(s), s * DIRS + d);
    }
  }

  let reached = -1;
  while (heap.size > 0) {
    const [f, state] = heap.pop();
    const i = Math.floor(state / DIRS);
    const dir = state - i * DIRS;
    const g = dist[state]!;
    if (f > g + heuristic(i) + 1e-9) continue;
    if (i === target) {
      reached = state;
      break;
    }
    const ix = i % n;
    const iz = (i - ix) / n;
    const hi = h[i]!;
    for (let turn = -MAX_TURN; turn <= MAX_TURN; turn++) {
      const nd = (dir + turn + DIRS) % DIRS;
      const [dx, dz] = NEIGHBORS[nd]!;
      const jx = ix + dx;
      const jz = iz + dz;
      if (jx < 1 || jz < 1 || jx >= n - 1 || jz >= n - 1) continue;
      const j = jz * n + jx;
      const hj = h[j]!;
      if (hj < MIN_TRAIL_HEIGHT) continue;
      const run = Math.sqrt(dx * dx + dz * dz) * spacing;
      const grade = Math.abs(hj - hi) / run;
      // Steepness of the hillside itself: trails along cliffs need deep cuts.
      const sx = (h[j + 1]! - h[j - 1]!) / (2 * spacing);
      const sz = (h[j + n]! - h[j - n]!) / (2 * spacing);
      const side = Math.sqrt(sx * sx + sz * sz);
      let cost = run * (1 + (grade / p.comfortGrade) ** 2 * 1.5 + Math.max(0, side - 0.5) * 3);
      if (grade > p.maxGrade) cost *= 40;
      // Mildly prefer reusing existing trail so branches merge.
      if (onNetwork[j] && onNetwork[i]) cost *= 0.5;
      cost += Math.abs(turn) * TURN_COST;
      const next = j * DIRS + nd;
      const ng = g + cost;
      if (ng < dist[next]!) {
        dist[next] = ng;
        prev[next] = state;
        heap.push(ng + heuristic(j), next);
      }
    }
  }

  if (reached < 0) return null;
  const path: number[] = [];
  for (let s = reached; s !== -1; s = prev[s]!) path.push(Math.floor(s / DIRS));
  return path.reverse();
}

/** Corner cutting that keeps both endpoints. */
export function chaikin(pts: { x: number; z: number }[], iterations: number): { x: number; z: number }[] {
  let cur = pts;
  for (let k = 0; k < iterations && cur.length > 2; k++) {
    const next = [cur[0]!];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i]!;
      const b = cur[i + 1]!;
      next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    next.push(cur[cur.length - 1]!);
    cur = next;
  }
  return cur;
}

/** Evenly spaced points along a polyline. */
export function resample(pts: { x: number; z: number }[], step: number): { x: number; z: number }[] {
  const out = [pts[0]!];
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let t = step - carry;
    while (t <= len) {
      out.push({ x: lerp(a.x, b.x, t / len), z: lerp(a.z, b.z, t / len) });
      t += step;
    }
    carry = len - (t - step);
  }
  const last = pts[pts.length - 1]!;
  const tail = out[out.length - 1]!;
  // Always end exactly on the last point, without leaving a tiny final segment.
  if (Math.hypot(last.x - tail.x, last.z - tail.z) > step * 0.5 || out.length === 1) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

/**
 * Tread heights: the ground along the trail, smoothed so the road doesn't
 * bump (cutting through crests, filling dips). Both ends stay on the ground
 * (or on the trail they join), so the summit isn't dug out.
 */
export function profile(
  pts: { x: number; z: number }[],
  heightAt: HeightAt,
  startPin: number | null,
  endPin: number | null,
): TrailPoint[] {
  const ground = pts.map((q) => heightAt(q.x, q.z));
  const last = ground.length - 1;
  let ys = ground.slice();
  ys[0] = startPin ?? ground[0]!;
  ys[last] = endPin ?? ground[last]!;
  // Past the ends, mirror the trend (odd reflection) so the pinned ends don't
  // pull the profile into a step.
  const at = (v: number[], i: number): number =>
    i < 0 ? 2 * v[0]! - v[Math.min(-i, last)]! : i > last ? 2 * v[last]! - v[Math.max(2 * last - i, 0)]! : v[i]!;
  const window = 4;
  for (let it = 0; it < 10; it++) {
    const next = ys.slice();
    for (let i = 1; i < last; i++) {
      let sum = 0;
      for (let k = -window; k <= window; k++) sum += at(ys, i + k);
      next[i] = sum / (window * 2 + 1);
    }
    ys = next;
  }
  return pts.map((q, i) => ({ x: q.x, y: Math.max(ys[i]!, MIN_TRAIL_HEIGHT - 0.3), z: q.z }));
}

/**
 * Cuts the trails into a row-major heightmap in place and returns the distance
 * from every vertex to the nearest trail centerline (capped at `maxDistance`).
 */
export function carveTrails(
  heights: Float32Array,
  res: number,
  cellSize: number,
  origin: number,
  trails: readonly Trail[],
  p: TrailParams,
  maxDistance: number,
  /** Bank slope by position, where it isn't `p.bankSlope` everywhere (cliff ledges). */
  bankSlopeAt?: (x: number, z: number) => number,
): Float32Array {
  const dist = new Float32Array(res * res).fill(maxDistance);
  const tread = new Float32Array(res * res);
  for (const trail of trails) {
    const pts = trail.points;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s]!;
      const b = pts[s + 1]!;
      const minX = Math.max(0, Math.floor((Math.min(a.x, b.x) - maxDistance - origin) / cellSize));
      const maxX = Math.min(res - 1, Math.ceil((Math.max(a.x, b.x) + maxDistance - origin) / cellSize));
      const minZ = Math.max(0, Math.floor((Math.min(a.z, b.z) - maxDistance - origin) / cellSize));
      const maxZ = Math.min(res - 1, Math.ceil((Math.max(a.z, b.z) + maxDistance - origin) / cellSize));
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1;
      for (let iz = minZ; iz <= maxZ; iz++) {
        const z = origin + iz * cellSize;
        for (let ix = minX; ix <= maxX; ix++) {
          const x = origin + ix * cellSize;
          const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / len2, 0, 1);
          const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
          const i = iz * res + ix;
          if (d < dist[i]!) {
            dist[i] = d;
            tread[i] = lerp(a.y, b.y, t);
          }
        }
      }
    }
  }
  // Keep the tread level one cell past its edge, so bilinear sampling between
  // grid vertices never tilts it. Beyond that, the ground is graded into a
  // cone around the tread: nothing rises or drops faster than bankSlope.
  const inner = p.halfWidth + cellSize * 0.75;
  for (let i = 0; i < heights.length; i++) {
    const d = dist[i]!;
    if (d >= maxDistance) continue;
    const t = tread[i]!;
    if (d <= inner) {
      heights[i] = t;
      continue;
    }
    const bank = bankSlopeAt ? bankSlopeAt(origin + (i % res) * cellSize, origin + Math.floor(i / res) * cellSize) : p.bankSlope;
    const reach = (d - inner) * bank;
    heights[i] = clamp(heights[i]!, t - reach, t + reach);
  }
  return dist;
}

/** Binary min-heap of (priority, value) pairs. */
class MinHeap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, value: number): void {
    const k = this.keys;
    const v = this.values;
    let i = k.length;
    k.push(key);
    v.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (k[parent]! <= key) break;
      k[i] = k[parent]!;
      v[i] = v[parent]!;
      i = parent;
    }
    k[i] = key;
    v[i] = value;
  }

  pop(): [number, number] {
    const k = this.keys;
    const v = this.values;
    const topK = k[0]!;
    const topV = v[0]!;
    const lastK = k.pop()!;
    const lastV = v.pop()!;
    if (k.length > 0) {
      let i = 0;
      const len = k.length;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= len) break;
        const r = l + 1;
        const c = r < len && k[r]! < k[l]! ? r : l;
        if (k[c]! >= lastK) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lastK;
      v[i] = lastV;
    }
    return [topK, topV];
  }
}

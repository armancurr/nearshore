import { Vector3 } from 'three';

/** Fixed views for repeatable local measurements with seed 1. */
export function benchmarkView(name: string | null) {
  switch (name) {
    case 'shore':
      return { from: new Vector3(-44, 14, -430), to: new Vector3(-74, 4, -450) };
    case 'inland':
      return { from: new Vector3(20, 50, 3), to: new Vector3(-35, 29, -38) };
    case 'ocean':
      return { from: new Vector3(1300, 4, 1300), to: new Vector3(1320, 0, 1320) };
    default:
      return null;
  }
}

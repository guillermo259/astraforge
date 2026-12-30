/**
 * Procedural scenery scattered with InstancedMesh around and under each asteroid:
 * boulders, hanging crystals and rim beacons. Nothing sits on the buildable cells.
 */
import * as THREE from 'three';
import type { IslandDef } from '../core/Types.ts';
import { rockMaps, withPanelDetail, withSurfaceMaps } from './pbrTextures.ts';
import { NO_MIRROR_LAYER } from './DeckReflection.ts';

/** Small seeded generator, so every player sees the same rocks */
function random(seed: string): () => number {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Geometries {
  boulder: THREE.BufferGeometry;
  crystal: THREE.BufferGeometry;
  post: THREE.BufferGeometry;
  tip: THREE.BufferGeometry;
}

let geometries: Geometries | null = null;

function sharedGeometries(): Geometries {
  if (geometries) return geometries;
  const boulder = new THREE.IcosahedronGeometry(1, 0);
  const pos = boulder.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    // Displace by position, not index, so shared corners stay welded
    v.multiplyScalar(0.8 + Math.abs(Math.sin(v.x * 5.1 + v.y * 3.7 + v.z * 4.3)) * 0.42);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  boulder.computeVertexNormals();
  geometries = {
    boulder,
    crystal: new THREE.ConeGeometry(0.09, 0.55, 5).rotateX(Math.PI),
    post: new THREE.CylinderGeometry(0.022, 0.036, 0.24, 6),
    tip: new THREE.SphereGeometry(0.042, 8, 6),
  };
  return geometries;
}

const materials = new Map<string, Record<'rock' | 'crystal' | 'post' | 'tip', THREE.Material>>();

function islandMaterials(isl: IslandDef) {
  let set = materials.get(isl.id);
  if (!set) {
    const accent = new THREE.Color(isl.accentColor);
    set = {
      rock: withSurfaceMaps(
        new THREE.MeshStandardMaterial({ color: new THREE.Color(isl.rockColor).multiplyScalar(1.5), metalness: 0.15 }),
        rockMaps(),
      ),
      crystal: new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.5, roughness: 0.15, flatShading: true }),
      post: withPanelDetail(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6, metalness: 0.8 })),
      tip: new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 2.6 }),
    };
    materials.set(isl.id, set);
  }
  return set;
}

export function createIslandDecor(isl: IslandDef): THREE.Group {
  const group = new THREE.Group();
  const geo = sharedGeometries();
  const mat = islandMaterials(isl);
  const rnd = random(isl.id);
  const x0 = isl.minX - 0.5;
  const x1 = isl.maxX + 0.5;
  const z0 = isl.minZ - 0.5;
  const z1 = isl.maxZ + 0.5;
  // Each edge: start, direction along it, outward normal, length
  const edges = [
    { x: x0, z: z0, dx: 1, dz: 0, ox: 0, oz: -1, length: x1 - x0 },
    { x: x1, z: z0, dx: 0, dz: 1, ox: 1, oz: 0, length: z1 - z0 },
    { x: x1, z: z1, dx: -1, dz: 0, ox: 0, oz: 1, length: x1 - x0 },
    { x: x0, z: z1, dx: 0, dz: -1, ox: -1, oz: 0, length: z1 - z0 },
  ];

  const boulders: THREE.Matrix4[] = [];
  const crystals: THREE.Matrix4[] = [];
  const posts: THREE.Matrix4[] = [];
  const tips: THREE.Matrix4[] = [];
  const pose = new THREE.Object3D();
  const push = (list: THREE.Matrix4[], x: number, y: number, z: number, sx: number, sy = sx, sz = sx, tumble = 0) => {
    pose.position.set(x, y, z);
    pose.scale.set(sx, sy, sz);
    pose.rotation.set(rnd() * tumble, rnd() * Math.PI * 2, rnd() * tumble);
    pose.updateMatrix();
    list.push(pose.matrix.clone());
  };

  for (const e of edges) {
    const at = (t: number, out: number) => [e.x + e.dx * t + e.ox * out, e.z + e.dz * t + e.oz * out] as const;
    for (let t = 0.2; t < e.length; t += 0.32 + rnd() * 0.3) {
      const size = 0.1 + rnd() * rnd() * 0.3;
      const [x, z] = at(t, 0.02 + rnd() * 0.2);
      // Boulders cling below the deck so they never hide a building
      push(boulders, x, -size * 1.15 - rnd() * 0.5, z, size, size * (0.7 + rnd() * 0.5), size, 3);
    }
    for (let t = 0.8; t < e.length; t += 1.3 + rnd() * 1.4) {
      const [x, z] = at(t, 0.08 + rnd() * 0.16);
      const size = 0.6 + rnd() * 0.9;
      push(crystals, x, -0.55 - rnd() * 0.7, z, size, size, size, 0.45);
    }
    const count = Math.max(1, Math.round(e.length / 4));
    for (let i = 0; i < count; i++) {
      const [x, z] = at((i / count) * e.length, 0.1);
      push(posts, x, 0.02, z, 1);
      push(tips, x, 0.17, z, 1);
    }
  }
  const area = (x1 - x0) * (z1 - z0);
  for (let i = 0; i < area / 7; i++) {
    const size = 0.25 + rnd() * 0.5;
    push(boulders, x0 + 0.6 + rnd() * (x1 - x0 - 1.2), -0.9 - rnd() * 1.1, z0 + 0.6 + rnd() * (z1 - z0 - 1.2), size, size * 1.4, size, 3);
  }

  // Scenery casts no shadows: it hangs outside and below the decks
  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, list: THREE.Matrix4[], layer: number) => {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.layers.set(layer);
    group.add(mesh);
  };
  instanced(geo.boulder, mat.rock, boulders, NO_MIRROR_LAYER);
  instanced(geo.crystal, mat.crystal, crystals, NO_MIRROR_LAYER);
  instanced(geo.post, mat.post, posts, 0);
  instanced(geo.tip, mat.tip, tips, 0);
  return group;
}

/** Releases instance buffers; geometries and materials are shared and stay cached */
export function disposeDecor(group: THREE.Group): void {
  for (const child of group.children) (child as THREE.InstancedMesh).dispose();
  group.clear();
}

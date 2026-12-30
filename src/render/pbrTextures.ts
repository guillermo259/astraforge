/**
 * Procedural, tileable PBR maps (albedo, normal, roughness). Built in code so the game
 * downloads nothing and has no texture licences to track.
 */
import * as THREE from 'three';

export interface PbrMaps {
  map?: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
}

interface Surface {
  height: number;
  albedo: number;
  roughness: number;
}

function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Value noise that repeats every `period` cells, so textures tile without seams */
function noiseField(period: number, seed: number) {
  // Each lattice corner feeds many pixels. Duplicate the wrap edge once at bake time.
  const stride = period + 1;
  const grid = new Float64Array(stride * stride);
  for (let y = 0; y <= period; y++) {
    for (let x = 0; x <= period; x++) grid[y * stride + x] = hash(x % period, y % period, seed);
  }
  return (u: number, v: number) => {
    const x = u * period;
    const y = v * period;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = smooth(x - x0);
    const ty = smooth(y - y0);
    const i = y0 * stride + x0;
    const j = i + stride;
    const top = grid[i] + (grid[i + 1] - grid[i]) * tx;
    const bottom = grid[j] + (grid[j + 1] - grid[j]) * tx;
    return top + (bottom - top) * ty;
  };
}

function fbmField(period: number, seed: number) {
  const fields = Array.from({ length: 4 }, (_, octave) => noiseField(period << octave, seed + octave));
  return (u: number, v: number) => {
    let sum = 0;
    let amplitude = 0.5;
    for (const field of fields) {
      sum += field(u, v) * amplitude;
      amplitude *= 0.5;
    }
    return sum / 0.9375;
  };
}

/** 1 on a thin random scratch, 0 elsewhere */
function scratchMask(size: number, count: number, seed: number): Float32Array {
  const mask = new Float32Array(size * size);
  for (let i = 0; i < count; i++) {
    let x = hash(i, 1, seed) * size;
    let y = hash(i, 2, seed) * size;
    const angle = hash(i, 3, seed) * Math.PI * 2;
    const length = 10 + hash(i, 4, seed) * size * 0.16;
    for (let s = 0; s < length; s++) {
      x += Math.cos(angle);
      y += Math.sin(angle);
      const px = ((Math.round(x) % size) + size) % size;
      const py = ((Math.round(y) % size) + size) % size;
      mask[py * size + px] = 1 - s / length;
    }
  }
  return mask;
}

function texture(data: Uint8Array<ArrayBuffer>, size: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function bake(
  size: number,
  normalStrength: number,
  withAlbedo: boolean,
  sample: (x: number, y: number) => Surface,
): PbrMaps {
  const height = new Float32Array(size * size);
  const albedo = withAlbedo ? new Uint8Array(size * size * 4) : null;
  const rough = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const s = sample(x, y);
      height[i] = s.height;
      const offset = i * 4;
      if (albedo) {
        albedo[offset] = albedo[offset + 1] = albedo[offset + 2] = Math.round(clamp01(s.albedo) * 255);
        albedo[offset + 3] = 255;
      }
      rough[offset] = rough[offset + 1] = rough[offset + 2] = Math.round(clamp01(s.roughness) * 255);
      rough[offset + 3] = 255;
    }
  }

  const normal = new Uint8Array(size * size * 4);
  const h = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  const n = new THREE.Vector3();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      n.set((h(x - 1, y) - h(x + 1, y)) * normalStrength, (h(x, y - 1) - h(x, y + 1)) * normalStrength, 1).normalize();
      const i = (y * size + x) * 4;
      normal[i] = Math.round((n.x * 0.5 + 0.5) * 255);
      normal[i + 1] = Math.round((n.y * 0.5 + 0.5) * 255);
      normal[i + 2] = Math.round((n.z * 0.5 + 0.5) * 255);
      normal[i + 3] = 255;
    }
  }

  return {
    // Albedo is a detail multiplier for the material colour, so it is not sRGB-decoded
    map: albedo ? texture(albedo, size) : undefined,
    normalMap: texture(normal, size),
    roughnessMap: texture(rough, size),
  };
}

/** Deck plating: one plate per grid cell, 4 × 4 cells per tile */
function createDeck(): PbrMaps {
  const size = 512;
  const plate = size / 4;
  const scratches = scratchMask(size, 140, 31);
  const grimeAt = fbmField(6, 1);
  const grainAt = noiseField(128, 2);
  return bake(size, 2.4, true, (x, y) => {
    const u = x / size;
    const v = y / size;
    const px = x % plate;
    const py = y % plate;
    const edge = Math.min(px, plate - 1 - px, py, plate - 1 - py);
    const bevel = clamp01(edge / 5);
    const rivet = clamp01(1 - Math.hypot(Math.min(px, plate - 1 - px) - 13, Math.min(py, plate - 1 - py) - 13) / 4);
    const tone = hash(Math.floor(x / plate), Math.floor(y / plate), 7) - 0.5;
    const grime = grimeAt(u, v);
    const scratch = scratches[y * size + x];
    return {
      height: bevel + rivet * 0.7 + grainAt(u, v) * 0.07,
      albedo: (0.82 + tone * 0.14) * (0.8 + grime * 0.36) * (0.5 + bevel * 0.5) + rivet * 0.12 + scratch * 0.14,
      roughness: bevel < 1 ? 0.92 : 0.34 + grime * 0.42 + tone * 0.12 - scratch * 0.2,
    };
  });
}

/** Asteroid rock */
function createRock(): PbrMaps {
  const size = 256;
  const lumpsAt = fbmField(4, 11);
  const grainAt = fbmField(24, 12);
  const crackAt = fbmField(5, 13);
  return bake(size, 9, true, (x, y) => {
    const u = x / size;
    const v = y / size;
    const lumps = lumpsAt(u, v);
    const grain = grainAt(u, v);
    const crack = clamp01(1 - Math.abs(crackAt(u, v) - 0.5) * 22);
    return {
      height: lumps * 0.8 + grain * 0.25 - crack * 0.18,
      albedo: 0.45 + lumps * 0.6 + (grain - 0.5) * 0.35 - crack * 0.25,
      roughness: 0.82 + grain * 0.18,
    };
  });
}

/** Machine hull detail: grooves, bolts and wear (no albedo, so paint colours stay) */
function createPanel(): PbrMaps {
  const size = 256;
  const panel = size / 2;
  const scratches = scratchMask(size, 60, 53);
  const wearAt = fbmField(5, 21);
  const grainAt = noiseField(64, 22);
  return bake(size, 1.6, false, (x, y) => {
    const u = x / size;
    const v = y / size;
    const px = x % panel;
    const py = y % panel;
    const groove = clamp01((Math.min(px, panel - 1 - px, py, panel - 1 - py) - 1) / 3);
    const bolt = clamp01(1 - Math.hypot(Math.min(px, panel - 1 - px) - 12, Math.min(py, panel - 1 - py) - 12) / 4);
    const wear = wearAt(u, v);
    return {
      height: groove + bolt * 0.8 + grainAt(u, v) * 0.05,
      albedo: 1,
      roughness: groove < 1 ? 1 : 0.55 + wear * 0.55 - scratches[y * size + x] * 0.25,
    };
  });
}

const cache = new Map<string, PbrMaps>();

function cached(key: string, create: () => PbrMaps): PbrMaps {
  let maps = cache.get(key);
  if (!maps) {
    maps = create();
    cache.set(key, maps);
  }
  return maps;
}

export const deckMaps = (): PbrMaps => cached('deck', createDeck);
export const rockMaps = (): PbrMaps => cached('rock', createRock);
export const panelMaps = (): PbrMaps => cached('panel', createPanel);

const surfaces = {
  deck: deckMaps,
  panel: panelMaps,
  rock: rockMaps,
  crystalBase: () => {
    const { map, normalMap } = rockMaps();
    return { map, normalMap };
  },
};
type SurfaceKind = keyof typeof surfaces;

// Kept outside userData: Material.clone() would serialise textures stored there
const attached = new WeakMap<THREE.MeshStandardMaterial, SurfaceKind>();
const registry = new Set<WeakRef<THREE.MeshStandardMaterial>>();
const cleanup = new FinalizationRegistry<WeakRef<THREE.MeshStandardMaterial>>(ref => registry.delete(ref));
let detailEnabled = true;

export function surfaceKind(material: THREE.MeshStandardMaterial) {
  return attached.get(material);
}

function apply(material: THREE.MeshStandardMaterial): void {
  const maps: Partial<PbrMaps> | null = detailEnabled ? surfaces[attached.get(material)!]() : null;
  material.map = maps?.map ?? null;
  material.normalMap = maps?.normalMap ?? null;
  material.roughnessMap = maps?.roughnessMap ?? null;
  material.needsUpdate = true;
}

/** Gives a material surface maps that the low preset can strip again */
export function withSurfaceMaps<T extends THREE.MeshStandardMaterial>(material: T, kind: SurfaceKind): T {
  attached.set(material, kind);
  const ref = new WeakRef(material);
  registry.add(ref);
  cleanup.register(material, ref);
  apply(material);
  return material;
}

export function setSurfaceDetail(enabled: boolean): void {
  if (enabled === detailEnabled) return;
  detailEnabled = enabled;
  for (const ref of registry) {
    const material = ref.deref();
    if (material) apply(material);
    else registry.delete(ref);
  }
}

/** Adds the hull detail to a painted material */
export function withPanelDetail<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.normalScale.set(0.55, 0.55);
  return withSurfaceMaps(material, 'panel');
}

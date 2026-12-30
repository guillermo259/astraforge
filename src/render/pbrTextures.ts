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
function noise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(x - x0);
  const ty = smooth(y - y0);
  const at = (i: number, j: number) => hash((x0 + i) % period, (y0 + j) % period, seed);
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * tx;
  const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * tx;
  return top + (bottom - top) * ty;
}

function fbm(u: number, v: number, period: number, seed: number): number {
  let sum = 0;
  let amplitude = 0.5;
  for (let octave = 0; octave < 4; octave++) {
    sum += noise(u, v, period << octave, seed + octave) * amplitude;
    amplitude *= 0.5;
  }
  return sum / 0.9375;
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
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const s = sample(x, y);
      height[i] = s.height;
      albedo.fill(Math.round(clamp01(s.albedo) * 255), i * 4, i * 4 + 3);
      albedo[i * 4 + 3] = 255;
      rough.fill(Math.round(clamp01(s.roughness) * 255), i * 4, i * 4 + 3);
      rough[i * 4 + 3] = 255;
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
    map: withAlbedo ? texture(albedo, size) : undefined,
    normalMap: texture(normal, size),
    roughnessMap: texture(rough, size),
  };
}

/** Deck plating: one plate per grid cell, 4 × 4 cells per tile */
function createDeck(): PbrMaps {
  const size = 512;
  const plate = size / 4;
  const scratches = scratchMask(size, 140, 31);
  return bake(size, 2.4, true, (x, y) => {
    const u = x / size;
    const v = y / size;
    const px = x % plate;
    const py = y % plate;
    const edge = Math.min(px, plate - 1 - px, py, plate - 1 - py);
    const bevel = clamp01(edge / 5);
    const rivet = clamp01(1 - Math.hypot(Math.min(px, plate - 1 - px) - 13, Math.min(py, plate - 1 - py) - 13) / 4);
    const tone = hash(Math.floor(x / plate), Math.floor(y / plate), 7) - 0.5;
    const grime = fbm(u, v, 6, 1);
    const scratch = scratches[y * size + x];
    return {
      height: bevel + rivet * 0.7 + noise(u, v, 128, 2) * 0.07,
      albedo: (0.82 + tone * 0.14) * (0.8 + grime * 0.36) * (0.5 + bevel * 0.5) + rivet * 0.12 + scratch * 0.14,
      roughness: bevel < 1 ? 0.92 : 0.34 + grime * 0.42 + tone * 0.12 - scratch * 0.2,
    };
  });
}

/** Asteroid rock */
function createRock(): PbrMaps {
  const size = 256;
  return bake(size, 9, true, (x, y) => {
    const u = x / size;
    const v = y / size;
    const lumps = fbm(u, v, 4, 11);
    const grain = fbm(u, v, 24, 12);
    const crack = clamp01(1 - Math.abs(fbm(u, v, 5, 13) - 0.5) * 22);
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
  return bake(size, 1.6, false, (x, y) => {
    const u = x / size;
    const v = y / size;
    const px = x % panel;
    const py = y % panel;
    const groove = clamp01((Math.min(px, panel - 1 - px, py, panel - 1 - py) - 1) / 3);
    const bolt = clamp01(1 - Math.hypot(Math.min(px, panel - 1 - px) - 12, Math.min(py, panel - 1 - py) - 12) / 4);
    const wear = fbm(u, v, 5, 21);
    return {
      height: groove + bolt * 0.8 + noise(u, v, 64, 22) * 0.05,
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

type SurfaceMaps = Partial<PbrMaps>;

// Kept outside userData: Material.clone() would serialise textures stored there
const attached = new WeakMap<THREE.MeshStandardMaterial, SurfaceMaps>();
const registry = new Set<WeakRef<THREE.MeshStandardMaterial>>();
let detailEnabled = true;

function apply(material: THREE.MeshStandardMaterial): void {
  const maps = attached.get(material)!;
  material.map = (detailEnabled ? maps.map : null) ?? null;
  material.normalMap = (detailEnabled ? maps.normalMap : null) ?? null;
  material.roughnessMap = (detailEnabled ? maps.roughnessMap : null) ?? null;
  material.needsUpdate = true;
}

/** Gives a material surface maps that the low preset can strip again */
export function withSurfaceMaps<T extends THREE.MeshStandardMaterial>(material: T, maps: SurfaceMaps): T {
  attached.set(material, maps);
  registry.add(new WeakRef(material));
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
  const { normalMap, roughnessMap } = panelMaps();
  material.normalScale.set(0.55, 0.55);
  return withSurfaceMaps(material, { normalMap, roughnessMap });
}

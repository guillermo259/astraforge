/**
 * Optional low-poly models from Kenney's Space Kit (CC0), repainted by material name.
 * Nothing is downloaded until the player turns them on in Settings.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rockMaps, withPanelDetail, withSurfaceMaps } from './pbrTextures.ts';

export type KitModelName =
  | 'machine_generator'
  | 'machine_generatorLarge'
  | 'structure'
  | 'craft_speederA'
  | 'rock_crystals';

export const KIT_MODEL_NAMES: readonly KitModelName[] = [
  'machine_generator',
  'machine_generatorLarge',
  'structure',
  'craft_speederA',
  'rock_crystals',
];

/** Geometry of one model that uses one of the pack's named materials */
interface KitPart {
  geometry: THREE.BufferGeometry;
  material: string;
}

export interface KitColors {
  /** Replaces the pack's orange trim and its crystals */
  accent: number;
  /** Emissive strength of the crystals */
  glow?: number;
  /** Replaces the pack's rock colours */
  rock?: number;
}

/** Mid tones: light enough to keep the shapes readable against the dark scene */
const PALETTE: Record<string, number> = {
  metal: 0x9fb0c8,
  metalDark: 0x5d6b84,
  dark: 0x2f3a50,
  rock: 0x5a6478,
  rockTrack: 0x475064,
};

export type SceneLoader = (name: KitModelName) => Promise<THREE.Object3D>;

let library: Map<KitModelName, KitPart[]> | null = null;
let loading: Promise<void> | null = null;
let enabled = false;

export function setKitEnabled(on: boolean): void {
  enabled = on;
}

/** True once the player asked for the models and they finished loading */
export function isKitActive(): boolean {
  return enabled && library !== null;
}

async function fetchScene(name: KitModelName): Promise<THREE.Object3D> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/kenney-space-kit/${name}.glb`);
  return gltf.scene;
}

export function loadKit(load: SceneLoader = fetchScene): Promise<void> {
  loading ??= Promise.all(KIT_MODEL_NAMES.map(async (name) => [name, bake(await load(name))] as const))
    .then((entries) => {
      library = new Map(entries);
    })
    .catch((error: unknown) => {
      loading = null; // allow a retry after a failed download
      throw error;
    });
  return loading;
}

/** Applies node transforms, groups by material and puts the origin at the base centre */
function bake(scene: THREE.Object3D): KitPart[] {
  scene.updateMatrixWorld(true);
  const byMaterial = new Map<string, THREE.BufferGeometry[]>();
  scene.traverse((child) => {
    const mesh = child as THREE.Mesh;
    // The generator's loose cable sticks out of the cell and would push its body off-centre
    if (!mesh.isMesh || mesh.name === 'cable') return;
    const source = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    source.applyMatrix4(mesh.matrixWorld);
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) geometry.setAttribute(name, source.getAttribute(name));
    const material = (mesh.material as THREE.Material).name;
    byMaterial.set(material, [...(byMaterial.get(material) ?? []), geometry]);
  });

  const parts = Array.from(byMaterial, ([material, geometries]) => ({
    material,
    geometry: mergeGeometries(geometries),
  }));
  const bounds = new THREE.Box3();
  for (const { geometry } of parts) {
    geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox!);
  }
  const centre = bounds.getCenter(new THREE.Vector3());
  for (const { geometry } of parts) {
    geometry.translate(-centre.x, -bounds.min.y, -centre.z);
    projectUvs(geometry);
  }
  return parts;
}

/** The pack ships no usable UVs, so map each face by the axis it points along */
function projectUvs(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const nz = Math.abs(normal.getZ(i));
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (ny >= nx && ny >= nz) uv.set([x, z], i * 2);
    else if (nx >= nz) uv.set([z, y], i * 2);
    else uv.set([x, y], i * 2);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function createMaterial(name: string, colors: KitColors): THREE.MeshStandardMaterial {
  const accented = name === 'metalRed' || name === 'crystal';
  const isRock = name === 'rock' || name === 'rockTrack';
  const color = accented ? colors.accent : ((isRock ? colors.rock : undefined) ?? PALETTE[name] ?? PALETTE.metal);
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25, flatShading: true });
  if (accented) {
    material.emissive.setHex(colors.accent);
    material.emissiveIntensity = name === 'crystal' ? (colors.glow ?? 0.9) : 0.3;
  }
  if (isRock) {
    const { map, normalMap } = rockMaps();
    material.color.multiplyScalar(1.35);
    withSurfaceMaps(material, { map, normalMap });
  } else if (name !== 'crystal') {
    withPanelDetail(material);
  }
  return material;
}

/**
 * A fresh copy of a kit model (the caller owns its GPU resources), or null when the
 * kit is off so the caller falls back to the procedural shape.
 */
export function createKitModel(
  name: KitModelName,
  colors: KitColors,
  scale: [number, number, number],
): THREE.Group | null {
  if (!isKitActive()) return null;
  const group = new THREE.Group();
  for (const part of library!.get(name)!) {
    const mesh = new THREE.Mesh(part.geometry.clone(), createMaterial(part.material, colors));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.scale.set(...scale);
  return group;
}

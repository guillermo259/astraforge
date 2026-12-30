import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { surfaceKind } from './pbrTextures.ts';
import type { BatchPart } from './InstanceBatcher.ts';

/** Materials that look identical get one shared instance, keyed by this */
function materialSignature(material: THREE.Material): string {
  const m = material as THREE.MeshStandardMaterial;
  return [
    m.type,
    m.color.getHex(),
    m.emissive?.getHex(),
    m.emissiveIntensity,
    m.roughness,
    m.metalness,
    m.flatShading,
    m.transparent,
    m.opacity,
    m.wireframe,
    m.side,
    m.depthWrite,
    m.toneMapped,
    surfaceKind(m), // distinguish materials even when surface detail is disabled
    m.map?.uuid,
    m.normalMap?.uuid,
    m.roughnessMap?.uuid,
  ].join('|');
}

/**
 * Bakes every mesh under `root` into as few geometries as possible, one per distinct
 * look, expressed in `root`'s local space. Subtrees in `exclude` are left out.
 * Pass `shared` to reuse materials across calls; omit it for materials that get mutated.
 */
export function mergeByMaterial(
  root: THREE.Object3D,
  exclude: ReadonlySet<THREE.Object3D> = new Set(),
  shared?: Map<string, THREE.Material>,
): BatchPart[] {
  root.updateMatrixWorld(true);
  const toLocal = root.matrixWorld.clone().invert();
  const groups = new Map<string, { meshes: THREE.Mesh[]; material: THREE.Material }>();

  const visit = (obj: THREE.Object3D) => {
    if (exclude.has(obj)) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      const material = mesh.material as THREE.Material;
      const look = materialSignature(material);
      const key = `${look}|${mesh.castShadow}|${mesh.receiveShadow}`;
      let group = groups.get(key);
      if (!group) {
        if (shared && !shared.has(look)) shared.set(look, material);
        group = { meshes: [], material: shared?.get(look) ?? material };
        groups.set(key, group);
      }
      group.meshes.push(mesh);
    }
    for (const child of obj.children) visit(child);
  };
  visit(root);

  return Array.from(groups.values(), ({ meshes, material }) => {
    const single = meshes.length === 1;
    const baked = meshes.map((mesh) => {
      // Merging needs matching layouts, and only some of three's primitives are indexed
      const geo = !single && mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      return geo.applyMatrix4(toLocal.clone().multiply(mesh.matrixWorld));
    });
    const geometry = single ? baked[0] : mergeGeometries(baked);
    return { geometry, material, castShadow: meshes[0].castShadow, receiveShadow: meshes[0].receiveShadow };
  });
}

/** Frees the GPU buffers of everything under `root`; do not use on shared resources */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
    mesh.geometry?.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else material?.dispose();
    (child as THREE.SkinnedMesh).skeleton?.dispose();
  });
}

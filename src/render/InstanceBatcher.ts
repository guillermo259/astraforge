import * as THREE from 'three';

/** Geometry + material drawn together; one draw call however many copies exist */
export interface BatchPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  count: number;
}

const INITIAL_CAPACITY = 16;

/**
 * Immediate-mode instancing: every frame call begin(), add() one matrix per visible
 * copy, then end(). InstancedMeshes are created and grown on demand.
 */
export class InstanceBatcher {
  private batches = new Map<THREE.BufferGeometry, Map<THREE.Material, Batch>>();
  private all: Batch[] = [];
  private parent: THREE.Object3D;
  private layer: number;

  constructor(parent: THREE.Object3D, layer = 0) {
    this.parent = parent;
    this.layer = layer;
  }

  begin(): void {
    for (const batch of this.all) batch.count = 0;
  }

  add(part: BatchPart, matrix: THREE.Matrix4, material: THREE.Material = part.material): void {
    let byMaterial = this.batches.get(part.geometry);
    if (!byMaterial) {
      byMaterial = new Map();
      this.batches.set(part.geometry, byMaterial);
    }
    let batch = byMaterial.get(material);
    if (!batch) {
      batch = { mesh: this.createMesh(part, material, INITIAL_CAPACITY), count: 0 };
      byMaterial.set(material, batch);
      this.all.push(batch);
    }
    if (batch.count >= batch.mesh.instanceMatrix.count) this.grow(batch, part, material);
    batch.mesh.setMatrixAt(batch.count++, matrix);
  }

  end(staticBounds = false): void {
    for (const batch of this.all) {
      batch.mesh.count = batch.count;
      batch.mesh.visible = batch.count > 0;
      if (batch.count > 0) {
        if (staticBounds) {
          batch.mesh.computeBoundingSphere();
          batch.mesh.frustumCulled = true;
        }
        const attr = batch.mesh.instanceMatrix;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, batch.count * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
  }

  private createMesh(part: BatchPart, material: THREE.Material, capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(part.geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = part.castShadow;
    mesh.receiveShadow = part.receiveShadow;
    // Instances move around the whole map, so a cached bounding sphere would cull wrongly
    mesh.frustumCulled = false;
    mesh.layers.set(this.layer);
    this.parent.add(mesh);
    return mesh;
  }

  private grow(batch: Batch, part: BatchPart, material: THREE.Material): void {
    const old = batch.mesh;
    const next = this.createMesh(part, material, old.instanceMatrix.count * 2);
    next.instanceMatrix.array.set(old.instanceMatrix.array);
    this.parent.remove(old);
    old.dispose();
    batch.mesh = next;
  }
}

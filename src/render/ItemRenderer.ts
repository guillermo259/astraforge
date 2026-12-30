import * as THREE from 'three';
import type { Simulation } from '../core/Simulation.ts';
import { BELT_SUBSTEPS } from '../core/Recipes.ts';
import { ALL_RESOURCES, DIR_DX, DIR_DZ, railCurve, rotateDirCCW } from '../core/Types.ts';
import type { Building, ResourceId } from '../core/Types.ts';
import { createResourceGeometry, createResourceMaterial } from './MeshFactory.ts';

// Every cell holding two items of the same type
const MAX_INSTANCES_PER_TYPE = 640;

export class ItemRenderer {
  private pools = new Map<ResourceId, THREE.InstancedMesh>();
  private counts = new Map<ResourceId, number>();
  private dummy = new THREE.Object3D();
  private offset = new THREE.Vector2();

  constructor(scene: THREE.Scene) {
    for (const res of ALL_RESOURCES) {
      const geo = createResourceGeometry(res);
      const mat = createResourceMaterial(res);
      const mesh = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES_PER_TYPE);
      mesh.count = 0;
      mesh.visible = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.pools.set(res, mesh);
      this.counts.set(res, 0);
    }
  }

  private slotOffset(b: Building, slot: number): THREE.Vector2 {
    if (b.type === 'rail' || b.type === 'rail_mk2') {
      const curve = railCurve(b.dir, b.inDir);
      if (curve === 0) {
        const dist = slot === 0 ? -0.24 : 0.24;
        return this.offset.set(DIR_DX[b.dir] * dist, DIR_DZ[b.dir] * dist);
      }
      // Point on the quarter circle that joins the side edge to the front edge
      const angle = (slot === 0 ? 0.26 : 0.74) * (Math.PI / 2);
      const side = curve * 0.5 * (1 - Math.sin(angle));
      const front = 0.5 * (1 - Math.cos(angle));
      const sideDir = rotateDirCCW(b.dir);
      return this.offset.set(
        DIR_DX[sideDir] * side + DIR_DX[b.dir] * front,
        DIR_DZ[sideDir] * side + DIR_DZ[b.dir] * front,
      );
    }
    return this.offset.set(0, 0);
  }

  update(sim: Simulation, alpha: number, elapsed: number): void {
    for (const res of ALL_RESOURCES) this.counts.set(res, 0);

    const smoothAlpha = Math.max(0, Math.min(1, alpha));
    const buildings = sim.grid.getAllBuildings();

    for (const b of buildings) {
      if (b.type !== 'rail' && b.type !== 'rail_mk2' && b.type !== 'splitter' && b.type !== 'filter' && b.type !== 'merger') {
        continue;
      }
      for (let s = 0; s < 2; s++) {
        const it = b.slots[s];
        if (!it) continue;

        const pool = this.pools.get(it.type);
        if (!pool) continue;
        const idx = this.counts.get(it.type)!;
        if (idx >= MAX_INSTANCES_PER_TYPE) continue;

        const current = this.slotOffset(b, it.slot);
        let x = b.x + current.x;
        let z = b.z + current.y;

        if (Math.floor(it.movedTick / BELT_SUBSTEPS) === sim.simTick) {
          const prevB = sim.grid.getCell(it.prevX, it.prevZ)?.building;
          const previous = prevB ? this.slotOffset(prevB, it.prevSlot) : this.offset.set(0, 0);
          const px = it.prevX + previous.x;
          const pz = it.prevZ + previous.y;
          x = px + (x - px) * smoothAlpha;
          z = pz + (z - pz) * smoothAlpha;
        }

        const hover = it.type === 'plasma' || it.type === 'starcore' ? Math.sin(elapsed * 5 + it.id) * 0.035 + 0.04 : 0;
        const y = (b.type === 'rail' || b.type === 'rail_mk2' ? 0.2 : 0.34) + hover;
        this.dummy.position.set(x, y, z);
        this.dummy.rotation.set(
          it.type === 'plasma' ? Math.PI / 2 : 0,
          it.type === 'ingot' || it.type === 'circuit' ? b.dir * (Math.PI / 2) : elapsed * 0.6 + it.id,
          0,
        );
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        pool.setMatrixAt(idx, this.dummy.matrix);
        this.counts.set(it.type, idx + 1);
      }
    }

    for (const res of ALL_RESOURCES) {
      const pool = this.pools.get(res)!;
      const c = this.counts.get(res)!;
      pool.count = c;
      pool.visible = c > 0;
      if (c > 0) {
        const attr = pool.instanceMatrix;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, c * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
  }
}

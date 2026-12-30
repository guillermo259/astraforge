import * as THREE from 'three';
import { BUILDINGS } from '../core/Recipes.ts';
import { dirToYaw } from '../core/Types.ts';
import type { Building } from '../core/Types.ts';
import { isKitActive } from './KitModels.ts';
import { armSpots, createRobotArm, placeArm, poseArm } from './RobotArm.ts';
import type { ArmSpot, RobotArm } from './RobotArm.ts';

interface Rig {
  key: string;
  group: THREE.Group;
  arms: Array<{ arm: RobotArm; spot: ArmSpot }>;
  time: number;
  frame: number;
}

/** Skinned arms cannot be instanced, so each machine that has them owns a small rig */
export class RigRenderer {
  private rigs = new Map<number, Rig>();
  private parent: THREE.Object3D;
  private frame = 0;

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  get count(): number {
    return this.rigs.size;
  }

  update(buildings: readonly Building[], dt: number): void {
    this.frame++;
    const kit = isKitActive();
    for (const b of buildings) {
      if (b.type !== 'assembler' && b.type !== 'starforge') continue;

      const key = `${b.type}:${kit}`;
      let rig = this.rigs.get(b.id);
      if (rig && rig.key !== key) {
        this.remove(b.id, rig);
        rig = undefined;
      }
      if (!rig) {
        const accent = new THREE.Color(BUILDINGS[b.type].color).getHex();
        const group = new THREE.Group();
        const arms = armSpots(b.type, kit).map((spot) => {
          const arm = createRobotArm(accent);
          placeArm(arm, spot);
          group.add(arm.mesh);
          return { arm, spot };
        });
        // Desynchronise neighbouring machines
        rig = { key, group, arms, time: (b.id % 17) * 0.7, frame: 0 };
        this.parent.add(group);
        this.rigs.set(b.id, rig);
      }

      rig.frame = this.frame;
      rig.group.position.set(b.x, 0, b.z);
      rig.group.rotation.y = dirToYaw(b.dir);
      const working = !b.damaged && b.status === 'ok';
      if (working) rig.time += dt * Math.max(0.3, b.efficiency) * (b.overclockBoost ? 1.5 : 1);
      rig.arms.forEach(({ arm, spot }, i) => poseArm(arm, rig.time + i * 1.3, working, spot.style));
    }

    for (const [id, rig] of this.rigs) {
      if (rig.frame !== this.frame) this.remove(id, rig);
    }
  }

  private remove(id: number, rig: Rig): void {
    this.parent.remove(rig.group);
    // Geometry and material are shared; only the per-arm bone texture is freed
    for (const { arm } of rig.arms) arm.mesh.skeleton.dispose();
    this.rigs.delete(id);
  }
}

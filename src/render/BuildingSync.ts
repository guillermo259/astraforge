import * as THREE from 'three';
import { HUB_X, HUB_Z, ISLANDS, RESOURCES, SILO_CAPACITY } from '../core/Recipes.ts';
import type { Simulation } from '../core/Simulation.ts';
import { dirToYaw, railCurve } from '../core/Types.ts';
import type { IslandId } from '../core/Types.ts';
import {
  createBuildingMesh,
  createDepositMesh,
  createDroneMesh,
  createIslandMesh,
} from './MeshFactory.ts';
import type { BuildingMeshRefs } from './MeshFactory.ts';

export class BuildingSync {
  private islandsGroup = new THREE.Group();
  private depositsGroup = new THREE.Group();
  private tempDepositsGroup = new THREE.Group();
  private buildingsGroup = new THREE.Group();
  private linksGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private dronesGroup = new THREE.Group();

  private islandUnlockedCache = new Map<IslandId, boolean>();
  private buildingMeshes = new Map<number, { refs: BuildingMeshRefs; type: string }>();
  private tempDepositMeshes = new Map<string, THREE.Group>();
  private droneMeshes = new Map<number, THREE.Group>();
  private warningRings = new Map<number, THREE.Mesh>();
  private impactRings = new Map<number, THREE.Mesh>();
  private hubPulses: Array<{ mesh: THREE.Mesh; age: number }> = [];
  private linkRebuildCounter = 0;

  private sim: Simulation;

  constructor(scene: THREE.Scene, sim: Simulation) {
    this.sim = sim;
    scene.add(this.islandsGroup);
    scene.add(this.depositsGroup);
    scene.add(this.tempDepositsGroup);
    scene.add(this.buildingsGroup);
    scene.add(this.linksGroup);
    scene.add(this.fxGroup);
    scene.add(this.dronesGroup);

    this.rebuildIslands();
    this.rebuildStaticDeposits();
  }

  private rebuildIslands(): void {
    this.islandsGroup.clear();
    for (const isl of ISLANDS) {
      const unlocked = this.sim.grid.isIslandUnlocked(isl.id);
      this.islandUnlockedCache.set(isl.id, unlocked);
      this.islandsGroup.add(createIslandMesh(isl, unlocked));
    }
  }

  private rebuildStaticDeposits(): void {
    this.depositsGroup.clear();
    for (const cell of this.sim.grid.cells.values()) {
      if (cell.deposit) {
        const m = createDepositMesh(cell.deposit, false);
        m.position.set(cell.x, 0, cell.z);
        this.depositsGroup.add(m);
      }
    }
  }

  triggerHubPulse(colorHex: number): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.62, 24),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(HUB_X, 0.14, HUB_Z);
    this.fxGroup.add(ring);
    this.hubPulses.push({ mesh: ring, age: 0 });
  }

  sync(dt: number, elapsed: number): void {
    // 1. Check if any island unlocked
    let islandChanged = false;
    for (const isl of ISLANDS) {
      const unlocked = this.sim.grid.isIslandUnlocked(isl.id);
      if (this.islandUnlockedCache.get(isl.id) !== unlocked) {
        islandChanged = true;
      }
    }
    if (islandChanged) this.rebuildIslands();

    // 2. Sync temporary passing asteroid deposits
    const activeTemp = new Set<string>();
    for (const cell of this.sim.grid.cells.values()) {
      if (cell.tempDeposit) {
        const k = `${cell.x},${cell.z}`;
        activeTemp.add(k);
        if (!this.tempDepositMeshes.has(k)) {
          const m = createDepositMesh(cell.tempDeposit, true);
          m.position.set(cell.x, 0, cell.z);
          this.tempDepositsGroup.add(m);
          this.tempDepositMeshes.set(k, m);
        }
      }
    }
    for (const [k, m] of this.tempDepositMeshes) {
      if (!activeTemp.has(k)) {
        this.tempDepositsGroup.remove(m);
        this.tempDepositMeshes.delete(k);
      }
    }

    // 3. Diff-sync buildings
    const allBuildings = this.sim.grid.getAllBuildings();
    const aliveIds = new Set<number>();
    const beaconStage = this.sim.beaconStage;

    for (const b of allBuildings) {
      aliveIds.add(b.id);
      let entry = this.buildingMeshes.get(b.id);
      const curve = b.type === 'rail' || b.type === 'rail_mk2' ? railCurve(b.dir, b.inDir) : 0;
      const shape = `${b.type}:${curve}`;
      if (!entry || entry.type !== shape) {
        if (entry) {
          this.buildingsGroup.remove(entry.refs.group);
        }
        const refs = createBuildingMesh(b.type, curve);
        entry = { refs, type: shape };
        this.buildingMeshes.set(b.id, entry);
        this.buildingsGroup.add(refs.group);
      }

      const { refs } = entry;
      refs.group.position.set(b.x, 0, b.z);
      refs.group.rotation.y = dirToYaw(b.dir);

      // Animate parts based on activity
      const running = !b.damaged && b.status === 'ok';
      if (refs.spinner && running) {
        const spd = b.type === 'extractor_mk2' ? 6.5 : b.type === 'starforge' ? 2.8 : 2.2;
        refs.spinner.rotation.y += dt * spd * Math.max(0.3, b.efficiency) * (b.overclockBoost ? 1.5 : 1);
      }
      if (refs.spinner2 && running) {
        refs.spinner2.rotation.x += dt * 1.6;
        refs.spinner2.rotation.y -= dt * 1.2;
      }
      if (refs.piston) {
        refs.piston.position.y = running ? 0.44 + Math.abs(Math.sin(elapsed * 4.2)) * 0.22 : 0.6;
      }
      if (b.type === 'silo' && refs.fillBar) {
        const ratio = Math.max(0.02, b.siloCount / SILO_CAPACITY);
        refs.fillBar.scale.y = ratio;
        refs.fillBar.position.y = 0.16 + 0.35 * ratio;
        if (b.siloResource) {
          const mat = refs.fillBar.material as THREE.MeshStandardMaterial;
          mat.color.setHex(RESOURCES[b.siloResource].hex);
          mat.emissive.setHex(RESOURCES[b.siloResource].hex);
        }
      }
      if (b.type === 'battery' && refs.fillBar) {
        const pct = this.sim.powerSummary.batteryPct / 100;
        refs.fillBar.scale.y = Math.max(0.08, pct);
        refs.fillBar.position.y = 0.16 + 0.28 * Math.max(0.08, pct);
        const mat = refs.fillBar.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = 0.45 + pct * 1.25;
      }
      if (b.type === 'solar' && refs.fillBar) {
        const mat = refs.fillBar.material as THREE.MeshStandardMaterial;
        if (b.edgeBonus) {
          mat.color.setHex(0xfbbf24);
          mat.emissive.setHex(0xf59e0b);
        }
        mat.emissiveIntensity = 0.2 + this.sim.powerSummary.solarFactor * 0.9;
      }
      if (b.type === 'reactor' && refs.fillBar) {
        const mat = refs.fillBar.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = b.fuelTicks > 0 ? 1.5 + Math.sin(elapsed * 6) * 0.25 : 0.15;
      }
      if (b.type === 'filter' && refs.filterGem && b.filterResource) {
        const mat = refs.filterGem.material as THREE.MeshStandardMaterial;
        mat.color.setHex(RESOURCES[b.filterResource].hex);
        mat.emissive.setHex(RESOURCES[b.filterResource].hex);
      }
      if (b.type === 'hub' && refs.beaconParts) {
        refs.beaconParts.forEach((grp, idx) => {
          grp.visible = beaconStage >= idx + 1;
        });
        if (refs.beaconBeam) {
          const mat = refs.beaconBeam.material as THREE.MeshBasicMaterial;
          mat.opacity = beaconStage >= 4 ? 0.18 + Math.sin(elapsed * 3) * 0.06 : 0;
        }
      }

      // Status halo coloring
      const haloMat = refs.statusHalo.material as THREE.MeshBasicMaterial;
      if (b.damaged) {
        haloMat.color.setHex(0xef4444);
        haloMat.opacity = 0.55 + Math.sin(elapsed * 10) * 0.35;
      } else if (b.status === 'low_power') {
        haloMat.color.setHex(0xf59e0b);
        haloMat.opacity = 0.45 + Math.sin(elapsed * 5) * 0.25;
      } else if (b.status === 'no_fuel') {
        haloMat.color.setHex(0x3b82f6);
        haloMat.opacity = 0.6 + Math.sin(elapsed * 5) * 0.25;
      } else if (b.status === 'blocked' || b.status === 'no_deposit' || b.status === 'no_edge') {
        haloMat.color.setHex(0xef4444);
        haloMat.opacity = 0.55;
      } else if (b.overclockBoost) {
        haloMat.color.setHex(0xa855f7);
        haloMat.opacity = 0.25;
      } else {
        haloMat.opacity = 0;
      }
    }

    for (const [id, entry] of this.buildingMeshes) {
      if (!aliveIds.has(id)) {
        this.buildingsGroup.remove(entry.refs.group);
        this.buildingMeshes.delete(id);
      }
    }

    // 4. Rebuild bridge beams & relay energy arcs periodically
    this.linkRebuildCounter++;
    if (this.linkRebuildCounter % 15 === 0) {
      this.rebuildLinks(allBuildings);
    }

    // 5. Sync flying drones
    const aliveDrones = new Set<number>();
    for (const d of this.sim.drones) {
      aliveDrones.add(d.id);
      let dm = this.droneMeshes.get(d.id);
      if (!dm) {
        dm = createDroneMesh(RESOURCES[d.resource].hex);
        this.dronesGroup.add(dm);
        this.droneMeshes.set(d.id, dm);
      }
      const t = d.progress;
      const x = d.startX + (d.endX - d.startX) * t;
      const z = d.startZ + (d.endZ - d.startZ) * t;
      const arcHeight = 2.6 + Math.hypot(d.endX - d.startX, d.endZ - d.startZ) * 0.18;
      const y = 0.5 + Math.sin(t * Math.PI) * arcHeight;
      dm.position.set(x, y, z);
      dm.rotation.y = Math.atan2(d.endX - d.startX, d.endZ - d.startZ);
    }
    for (const [id, dm] of this.droneMeshes) {
      if (!aliveDrones.has(id)) {
        this.dronesGroup.remove(dm);
        this.droneMeshes.delete(id);
      }
    }

    // 6. Sync meteor warning rings & impact bursts
    this.syncMeteorFX(elapsed);

    // 7. Update Hub delivery pulses
    for (let i = this.hubPulses.length - 1; i >= 0; i--) {
      const p = this.hubPulses[i];
      p.age += dt;
      const s = 1 + p.age * 3.8;
      p.mesh.scale.setScalar(s);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - p.age / 0.55));
      if (p.age >= 0.55) {
        this.fxGroup.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.hubPulses.splice(i, 1);
      }
    }
  }

  private rebuildLinks(allBuildings: ReturnType<Simulation['grid']['getAllBuildings']>): void {
    while (this.linksGroup.children.length > 0) {
      const obj = this.linksGroup.children[0] as THREE.Mesh | THREE.Line;
      this.linksGroup.remove(obj);
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material?.dispose();
    }

    // Bridge magnetic tubes spanning gaps/islands
    for (const b of allBuildings) {
      if (b.type === 'bridge' && b.bridgeTarget) {
        const p1 = new THREE.Vector3(b.x, 0.32, b.z);
        const p2 = new THREE.Vector3(b.bridgeTarget.x, 0.32, b.bridgeTarget.z);
        const mid = p1.clone().lerp(p2, 0.5);
        mid.y += 0.42;
        const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 12, 0.08, 6, false),
          new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.45 }),
        );
        this.linksGroup.add(tube);
      }
    }

    // Relay energy arcs connecting islands
    for (const link of this.sim.powerSummary.relayLinks) {
      const p1 = new THREE.Vector3(link.x1, 1.44, link.z1);
      const p2 = new THREE.Vector3(link.x2, 1.44, link.z2);
      const mid = p1.clone().lerp(p2, 0.5);
      mid.y += 1.4;
      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const pts = curve.getPoints(20);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 }),
      );
      this.linksGroup.add(line);
    }
  }

  private syncMeteorFX(elapsed: number): void {
    const aliveW = new Set<number>();
    for (const w of this.sim.events.warnings) {
      aliveW.add(w.id);
      let m = this.warningRings.get(w.id);
      if (!m) {
        m = new THREE.Mesh(
          new THREE.RingGeometry(0.32, 0.48, 20),
          new THREE.MeshBasicMaterial({
            color: w.intercepted ? 0x2dd4bf : 0xef4444,
            transparent: true,
            opacity: 0.75,
            side: THREE.DoubleSide,
          }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.set(w.x, 0.16, w.z);
        this.fxGroup.add(m);
        this.warningRings.set(w.id, m);
      }
      const pulse = 0.8 + Math.sin(elapsed * 14) * 0.22;
      m.scale.setScalar(pulse * (0.6 + (w.timeLeft / w.duration) * 0.6));
    }
    for (const [id, m] of this.warningRings) {
      if (!aliveW.has(id)) {
        this.fxGroup.remove(m);
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        this.warningRings.delete(id);
      }
    }

    const aliveI = new Set<number>();
    for (const imp of this.sim.events.impacts) {
      aliveI.add(imp.id);
      let m = this.impactRings.get(imp.id);
      if (!m) {
        m = new THREE.Mesh(
          new THREE.RingGeometry(0.18, 0.42, 16),
          new THREE.MeshBasicMaterial({
            color: imp.shielded ? 0x2dd4bf : 0xf97316,
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide,
          }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.set(imp.x, imp.shielded ? 1.5 : 0.35, imp.z);
        this.fxGroup.add(m);
        this.impactRings.set(imp.id, m);
      }
      m.scale.setScalar(1 + imp.age * 3.2);
      (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - imp.age / 1.1);
    }
    for (const [id, m] of this.impactRings) {
      if (!aliveI.has(id)) {
        this.fxGroup.remove(m);
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        this.impactRings.delete(id);
      }
    }
  }
}

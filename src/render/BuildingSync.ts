import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BUILDINGS, HUB_X, HUB_Z, ISLANDS, RESOURCES } from '../core/Recipes.ts';
import type { Simulation } from '../core/Simulation.ts';
import type { Building, GridCell, IslandId, PowerSummary, ResourceId } from '../core/Types.ts';
import { createIslandDecor, disposeDecor } from './AsteroidDecor.ts';
import { BuildingRenderer } from './BuildingRenderer.ts';
import { DeckReflection } from './DeckReflection.ts';
import { disposeObject, mergeByMaterial } from './geometryBatching.ts';
import { isKitActive } from './KitModels.ts';
import {
  createBuildingMesh,
  createDepositMesh,
  createDroneMesh,
  createIslandMesh,
} from './MeshFactory.ts';
import type { BuildingMeshRefs } from './MeshFactory.ts';
import { RigRenderer } from './RigRenderer.ts';
import { Volumetrics } from './Volumetrics.ts';

export class BuildingSync {
  private islandsGroup = new THREE.Group();
  private depositsGroup = new THREE.Group();
  private tempDepositsGroup = new THREE.Group();
  private buildingsGroup = new THREE.Group();
  private linksGroup = new THREE.Group();
  private fxGroup = new THREE.Group();
  private dronesGroup = new THREE.Group();
  private decorGroup = new THREE.Group();
  private reflection: DeckReflection;
  private volumetrics: Volumetrics;
  private rigs: RigRenderer;
  private highQuality = true;

  private islandUnlockedCache = new Map<IslandId, boolean>();
  private buildings: BuildingRenderer;
  private hub: BuildingMeshRefs;
  private tempDepositMeshes = new Map<GridCell, THREE.Group>();
  private droneMeshes = new Map<number, THREE.Group>();
  private warningRings = new Map<number, THREE.Mesh>();
  private impactRings = new Map<number, THREE.Mesh>();
  private hubPulses: Array<{ mesh: THREE.Mesh; age: number }> = [];
  private lastRelayLinks?: PowerSummary['relayLinks'];
  private lastBridgeRevision = -1;
  private bridgeSignature = '';
  private aliveDrones = new Set<number>();
  private kitActive = isKitActive();
  private pulseGeometry = new THREE.RingGeometry(0.45, 0.62, 24);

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
    scene.add(this.decorGroup);
    this.reflection = new DeckReflection(scene);
    this.volumetrics = new Volumetrics(scene);
    const rigsGroup = new THREE.Group();
    scene.add(rigsGroup);
    this.rigs = new RigRenderer(rigsGroup);

    this.buildings = new BuildingRenderer(this.buildingsGroup);
    // The Hub is unique and has the monument stages, so it stays a regular mesh
    this.hub = createBuildingMesh('hub');
    this.hub.statusHalo.visible = false;
    this.buildingsGroup.add(this.hub.group);

    this.rebuildIslands();
    this.rebuildStaticDeposits();
  }

  private rebuildIslands(): void {
    disposeObject(this.islandsGroup);
    this.islandsGroup.clear();
    for (const isl of ISLANDS) {
      const unlocked = this.sim.grid.isIslandUnlocked(isl.id);
      this.islandUnlockedCache.set(isl.id, unlocked);
      this.islandsGroup.add(createIslandMesh(isl, unlocked));
    }

    const open = ISLANDS.filter((isl) => this.sim.grid.isIslandUnlocked(isl.id));
    for (const group of this.decorGroup.children) disposeDecor(group as THREE.Group);
    this.decorGroup.clear();
    for (const isl of open) this.decorGroup.add(createIslandDecor(isl));
    this.reflection.rebuild(open);
  }

  /** Reflections and light shafts belong to the high quality preset */
  setHighQuality(high: boolean): void {
    this.highQuality = high;
    this.reflection.setEnabled(high);
    this.volumetrics.setEnabled(high);
  }

  /** Bake one model per resource and share its vertices across all deposits. */
  private rebuildStaticDeposits(): void {
    disposeObject(this.depositsGroup);
    this.depositsGroup.clear();
    const deposits = new Map<ResourceId, GridCell[]>();
    for (const cell of this.sim.grid.cells.values()) {
      if (!cell.deposit) continue;
      let cells = deposits.get(cell.deposit);
      if (!cells) {
        cells = [];
        deposits.set(cell.deposit, cells);
      }
      cells.push(cell);
    }
    const matrix = new THREE.Matrix4();
    for (const [resource, cells] of deposits) {
      for (const part of mergeByMaterial(createDepositMesh(resource))) {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, cells.length);
        mesh.castShadow = part.castShadow;
        cells.forEach((cell, i) => mesh.setMatrixAt(i, matrix.makeTranslation(cell.x, 0, cell.z)));
        this.depositsGroup.add(mesh);
      }
    }
  }

  triggerHubPulse(colorHex: number): void {
    const ring = new THREE.Mesh(
      this.pulseGeometry,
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

    // Deposits and drones are built once, so redo them when the model set changes
    if (this.kitActive !== isKitActive()) {
      this.kitActive = isKitActive();
      this.rebuildStaticDeposits();
      for (const m of this.tempDepositMeshes.values()) disposeObject(m);
      this.tempDepositsGroup.clear();
      this.tempDepositMeshes.clear();
      this.dronesGroup.clear();
      this.droneMeshes.clear();
    }

    // 2. Sync temporary passing asteroid deposits
    const activeTemp = this.sim.grid.tempDeposits;
    for (const cell of activeTemp) {
      if (!this.tempDepositMeshes.has(cell)) {
        const m = createDepositMesh(cell.tempDeposit!, true);
        m.position.set(cell.x, 0, cell.z);
        this.tempDepositsGroup.add(m);
        this.tempDepositMeshes.set(cell, m);
      }
    }
    for (const [cell, m] of this.tempDepositMeshes) {
      if (!activeTemp.has(cell)) {
        this.tempDepositsGroup.remove(m);
        disposeObject(m);
        this.tempDepositMeshes.delete(cell);
      }
    }

    // 3. Draw buildings from the current simulation state
    const allBuildings = this.sim.grid.getAllBuildings();
    this.buildings.begin(elapsed);
    for (const b of allBuildings) {
      if (b.type === 'hub') this.syncHub(b, dt, elapsed);
      else this.buildings.add(b, dt, elapsed, this.sim.powerSummary);
    }
    this.buildings.end();
    this.rigs.update(allBuildings, dt);
    if (this.highQuality) this.syncVolumetrics(allBuildings, elapsed);

    // 4. Rebuild beams only after edits, damage or repairs.
    if (this.lastBridgeRevision !== this.sim.bridgeRevision || this.lastRelayLinks !== this.sim.powerSummary.relayLinks) {
      this.lastBridgeRevision = this.sim.bridgeRevision;
      const bridges = allBuildings.filter(b => b.type === 'bridge' && b.bridgeTarget);
      const signature = bridges.map(b => `${b.x},${b.z}>${b.bridgeTarget!.x},${b.bridgeTarget!.z}`).join('|');
      if (signature !== this.bridgeSignature || this.lastRelayLinks !== this.sim.powerSummary.relayLinks) {
        this.bridgeSignature = signature;
        this.lastRelayLinks = this.sim.powerSummary.relayLinks;
        this.rebuildLinks(bridges);
      }
    }

    // 5. Sync flying drones
    const aliveDrones = this.aliveDrones;
    aliveDrones.clear();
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
    if (this.sim.events.warnings.length || this.warningRings.size || this.sim.events.impacts.length || this.impactRings.size) {
      this.syncMeteorFX(elapsed);
    }

    // 7. Update Hub delivery pulses
    for (let i = this.hubPulses.length - 1; i >= 0; i--) {
      const p = this.hubPulses[i];
      p.age += dt;
      const s = 1 + p.age * 3.8;
      p.mesh.scale.setScalar(s);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - p.age / 0.55));
      if (p.age >= 0.55) {
        this.fxGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.hubPulses.splice(i, 1);
      }
    }
  }

  private syncVolumetrics(buildings: readonly Building[], elapsed: number): void {
    const { eclipseFactor } = this.sim.powerSummary;
    this.volumetrics.begin(elapsed, eclipseFactor, this.sim.beaconStage);
    for (const b of buildings) {
      if (b.damaged || b.status !== 'ok' || b.type === 'hub') continue;
      const { category } = BUILDINGS[b.type];
      if (eclipseFactor > 0.05 && (category === 'production' || category === 'advanced')) this.volumetrics.addLamp(b.x, b.z);
      if (b.type === 'reactor') this.volumetrics.addBeam(b.x, b.z, 0xff7a1a);
      else if (b.type === 'drone_pad') this.volumetrics.addBeam(b.x, b.z, 0xfbbf24, 1.2);
      else if (b.type === 'starforge') this.volumetrics.addBeam(b.x, b.z, 0xfde047, 1.4);
    }
    this.volumetrics.end();
  }

  private syncHub(b: Building, dt: number, elapsed: number): void {
    const { group, spinner, spinner2, beaconParts, beaconBeam } = this.hub;
    group.position.set(b.x, 0, b.z);
    if (b.status === 'ok') {
      if (spinner) spinner.rotation.y += dt * 2.2 * Math.max(0.3, b.efficiency);
      if (spinner2) {
        spinner2.rotation.x += dt * 1.6;
        spinner2.rotation.y -= dt * 1.2;
      }
    }
    const stage = this.sim.beaconStage;
    beaconParts?.forEach((part, idx) => {
      part.visible = stage >= idx + 1;
    });
    if (beaconBeam) {
      const mat = beaconBeam.material as THREE.MeshBasicMaterial;
      // In high quality the volumetric column replaces this flat beam
      mat.opacity = stage >= 4 && !this.highQuality ? 0.18 + Math.sin(elapsed * 3) * 0.06 : 0;
    }
  }

  private rebuildLinks(bridges: readonly Building[]): void {
    disposeObject(this.linksGroup);
    this.linksGroup.clear();

    // Bridge magnetic tubes spanning gaps/islands
    if (bridges.length) {
      const tubes = bridges.map(b => {
        const p1 = new THREE.Vector3(b.x, 0.32, b.z);
        const p2 = new THREE.Vector3(b.bridgeTarget!.x, 0.32, b.bridgeTarget!.z);
        const mid = p1.clone().lerp(p2, 0.5);
        mid.y += 0.42;
        return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p1, mid, p2), 12, 0.08, 6, false);
      });
      this.linksGroup.add(new THREE.Mesh(
        tubes.length === 1 ? tubes[0] : mergeGeometries(tubes),
        new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.45 }),
      ));
    }

    // All arcs share one material and one draw call.
    const links = this.sim.powerSummary.relayLinks;
    if (links.length) {
      const steps = 20;
      const positions = new THREE.BufferAttribute(new Float32Array(links.length * steps * 6), 3);
      const curve = new THREE.QuadraticBezierCurve3();
      const point = new THREE.Vector3();
      let index = 0;
      for (const link of links) {
        curve.v0.set(link.x1, 1.44, link.z1);
        curve.v2.set(link.x2, 1.44, link.z2);
        curve.v1.lerpVectors(curve.v0, curve.v2, 0.5);
        curve.v1.y += 1.4;
        point.copy(curve.v0);
        for (let i = 1; i <= steps; i++) {
          positions.setXYZ(index++, point.x, point.y, point.z);
          curve.getPoint(i / steps, point);
          positions.setXYZ(index++, point.x, point.y, point.z);
        }
      }
      const line = new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute('position', positions),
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

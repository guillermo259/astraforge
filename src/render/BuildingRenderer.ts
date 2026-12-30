import * as THREE from 'three';
import { RESOURCES, SILO_CAPACITY } from '../core/Recipes.ts';
import { dirToYaw, railCurve } from '../core/Types.ts';
import type { Building, BuildingType, PowerSummary, ResourceId } from '../core/Types.ts';
import { InstanceBatcher } from './InstanceBatcher.ts';
import type { BatchPart } from './InstanceBatcher.ts';
import { mergeByMaterial } from './geometryBatching.ts';
import { createBuildingMesh } from './MeshFactory.ts';
import { isKitActive } from './KitModels.ts';

type MovingName = 'spinner' | 'spinner2' | 'piston' | 'fillBar' | 'filterGem';

const MOVING_NAMES: readonly MovingName[] = ['spinner', 'spinner2', 'piston', 'fillBar', 'filterGem'];

interface MovingPart {
  name: MovingName;
  rest: THREE.Object3D;
  parts: BatchPart[];
}

/** A building type split into what never moves and what is posed per instance */
interface Template {
  fixed: BatchPart[];
  moving: MovingPart[];
}

interface Placement {
  building: Building;
  type: BuildingType;
  dir: Building['dir'];
  inDir: Building['inDir'];
  template: Template;
  base: THREE.Matrix4;
}

type HaloKind = 'damaged' | 'low_power' | 'no_fuel' | 'blocked' | 'overclock';

interface HaloStyle {
  color: number;
  opacity: (elapsed: number) => number;
}

const HALO_STYLES: Record<HaloKind, HaloStyle> = {
  damaged: { color: 0xef4444, opacity: (t) => 0.55 + Math.sin(t * 10) * 0.35 },
  low_power: { color: 0xf59e0b, opacity: (t) => 0.45 + Math.sin(t * 5) * 0.25 },
  no_fuel: { color: 0x3b82f6, opacity: (t) => 0.6 + Math.sin(t * 5) * 0.25 },
  blocked: { color: 0xef4444, opacity: () => 0.55 },
  overclock: { color: 0xa855f7, opacity: () => 0.25 },
};

function haloKind(b: Building): HaloKind | null {
  if (b.damaged) return 'damaged';
  if (b.status === 'low_power' || b.status === 'no_fuel') return b.status;
  if (b.status === 'blocked' || b.status === 'no_deposit' || b.status === 'no_edge') return 'blocked';
  return b.overclockBoost ? 'overclock' : null;
}

/** Draws every building except the Hub with one draw call per type and look */
export class BuildingRenderer {
  private batcher: InstanceBatcher;
  private templates = new Map<string, Template>();
  private sharedMaterials = new Map<string, THREE.Material>();
  private variants = new Map<THREE.Material, Map<string, THREE.Material>>();
  private spin = new WeakMap<Building, { main: number; second: number }>();
  private fixed: InstanceBatcher;
  private placements: Placement[] = [];
  private count = 0;
  private kit = isKitActive();
  private dirty = false;
  private haloPart: BatchPart;
  private haloMaterials = new Map<HaloKind, THREE.MeshBasicMaterial>();

  private world = new THREE.Matrix4();
  private pose = new THREE.Object3D();

  constructor(parent: THREE.Object3D) {
    this.batcher = new InstanceBatcher(parent);
    this.fixed = new InstanceBatcher(parent);

    const haloMesh = createBuildingMesh('rail').statusHalo;
    haloMesh.updateMatrix();
    this.haloPart = {
      geometry: haloMesh.geometry.applyMatrix4(haloMesh.matrix),
      material: haloMesh.material as THREE.Material,
      castShadow: false,
      receiveShadow: false,
    };
    for (const kind of Object.keys(HALO_STYLES) as HaloKind[]) {
      const material = (haloMesh.material as THREE.MeshBasicMaterial).clone();
      material.color.setHex(HALO_STYLES[kind].color);
      this.haloMaterials.set(kind, material);
    }
  }

  begin(elapsed: number): void {
    this.count = 0;
    if (this.kit !== isKitActive()) {
      this.kit = isKitActive();
      this.placements.length = 0;
      this.dirty = true;
    }
    for (const [kind, material] of this.haloMaterials) material.opacity = HALO_STYLES[kind].opacity(elapsed);
    this.batcher.begin();
  }

  add(b: Building, dt: number, elapsed: number, power: PowerSummary): void {
    const index = this.count++;
    let slot = this.placements[index];
    if (!slot || slot.building !== b || slot.type !== b.type || slot.dir !== b.dir || slot.inDir !== b.inDir) {
      slot = {
        building: b, type: b.type, dir: b.dir, inDir: b.inDir,
        template: this.getTemplate(b),
        base: new THREE.Matrix4().makeRotationY(dirToYaw(b.dir)).setPosition(b.x, 0, b.z),
      };
      this.placements[index] = slot;
      this.dirty = true;
    }

    const { template, base } = slot;
    const halo = haloKind(b);
    if (halo) this.batcher.add(this.haloPart, base, this.haloMaterials.get(halo)!);
    if (!template.moving.length) return;

    let state = this.spin.get(b);
    if (!state) {
      state = { main: 0, second: 0 };
      this.spin.set(b, state);
    }

    const running = !b.damaged && b.status === 'ok';
    if (running) {
      const speed = b.type === 'extractor_mk2' ? 6.5 : b.type === 'starforge' ? 2.8 : 2.2;
      state.main += dt * speed * Math.max(0.3, b.efficiency) * (b.overclockBoost ? 1.5 : 1);
      state.second += dt;
    }

    for (const moving of template.moving) {
      const pose = this.pose;
      pose.position.copy(moving.rest.position);
      pose.rotation.copy(moving.rest.rotation);
      pose.scale.copy(moving.rest.scale);
      let look: string | null = null;

      switch (moving.name) {
        case 'spinner':
          pose.rotation.y += state.main;
          break;
        case 'spinner2':
          pose.rotation.x += state.second * 1.6;
          pose.rotation.y -= state.second * 1.2;
          break;
        case 'piston':
          pose.position.y = running ? 0.44 + Math.abs(Math.sin(elapsed * 4.2)) * 0.22 : 0.6;
          break;
        case 'filterGem':
          look = b.filterResource;
          break;
        case 'fillBar':
          look = this.poseFillBar(b, pose, moving.parts, elapsed, power);
          break;
      }

      pose.updateMatrix();
      this.world.multiplyMatrices(base, pose.matrix);
      for (const part of moving.parts) {
        this.batcher.add(part, this.world, look ? this.variant(part.material, look) : part.material);
      }
    }
  }

  end(): void {
    this.batcher.end();
    // Static bodies keep their GPU buffers until a placement or model changes.
    if (!this.dirty && this.count === this.placements.length) return;
    this.placements.length = this.count;
    this.fixed.begin();
    for (const { template, base } of this.placements) {
      for (const part of template.fixed) this.fixed.add(part, base);
    }
    this.fixed.end(true);
    this.dirty = false;
  }

  /** Level indicators: poses the bar and returns which material variant it needs */
  private poseFillBar(
    b: Building,
    pose: THREE.Object3D,
    parts: BatchPart[],
    elapsed: number,
    power: PowerSummary,
  ): string | null {
    const material = parts[0].material as THREE.MeshStandardMaterial;
    if (b.type === 'silo') {
      const ratio = Math.max(0.02, b.siloCount / SILO_CAPACITY);
      pose.scale.y = ratio;
      pose.position.y = 0.16 + 0.35 * ratio;
      return b.siloResource;
    }
    if (b.type === 'battery') {
      const pct = power.batteryPct / 100;
      pose.scale.y = Math.max(0.08, pct);
      pose.position.y = 0.16 + 0.28 * Math.max(0.08, pct);
      material.emissiveIntensity = 0.45 + pct * 1.25;
      return null;
    }
    if (b.type === 'solar') {
      const intensity = 0.2 + power.solarFactor * 0.9;
      const look = b.edgeBonus ? 'edge' : null;
      (look ? (this.variant(material, look) as THREE.MeshStandardMaterial) : material).emissiveIntensity = intensity;
      return look;
    }
    if (b.fuelTicks <= 0) return 'empty';
    material.emissiveIntensity = 1.5 + Math.sin(elapsed * 6) * 0.25;
    return null;
  }

  private variant(source: THREE.Material, look: string): THREE.Material {
    let byLook = this.variants.get(source);
    if (!byLook) {
      byLook = new Map();
      this.variants.set(source, byLook);
    }
    let material = byLook.get(look);
    if (!material) {
      const clone = source.clone() as THREE.MeshStandardMaterial;
      if (look === 'edge') {
        clone.color.setHex(0xfbbf24);
        clone.emissive.setHex(0xf59e0b);
      } else if (look === 'empty') {
        clone.emissiveIntensity = 0.15;
      } else {
        clone.color.setHex(RESOURCES[look as ResourceId].hex);
        clone.emissive.setHex(RESOURCES[look as ResourceId].hex);
      }
      byLook.set(look, clone);
      material = clone;
    }
    return material;
  }

  private getTemplate(b: Building): Template {
    const curve = b.type === 'rail' || b.type === 'rail_mk2' ? railCurve(b.dir, b.inDir) : 0;
    const key = `${b.type}:${curve}:${isKitActive()}`;
    let template = this.templates.get(key);
    if (!template) {
      template = this.createTemplate(b.type, curve);
      this.templates.set(key, template);
    }
    return template;
  }

  private createTemplate(type: BuildingType, curve: -1 | 0 | 1): Template {
    const refs = createBuildingMesh(type, curve);
    const exclude = new Set<THREE.Object3D>([refs.statusHalo]);
    if (refs.rig) exclude.add(refs.rig);
    const moving: MovingPart[] = [];
    for (const name of MOVING_NAMES) {
      const node = refs[name];
      if (!node) continue;
      exclude.add(node);
      moving.push({ name, rest: node, parts: mergeByMaterial(node) });
    }
    return { fixed: mergeByMaterial(refs.group, exclude, this.sharedMaterials), moving };
  }
}

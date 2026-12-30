import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BUILDABLE_ORDER, ISLANDS } from '../core/Recipes.ts';
import { Simulation } from '../core/Simulation.ts';
import type { BuildingType } from '../core/Types.ts';
import { createIslandDecor } from '../render/AsteroidDecor.ts';
import { BuildingRenderer } from '../render/BuildingRenderer.ts';
import { DeckReflection } from '../render/DeckReflection.ts';
import { setSurfaceDetail, withPanelDetail } from '../render/pbrTextures.ts';
import { RigRenderer } from '../render/RigRenderer.ts';
import { armGeometry } from '../render/RobotArm.ts';
import { createBuildingMesh } from '../render/MeshFactory.ts';
import { loadKit, setKitEnabled } from '../render/KitModels.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// @ts-expect-error Node typings are not part of the browser tsconfig
import { readFile } from 'node:fs/promises';

function triangles(geometry: THREE.BufferGeometry): number {
  return (geometry.index ?? geometry.attributes.position).count / 3;
}

function meshTriangles(type: BuildingType, curve: -1 | 0 | 1): number {
  const refs = createBuildingMesh(type, curve);
  let total = 0;
  // Halos are drawn per state and skinned arms per building, not instanced with the body
  refs.group.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (mesh.isMesh && !mesh.isSkinnedMesh && o !== refs.statusHalo) total += triangles(mesh.geometry);
  });
  return total;
}

function placeAll() {
  const sim = new Simulation();
  sim.tier = 6;
  sim.grid.setUnlockedByTier(6);
  sim.credits = 1e6;
  sim.grid.clearBuildings();
  BUILDABLE_ORDER.forEach((type, i) => sim.placeBuilding((i % 10) - 5, Math.floor(i / 10) + 2, type, 1));
  return sim;
}

function draw(renderer: BuildingRenderer, sim: Simulation): void {
  renderer.begin(0);
  for (const b of sim.grid.getAllBuildings()) renderer.add(b, 0.016, 0, sim.powerSummary);
  renderer.end();
}

function instanced(group: THREE.Group) {
  return (group.children as THREE.InstancedMesh[]).filter((m) => m.count > 0);
}

describe('BuildingRenderer', () => {
  it('batches every building type without losing geometry', () => {
    const group = new THREE.Group();
    const sim = placeAll();
    draw(new BuildingRenderer(group), sim);

    const buildings = sim.grid.getAllBuildings();
    expect(buildings).toHaveLength(BUILDABLE_ORDER.length);
    const expected = buildings.reduce((sum, b) => sum + meshTriangles(b.type, 0), 0);
    // Status halos (48 triangles) are drawn on top of the models
    const drawn = instanced(group)
      .filter((m) => m.geometry.type !== 'RingGeometry' || triangles(m.geometry) !== 48)
      .reduce((sum, m) => sum + triangles(m.geometry) * m.count, 0);
    expect(drawn).toBe(expected);
  });

  it('adds no draw calls for extra copies and reuses batches after demolishing', () => {
    const group = new THREE.Group();
    const renderer = new BuildingRenderer(group);
    const sim = new Simulation();
    sim.credits = 1e6;
    sim.grid.clearBuildings();
    sim.placeBuilding(-5, -5, 'rail', 1);
    draw(renderer, sim);
    const single = instanced(group).length;

    for (let x = -5; x <= 5; x++) for (let z = -4; z <= 4; z++) sim.placeBuilding(x, z, 'rail', 1);
    draw(renderer, sim);
    expect(instanced(group)).toHaveLength(single);
    expect(instanced(group)[0].count).toBe(100);

    const batches = group.children.length;
    for (const b of sim.grid.getAllBuildings()) sim.removeBuilding(b.x, b.z);
    draw(renderer, sim);
    expect(instanced(group)).toHaveLength(0);
    expect(group.children.length).toBe(batches);
  });
});

describe('trial kit models', () => {
  const load = async (name: string) => {
    const file = await readFile(new URL(`../../public/models/kenney-space-kit/${name}.glb`, import.meta.url));
    const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
    return (await new GLTFLoader().parseAsync(data, '')).scene;
  };

  it('swaps the pilot machines and back without losing geometry', async () => {
    const types = ['assembler', 'refinery', 'extractor', 'extractor_mk2'] as const;
    const count = () => types.reduce((sum, type) => sum + meshTriangles(type, 0), 0);
    const group = new THREE.Group();
    const renderer = new BuildingRenderer(group);
    const sim = new Simulation();
    sim.tier = 6;
    sim.credits = 1e6;
    sim.grid.clearBuildings();
    types.forEach((type, i) => sim.placeBuilding(i - 2, 2, type, 1));
    const drawn = () => {
      draw(renderer, sim);
      // Status halos (48 triangles) are drawn on top of the models
      return instanced(group)
        .filter((m) => m.geometry.type !== 'RingGeometry' || triangles(m.geometry) !== 48)
        .reduce((sum, m) => sum + triangles(m.geometry) * m.count, 0);
    };

    const classic = count();
    expect(drawn()).toBe(classic);

    await loadKit(load);
    setKitEnabled(true);
    const kit = count();
    expect(kit).toBeGreaterThan(classic);
    expect(drawn()).toBe(kit);

    setKitEnabled(false);
    expect(drawn()).toBe(classic);
  });
});

describe('advanced graphics', () => {
  it('skins the robot arm to six bones, blending along the hose', () => {
    const geometry = armGeometry(0x22c55e);
    const index = geometry.getAttribute('skinIndex');
    const weight = geometry.getAttribute('skinWeight');
    let blended = 0;
    for (let i = 0; i < weight.count; i++) {
      expect(weight.getX(i) + weight.getY(i)).toBeCloseTo(1, 5);
      expect(Math.max(index.getX(i), index.getY(i))).toBeLessThan(6);
      if (weight.getY(i) > 0.05 && weight.getY(i) < 0.95) blended++;
    }
    expect(blended).toBeGreaterThan(0);
  });

  it('gives arms to assemblers and star forges, and removes them on demolish', () => {
    const group = new THREE.Group();
    const rigs = new RigRenderer(group);
    const sim = new Simulation();
    sim.tier = 6;
    sim.credits = 1e6;
    sim.grid.clearBuildings();
    sim.placeBuilding(1, 2, 'assembler', 1);
    sim.placeBuilding(2, 2, 'starforge', 1);
    sim.placeBuilding(3, 2, 'smelter', 1);
    rigs.update(sim.grid.getAllBuildings(), 0.016);
    expect(rigs.count).toBe(2);
    sim.removeBuilding(1, 2);
    sim.removeBuilding(2, 2);
    rigs.update(sim.grid.getAllBuildings(), 0.016);
    expect(rigs.count).toBe(0);
    expect(group.children).toHaveLength(0);
  });

  it('strips surface maps for the low preset and restores them', () => {
    const material = withPanelDetail(new THREE.MeshStandardMaterial());
    const normalMap = material.normalMap;
    expect(normalMap).not.toBeNull();
    setSurfaceDetail(false);
    expect(material.normalMap).toBeNull();
    expect(withPanelDetail(new THREE.MeshStandardMaterial()).normalMap).toBeNull();
    setSurfaceDetail(true);
    expect(material.normalMap).toBe(normalMap);
  });

  it('scatters the same scenery every time, never over a buildable cell', () => {
    for (const isl of ISLANDS) {
      const a = createIslandDecor(isl).children as THREE.InstancedMesh[];
      const b = createIslandDecor(isl).children as THREE.InstancedMesh[];
      a.forEach((mesh, i) => expect(mesh.instanceMatrix.array).toEqual(b[i].instanceMatrix.array));
      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      for (const mesh of a) {
        for (let n = 0; n < mesh.count; n++) {
          mesh.getMatrixAt(n, matrix);
          position.setFromMatrixPosition(matrix);
          const inside =
            position.x > isl.minX - 0.5 && position.x < isl.maxX + 0.5 && position.z > isl.minZ - 0.5 && position.z < isl.maxZ + 0.5;
          if (inside) expect(position.y).toBeLessThan(-0.4);
        }
      }
    }
  });

  it('mirrors exactly the unlocked decks', () => {
    const group = new THREE.Group();
    const open = ISLANDS.slice(0, 2);
    new DeckReflection(group).rebuild(open);
    const geometry = (group.children[0] as THREE.Mesh).geometry;
    const p = geometry.getAttribute('position');
    const index = geometry.index!;
    let area = 0;
    const triangle = new THREE.Triangle();
    for (let i = 0; i < index.count; i += 3) {
      triangle.a.fromBufferAttribute(p, index.getX(i));
      triangle.b.fromBufferAttribute(p, index.getX(i + 1));
      triangle.c.fromBufferAttribute(p, index.getX(i + 2));
      area += triangle.getArea();
    }
    const expected = open.reduce((sum, isl) => sum + (isl.maxX - isl.minX + 1) * (isl.maxZ - isl.minZ + 1), 0);
    expect(area).toBeCloseTo(expected, 4);
  });
});


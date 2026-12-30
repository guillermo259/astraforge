import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BUILDABLE_ORDER } from '../core/Recipes.ts';
import { Simulation } from '../core/Simulation.ts';
import type { BuildingType } from '../core/Types.ts';
import { BuildingRenderer } from '../render/BuildingRenderer.ts';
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
  refs.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o !== refs.statusHalo) total += triangles((o as THREE.Mesh).geometry);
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


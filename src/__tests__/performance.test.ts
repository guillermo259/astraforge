import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Simulation } from '../core/Simulation.ts';
import { StatsTracker } from '../core/StatsTracker.ts';
import { BuildingRenderer } from '../render/BuildingRenderer.ts';
import { BuildingSync } from '../render/BuildingSync.ts';
import { ItemRenderer } from '../render/ItemRenderer.ts';

function sandbox() {
  const sim = new Simulation();
  sim.tier = 6;
  sim.grid.setUnlockedByTier(6);
  sim.credits = 1e6;
  return sim;
}

describe('simulation caches', () => {
  it('keeps cell order and replaces the snapshot on edits, undo and loading', () => {
    const sim = sandbox();
    const initial = sim.grid.getAllBuildings();
    const save = sim.serialize();
    sim.step();
    expect(sim.grid.getAllBuildings()).toBe(initial);
    sim.placeBuilding(1, 2, 'rail', 1);
    sim.placeBuilding(-5, 3, 'rail', 1);
    const expanded = sim.grid.getAllBuildings();
    expect(expanded.map(b => b.x)).toEqual([-5, -4, -3, 0, 1]);
    expect(initial).toHaveLength(3);
    sim.undo();
    expect(sim.grid.getAllBuildings()).toHaveLength(4);
    sim.hydrate(save, false);
    expect(sim.grid.getAllBuildings()).toHaveLength(3);
    expect(sim.grid.getAllBuildings()[0]).not.toBe(initial[0]);
    expect(sim.grid.getCell(-4, 0)?.building).toBe(sim.grid.getAllBuildings()[0]);
    expect(sim.grid.getCell(-4, 0.5)).toBeNull();
    expect(sim.grid.getCell(999, -999)).toBeNull();
  });

  it('expires temporary deposits and clears them on reset', () => {
    const sim = sandbox();
    const cell = sim.grid.spawnTempDeposit('ice', 2)!;
    sim.step();
    expect(sim.grid.tempDeposits.has(cell)).toBe(true);
    sim.step();
    expect(cell.tempDeposit).toBeNull();
    expect(sim.grid.tempDeposits.size).toBe(0);
    sim.grid.spawnTempDeposit('iron', 10);
    sim.resetFull();
    expect(sim.grid.tempDeposits.size).toBe(0);
  });

  it('reconnects boosts and visual links after damage, repair and demolition', () => {
    const sim = sandbox();
    const relay = sim.placeBuilding(1, 1, 'relay', 1).building!;
    sim.placeBuilding(8, 1, 'relay', 1);
    const boost = sim.placeBuilding(1, 2, 'overclocker', 1).building!;
    const machine = sim.placeBuilding(2, 1, 'smelter', 1).building!;
    sim.step();
    const links = sim.powerSummary.relayLinks;
    expect(links).toHaveLength(1);
    expect(machine.relayBoost && machine.overclockBoost).toBe(true);
    sim.step();
    expect(sim.powerSummary.relayLinks).toBe(links);
    relay.damaged = boost.damaged = true;
    sim.step();
    expect(sim.powerSummary.relayLinks).toHaveLength(0);
    expect(machine.relayBoost || machine.overclockBoost).toBe(false);
    sim.repairAll();
    sim.step();
    expect(sim.powerSummary.relayLinks).toEqual(links);
    expect(machine.relayBoost && machine.overclockBoost).toBe(true);
    sim.removeBuilding(1, 1);
    sim.step();
    expect(sim.powerSummary.relayLinks).toHaveLength(0);
    expect(machine.relayBoost).toBe(false);
  });

  it('counts the inclusive window boundary and drops old totals after compaction', () => {
    const stats = new StatsTracker();
    for (let i = 0; i < 100; i++) stats.recordDelivery(1, 'iron', 2);
    stats.recordDelivery(2, 'ice', 3);
    expect(stats.getTotalRatePerMin(31)).toBeCloseTo(406);
    expect(stats.getRatePerMin(32, 'iron')).toBe(0);
    expect(stats.getAllRatesPerMin(32).ice).toBe(6);
    expect(stats.getTotalRatePerMin(32)).toBe(6);
    stats.reset();
    expect(stats.getTotalRatePerMin(2)).toBe(0);
    expect(stats.getRatePerMin(2, 'ice')).toBe(0);
  });
});

describe('GPU updates', () => {
  it('keeps fixed matrices on the GPU until a rotation, upgrade or demolition', () => {
    const sim = sandbox();
    sim.grid.clearBuildings();
    const rail = sim.placeBuilding(1, 1, 'rail', 1).building!;
    const group = new THREE.Group();
    const renderer = new BuildingRenderer(group);
    const draw = () => {
      renderer.begin(0);
      for (const b of sim.grid.getAllBuildings()) renderer.add(b, 1 / 60, 0, sim.powerSummary);
      renderer.end();
    };
    draw();
    const body = group.children.find(m => m.frustumCulled) as THREE.InstancedMesh;
    const version = body.instanceMatrix.version;
    const before = new THREE.Matrix4();
    body.getMatrixAt(0, before);
    draw();
    expect(body.instanceMatrix.version).toBe(version);
    sim.rotateBuilding(rail.x, rail.z);
    draw();
    const after = new THREE.Matrix4();
    body.getMatrixAt(0, after);
    expect(after.equals(before)).toBe(false);
    sim.placeBuilding(rail.x, rail.z, 'rail_mk2', 1);
    draw();
    expect(body.visible).toBe(false);
    sim.undo();
    draw();
    expect(body.visible).toBe(true);
    sim.removeBuilding(rail.x, rail.z);
    draw();
    expect(group.children.some(m => m.visible)).toBe(false);
  });

  it('uploads only occupied item slots and hides empty pools', () => {
    const scene = new THREE.Scene();
    const renderer = new ItemRenderer(scene);
    const sim = sandbox();
    const rail = sim.grid.getCell(-3, 0)!.building!;
    sim.tryAcceptItem(rail, 'iron', -4, 0, 1);
    renderer.update(sim, 0.5, 0);
    const active = scene.children.filter(m => m.visible) as THREE.InstancedMesh[];
    expect(active).toHaveLength(1);
    expect(active[0].instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
    sim.removeBuilding(-3, 0);
    renderer.update(sim, 1, 0);
    expect(active[0].visible).toBe(false);
  });

  it('combines relay arcs into one draw and retains them on unrelated edits', () => {
    const scene = new THREE.Scene();
    const sim = sandbox();
    for (const x of [1, 2, 3]) sim.placeBuilding(x, 2, 'relay', 1);
    const sync = new BuildingSync(scene, sim);
    const arcs = () => {
      sim.step();
      sync.sync(1 / 60, 0);
      const lines: THREE.LineSegments[] = [];
      scene.traverse(obj => {
        if (obj instanceof THREE.LineSegments && obj.material instanceof THREE.LineBasicMaterial &&
            obj.material.opacity === 0.55) lines.push(obj);
      });
      return lines;
    };
    const initial = arcs();
    expect(initial).toHaveLength(1);
    expect(initial[0].geometry.getAttribute('position').count).toBe(3 * 20 * 2);
    sim.placeBuilding(4, 1, 'rail', 1);
    expect(arcs()[0]).toBe(initial[0]);
    sim.removeBuilding(2, 2);
    expect(arcs()[0].geometry.getAttribute('position').count).toBe(20 * 2);
  });
});

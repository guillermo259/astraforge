import { describe, it, expect } from 'vitest';
import { Simulation } from '../core/Simulation.ts';
import { encodeBlueprint, decodeBlueprint } from '../core/Blueprints.ts';
import { computeOfflineProgress } from '../core/SaveSystem.ts';
import { DAY_CYCLE_SECONDS, HUB_X, HUB_Z, TICK_RATE } from '../core/Recipes.ts';
import { railCurve } from '../core/Types.ts';

function advanceSeconds(sim: Simulation, seconds: number): void {
  const ticks = Math.round(seconds * TICK_RATE);
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('Astraforge Simulation', () => {
  it('extracts iron, smelts ingot, and delivers to Hub', () => {
    const sim = new Simulation();
    // Starter has extractor at (-4,0)->rail at (-3,0). Put smelter at (-2,0) and rail at (-1,0) -> Hub (0,0)
    expect(sim.placeBuilding(-2, 0, 'smelter', 1).ok).toBe(true);
    expect(sim.placeBuilding(-1, 0, 'rail', 1).ok).toBe(true);

    advanceSeconds(sim, 20);
    expect(sim.lifetimeDelivered.ingot).toBeGreaterThanOrEqual(4);
  });

  it('completes Tier 0 and unlocks Tier 1 buildings', () => {
    const sim = new Simulation();
    sim.placeBuilding(-2, 0, 'smelter', 1);
    sim.placeBuilding(-1, 0, 'rail', 1);
    advanceSeconds(sim, 180);
    expect(sim.tier).toBe(1);
    expect(sim.isBuildingUnlocked('press')).toBe(true);
    expect(sim.isBuildingUnlocked('solar')).toBe(true);
  });

  it('gives +25% edge bonus to solar panels and handles eclipse with batteries', () => {
    const sim = new Simulation();
    sim.tier = 2;
    sim.credits = 1000;
    sim.grid.setUnlockedByTier(2);

    sim.placeBuilding(-6, 0, 'solar', 0); // Edge cell
    sim.placeBuilding(-1, 1, 'solar', 0); // Interior cell
    sim.placeBuilding(-1, 2, 'battery', 0);

    sim.dayCycleTime = 10; // Full sunlight
    sim.step();
    const edgeSolar = sim.grid.getCell(-6, 0)!.building!;
    const innerSolar = sim.grid.getCell(-1, 1)!.building!;
    expect(edgeSolar.edgeBonus).toBe(true);
    expect(innerSolar.edgeBonus).toBe(false);
    expect(sim.powerSummary.solarGeneration).toBeCloseTo(14 * 1.25 + 14, 1);

    // Move into deep eclipse
    sim.power.batteryStored = 200;
    sim.dayCycleTime = DAY_CYCLE_SECONDS * 0.86;
    sim.step();
    expect(sim.powerSummary.isEclipse).toBe(true);
    expect(sim.powerSummary.solarGeneration).toBeCloseTo(0, 1);
  });

  it('supports bridge spanning across empty space to Cryo Island', () => {
    const sim = new Simulation();
    sim.tier = 2;
    sim.credits = 1000;
    sim.grid.setUnlockedByTier(2);

    // Core ends at x=5, Cryo starts at x=8 -> distance 3 tiles!
    sim.placeBuilding(5, 0, 'bridge', 1);
    sim.placeBuilding(8, 0, 'rail', 3);
    const bridge = sim.grid.getCell(5, 0)!.building!;
    expect(bridge.bridgeTarget).toEqual({ x: 8, z: 0 });
    expect(bridge.bridgeSpan).toBe(3);

    // Send an item into the bridge
    expect(sim.tryAcceptItem(bridge, 'ice', 4, 0, 1)).toBe(true);
    advanceSeconds(sim, 2);
    const destRail = sim.grid.getCell(8, 0)!.building!;
    expect(destRail.slots[0]?.type === 'ice' || destRail.slots[1]?.type === 'ice').toBe(true);
  });

  it('supports in-place Mk.I -> Mk.II rail upgrade preserving items', () => {
    const sim = new Simulation();
    sim.tier = 3;
    sim.credits = 500;
    const rail = sim.grid.getCell(-3, 0)!.building!;
    expect(rail.type).toBe('rail');
    sim.tryAcceptItem(rail, 'iron', -4, 0, 1);

    const res = sim.placeBuilding(-3, 0, 'rail_mk2', 1);
    expect(res.ok).toBe(true);
    expect(res.upgraded).toBe(true);
    expect(sim.grid.getCell(-3, 0)!.building!.type).toBe('rail_mk2');
    expect(sim.grid.getCell(-3, 0)!.building!.slots[0]?.type).toBe('iron');
  });

  it('routes items cleanly through filter sorter', () => {
    const sim = new Simulation();
    sim.tier = 3;
    sim.credits = 500;
    // Filter at (1, 2) facing east (1): right side is south (+Z, (1,3)), straight is east ((2,2))
    sim.placeBuilding(1, 2, 'filter', 1, false, 'slag');
    sim.placeBuilding(1, 3, 'rail', 0);
    sim.placeBuilding(2, 2, 'rail', 1);

    const filter = sim.grid.getCell(1, 2)!.building!;
    expect(sim.tryAcceptItem(filter, 'slag', 0, 2, 1)).toBe(true);
    sim.step();
    const rightRail = sim.grid.getCell(1, 3)!.building!;
    expect(rightRail.slots[0]?.type || rightRail.slots[1]?.type).toBe('slag');

    expect(sim.tryAcceptItem(filter, 'wafer', 0, 2, 1)).toBe(true);
    sim.step();
    const straightRail = sim.grid.getCell(2, 2)!.building!;
    expect(straightRail.slots[0]?.type || straightRail.slots[1]?.type).toBe('wafer');
  });

  it('encodes and decodes AF2 blueprints losslessly', () => {
    const sample = [
      { dx: 0, dz: 0, type: 'extractor' as const, dir: 1 as const },
      { dx: 1, dz: 0, type: 'filter' as const, dir: 1 as const, filterResource: 'slag' as const },
    ];
    const code = encodeBlueprint(sample);
    expect(code.startsWith('AF2:')).toBe(true);
    const decoded = decodeBlueprint(code);
    expect(decoded).toEqual(sample);
  });

  it('computes instant offline progress from measured rates', () => {
    const sim = new Simulation();
    const save = sim.serialize();
    save.savedAt = Date.now() - 3600 * 1000; // 1 hour ago
    save.measuredRates.ingot = 20;
    save.lastEfficiency = 1;

    const report = computeOfflineProgress(save, Date.now());
    expect(report).not.toBeNull();
    expect(report!.gained.ingot).toBe(900); // 20/min * 60min * 0.75
    expect(sim.grid.getCell(HUB_X, HUB_Z)?.building?.type).toBe('hub');
  });

  it('handles full undo and keeps blueprints across Ascension', () => {
    const sim = new Simulation();
    const before = sim.credits;
    sim.placeBuilding(-2, 0, 'smelter', 1);
    expect(sim.credits).toBe(before - 30);
    expect(sim.undo()).toBe(1);
    expect(sim.grid.getCell(-2, 0)?.building).toBeNull();
    expect(sim.credits).toBe(before);

    sim.saveBlueprint('Mi Módulo', encodeBlueprint([{ dx: 0, dz: 0, type: 'rail', dir: 1 }]), 1);
    const bpCount = sim.blueprints.length;
    sim.beaconComplete = true;
    sim.ascend();
    expect(sim.blueprints.length).toBe(bpCount);
    expect(sim.prestige.ascensions).toBe(1);
    expect(sim.prestige.aetherCores).toBeGreaterThanOrEqual(1);
  });

  const fullSim = () => {
    const sim = new Simulation();
    sim.tier = 6;
    sim.grid.setUnlockedByTier(6);
    sim.credits = 10000;
    return sim;
  };
  const at = (sim: Simulation, x: number, z: number) => sim.grid.getCell(x, z)!.building!;

  it('refunds everything paid for an upgraded building, including through undo', () => {
    const sim = fullSim();
    sim.placeBuilding(2, 2, 'extractor', 1);
    sim.placeBuilding(2, 2, 'extractor_mk2', 1);
    expect(sim.credits).toBe(10000 - 90);
    sim.undo();
    expect(at(sim, 2, 2).type).toBe('extractor');
    expect(sim.credits).toBe(10000 - 15);
    sim.placeBuilding(2, 2, 'extractor_mk2', 1);
    sim.removeBuilding(2, 2);
    expect(sim.credits).toBe(10000);
    sim.undo();
    expect(sim.credits).toBe(10000 - 90);
  });

  it('undoes a rotation in place without losing stored items', () => {
    const sim = fullSim();
    sim.placeBuilding(2, 2, 'silo', 1);
    sim.tryAcceptItem(at(sim, 2, 2), 'iron', 1, 2, 1);
    expect(sim.rotateBuilding(2, 2)).toBe(true);
    expect(at(sim, 2, 2).dir).toBe(0);
    expect(sim.undo()).toBe(1);
    expect(at(sim, 2, 2).dir).toBe(1);
    expect(at(sim, 2, 2).siloCount).toBe(1);
  });

  it('bridges jump over a crossing belt', () => {
    const sim = fullSim();
    sim.placeBuilding(1, 3, 'rail', 2);
    sim.placeBuilding(1, 2, 'rail', 2);
    sim.placeBuilding(0, 2, 'bridge', 1);
    expect(at(sim, 0, 2).bridgeTarget).toEqual({ x: 1, z: 2 });
    sim.placeBuilding(2, 2, 'rail', 1);
    expect(at(sim, 0, 2).bridgeTarget).toEqual({ x: 2, z: 2 });
  });

  it('never pushes splitter items back into the feeding belt', () => {
    const sim = fullSim();
    sim.placeBuilding(1, 1, 'rail', 0);
    sim.placeBuilding(1, 2, 'splitter', 1);
    sim.tryAcceptItem(at(sim, 1, 2), 'iron', 1, 1, 0);
    advanceSeconds(sim, 2);
    expect(at(sim, 1, 1).slots).toEqual([null, null]);
  });

  it('does not refill an empty reactor on reload', () => {
    const sim = fullSim();
    sim.placeBuilding(2, 2, 'reactor', 1);
    advanceSeconds(sim, 40);
    const loaded = new Simulation();
    loaded.hydrate(sim.serialize(), false);
    expect(at(loaded, 2, 2).fuelTicks).toBe(0);
  });

  it('keeps measured rates for offline progress right after a reload', () => {
    const sim = new Simulation();
    sim.placeBuilding(-2, 0, 'smelter', 1);
    sim.placeBuilding(-1, 0, 'rail', 1);
    advanceSeconds(sim, 45);
    const save = sim.serialize();
    const loaded = new Simulation();
    loaded.hydrate(save, false);
    advanceSeconds(loaded, 3);
    expect(loaded.serialize().measuredRates.ingot).toBeGreaterThanOrEqual(save.measuredRates.ingot);
  });

  it('discards invalid values from imported saves and blueprints', () => {
    const save = new Simulation().serialize();
    save.buildings.push(
      { x: 1, z: 1, type: 'silo', dir: 9 as never, siloResource: 'zzz' as never, siloCount: 5 },
      { x: 2, z: 1, type: 'toString' as never, dir: 0 },
    );
    save.credits = '<b>' as never;
    const loaded = new Simulation();
    loaded.hydrate(save, false);
    expect(at(loaded, 1, 1).dir).toBe(0);
    expect(at(loaded, 1, 1).siloResource).toBeNull();
    expect(loaded.grid.getCell(2, 1)!.building).toBeNull();
    expect(loaded.credits).toBe(180);

    const code = encodeBlueprint([{ dx: 0, dz: 0, type: 'filter', dir: 1, filterResource: 'zzz' as never }]);
    expect(decodeBlueprint(code)![0].filterResource).toBeUndefined();
  });

  it('moves items twice as fast on Mk.II belts', () => {
    const transit = (type: 'rail' | 'rail_mk2') => {
      const sim = fullSim();
      for (let x = -5; x <= 3; x++) sim.placeBuilding(x, -2, type, 1);
      sim.placeBuilding(4, -2, 'silo', 1);
      sim.tryAcceptItem(at(sim, -5, -2), 'iron', -6, -2, 1);
      let ticks = 0;
      while (!at(sim, 4, -2).siloCount && ticks < 1000) {
        sim.step();
        ticks++;
      }
      return ticks;
    };
    expect(transit('rail') / transit('rail_mk2')).toBeCloseTo(2, 0);
  });

  it('bends a belt that is fed from the side', () => {
    const sim = fullSim();
    sim.placeBuilding(1, 2, 'rail', 1);
    sim.placeBuilding(2, 2, 'rail', 0);
    expect(railCurve(at(sim, 2, 2).dir, at(sim, 2, 2).inDir)).not.toBe(0);
    expect(railCurve(at(sim, 1, 2).dir, at(sim, 1, 2).inDir)).toBe(0);
  });

  it('waits for a batch of four before launching a drone', () => {
    const sim = fullSim();
    sim.placeBuilding(4, 0, 'drone_pad', 1);
    for (let i = 0; i < 3; i++) sim.tryAcceptItem(at(sim, 4, 0), 'ingot', 3, 0, 1);
    advanceSeconds(sim, 2);
    expect(sim.drones).toHaveLength(0);
    sim.tryAcceptItem(at(sim, 4, 0), 'ingot', 3, 0, 1);
    sim.step();
    expect(sim.drones[0].amount).toBe(4);
  });

  it('flags missing coolant and blocked outputs', () => {
    const sim = fullSim();
    sim.placeBuilding(2, 2, 'synthesizer', 1);
    sim.placeBuilding(2, -2, 'extractor', 1);
    sim.placeBuilding(3, -4, 'extractor', 1);
    advanceSeconds(sim, 10);
    expect(at(sim, 2, 2).status).toBe('no_fuel');
    expect(at(sim, 3, -4).status).toBe('blocked');
    expect(at(sim, 2, -2).status).toBe('no_deposit');
  });

  it('extracts twice as fast from a passing asteroid', () => {
    const sim = fullSim();
    const cell = sim.grid.getCell(2, 2)!;
    cell.tempDeposit = 'iron';
    cell.tempDepositTicks = 10000;
    sim.placeBuilding(2, 2, 'extractor', 1);
    sim.placeBuilding(3, 2, 'silo', 1);
    sim.placeBuilding(3, -4, 'extractor', 1);
    sim.placeBuilding(4, -4, 'silo', 1);
    advanceSeconds(sim, 20);
    expect(at(sim, 3, 2).processedCount + at(sim, 3, 2).siloCount).toBeGreaterThanOrEqual(
      1.7 * (at(sim, 4, -4).processedCount + at(sim, 4, -4).siloCount),
    );
  });

  it('walks every tier to the beacon, then allows Ascension', () => {
    const sim = new Simulation();
    sim.credits = 100000;
    sim.settings.meteorEvents = false;
    let spot = -6;
    for (let guard = 0; guard < 10 && !sim.beaconComplete; guard++) {
      expect(sim.ascend()).toBe(0);
      const def = sim.currentTierDef;
      def.goals.forEach((goal, i) => {
        // Quotas only count what arrives during their own tier
        if (goal.kind === 'deliver') {
          expect(sim.getGoalProgress(i).current).toBe(0);
          sim.lifetimeDelivered[goal.resource!] += goal.target;
        }
        if (goal.kind === 'build') {
          for (let n = 0; n < goal.target; n++) sim.placeBuilding(spot++, 5, goal.building!, 1);
        }
        if (goal.kind === 'rate') {
          for (let n = 0; n < 40; n++) sim.stats.recordDelivery(sim.simTime, goal.resource!, 1);
        }
      });
      advanceSeconds(sim, 20);
    }
    expect(sim.beaconComplete).toBe(true);
    expect(sim.beaconStage).toBe(4);
    expect(sim.ascend()).toBeGreaterThan(0);
  });

  it('turns the new models on by default but keeps an explicit opt-out', () => {
    expect(new Simulation().settings.lowPolyModels).toBe(true);

    const older = new Simulation().serialize();
    older.settings = { ...older.settings, lowPolyModels: undefined as never, kitModels: false } as never;
    const upgraded = new Simulation();
    upgraded.hydrate(older, false);
    expect(upgraded.settings.lowPolyModels).toBe(true);

    const optedOut = new Simulation();
    optedOut.settings.lowPolyModels = false;
    const reloaded = new Simulation();
    reloaded.hydrate(optedOut.serialize(), false);
    expect(reloaded.settings.lowPolyModels).toBe(false);
  });
});


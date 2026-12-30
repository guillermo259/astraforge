import { describe, expect, it } from 'vitest';
import { Simulation } from '../core/Simulation.ts';
import { TIERS } from '../core/Recipes.ts';
import { currentStep, phaseSteps } from '../ui/GuideSteps.ts';

describe('phase tutorial', () => {
  it('checks directions, demolition, repairs and undo against the live grid', () => {
    const sim = new Simulation();
    expect(currentStep(sim)?.step.action).toBe('next');
    sim.settings.guideStep = 1;
    expect(currentStep(sim)?.step.tool).toBe('smelter');
    sim.placeBuilding(-2, 0, 'rail', 1);
    expect(currentStep(sim)?.step.action).toBe('clear');
    sim.undo();
    const smelter = sim.placeBuilding(-2, 0, 'smelter', 2).building!;
    expect(currentStep(sim)?.step.action).toBe('rotate');
    sim.rotateBuilding(-2, 0);
    expect(currentStep(sim)?.step.tool).toBe('rail');
    smelter.damaged = true;
    expect(currentStep(sim)?.step.action).toBe('repair');
    sim.repairAll();
    sim.placeBuilding(-1, 0, 'rail', 1);
    sim.paused = true;
    expect(currentStep(sim)?.step.target).toBe('pause');
    sim.undo();
    expect(currentStep(sim)?.step.tool).toBe('rail');
  });

  it('runs the recommended production lines through the first three phases', () => {
    const sim = new Simulation();
    sim.events.state.cooldown = Infinity;
    sim.settings.guideStep = 1;
    for (const tier of [0, 1, 2]) {
      expect(sim.tier).toBe(tier);
      if (tier > 0) expect(sim.settings.guideStep).toBe(0);
      if (tier === 1) expect(sim.placeBuilding(-6, 0, 'solar', 0).ok).toBe(true);
      if (tier === 2) {
        for (const z of [1, 2]) expect(sim.placeBuilding(-6, z, 'battery', 0).ok).toBe(true);
      }
      for (let i = 0; i < phaseSteps(sim).length; i++) {
        const { step } = currentStep(sim)!;
        if (!step.tool) break;
        const result = sim.placeBuilding(...step.cell!, step.tool, step.direction!);
        expect(result.ok, step.title + ' ' + result.reason).toBe(true);
      }
      for (let tick = 0; tick < 500; tick++) sim.step();
      expect(currentStep(sim)?.step.action).toBe('finish');
      sim.settings.guideStep = phaseSteps(sim).length;
      expect(currentStep(sim)).toBeNull();
      for (let tick = 0; tick < 50000 && sim.tier === tier; tick++) sim.step();
      expect(sim.tier).toBe(tier + 1);
    }
    expect(currentStep(sim)?.step.tool).toBe('extractor');
  });

  it('locates the player’s machine and updates the list of missing materials', () => {
    const sim = new Simulation();
    sim.tier = 3;
    sim.grid.setUnlockedByTier(3);
    sim.credits = 1000;
    const site = currentStep(sim)!.step.cell!;
    expect(sim.grid.getDeposit(...site)).toBe('silicon');
    sim.placeBuilding(...site, 'extractor', 1);
    const machine = sim.placeBuilding(2, 3, 'assembler', 1).building!;
    expect(currentStep(sim)?.step.cell).toEqual([2, 3]);
    expect(currentStep(sim)?.step.text).toContain('silicio');
    machine.inputBuffer.silicon = 1;
    expect(currentStep(sim)?.step.text).not.toContain('silicio');
    expect(currentStep(sim)?.step.text).toContain('placa');
    machine.inputBuffer.plate = 1;
    for (let i = 0; i < 100; i++) sim.step();
    expect(currentStep(sim)?.step.tool).toBe('filter');
  });

  it('marks the refinery outlet even if a filter is already installed elsewhere', () => {
    const sim = new Simulation();
    sim.tier = 5;
    sim.credits = 1000;
    sim.placeBuilding(3, 0, 'shield', 1);
    sim.placeBuilding(2, 2, 'filter', 1);
    const refinery = sim.placeBuilding(3, 2, 'refinery', 2).building!;
    refinery.processedCount = 1;
    expect(currentStep(sim)?.step).toMatchObject({ tool: 'filter', cell: [3, 1], direction: 2 });
    sim.placeBuilding(3, 1, 'filter', 2);
    expect(currentStep(sim)?.step.tool).toBe('vent');
  });

  it('restores the visibility and the skipped steps, including older saves', () => {
    const sim = new Simulation();
    sim.settings.guideEnabled = false;
    sim.settings.guideStep = 2;
    const save = sim.serialize();
    const restored = new Simulation();
    restored.hydrate(save, false);
    expect(currentStep(restored)).toBeNull();
    restored.settings.guideEnabled = true;
    expect(currentStep(restored)?.index).toBe(2);
    delete save.settings.guideStep;
    delete save.settings.guideEnabled;
    restored.hydrate(save, false);
    expect(currentStep(restored)?.index).toBe(0);
  });

  it('only suggests unlocked tools and reachable cells for each phase', () => {
    const sim = new Simulation();
    for (const { tier } of TIERS) {
      sim.tier = tier;
      sim.grid.setUnlockedByTier(tier);
      const steps = phaseSteps(sim);
      expect(steps.at(-1)?.action).toBe('finish');
      for (const step of steps) {
        if (step.tool) expect(sim.isBuildingUnlocked(step.tool), step.title).toBe(true);
        if (step.cell) expect(sim.grid.isCellUnlocked(...step.cell), step.title).toBe(true);
      }
    }
    sim.beaconComplete = true;
    expect(currentStep(sim)).toBeNull();
  });
});

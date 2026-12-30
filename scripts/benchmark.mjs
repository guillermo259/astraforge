// Run with Node >= 22.18. Timings cover CPU work only, without a WebGL context.
import { Scene } from 'three';
import { Simulation } from '../src/core/Simulation.ts';
import { BuildingSync } from '../src/render/BuildingSync.ts';
import { ItemRenderer } from '../src/render/ItemRenderer.ts';

function measure(label, iterations, run) {
  const samples = [];
  for (let round = 0; round < 9; round++) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    if (round >= 2) samples.push((performance.now() - start) * 1000 / iterations);
  }
  samples.sort((a, b) => a - b);
  console.log(`  ${label}: ${samples[3].toFixed(2)} µs`);
}

function factory(full) {
  const sim = new Simulation();
  sim.events.state.cooldown = Infinity;
  if (full) {
    sim.tier = 6;
    sim.grid.setUnlockedByTier(6);
    sim.credits = 1e6;
    const types = ['rail', 'solar', 'rail_mk2', 'smelter', 'rail', 'relay', 'rail',
      'overclocker', 'rail', 'press', 'rail', 'solar', 'rail_mk2', 'battery', 'rail', 'silo'];
    let i = 0;
    for (const cell of sim.grid.cells.values()) {
      if (cell.building) continue;
      const type = cell.deposit ? 'extractor' : types[i++ % types.length];
      if (!sim.placeBuilding(cell.x, cell.z, type, 1).ok) throw Error(type);
    }
  }
  return sim;
}

for (const full of [false, true]) {
  const sim = factory(full);
  console.log(`${sim.grid.getAllBuildings().length} estructuras`);
  const save = sim.serialize();
  const copy = new Simulation();
  measure('Cargar partida', full ? 20 : 100, () => copy.hydrate(save, false));
  measure('Paso de simulación', full ? 1000 : 5000, () => sim.step());

  const scene = new Scene();
  const sync = new BuildingSync(scene, sim);
  const items = new ItemRenderer(scene);
  let elapsed = 0;
  const frame = () => {
    elapsed += 1 / 60;
    sync.sync(1 / 60, elapsed);
    items.update(sim, 0.5, elapsed);
  };
  measure('Sincronizar escena', 1000, frame);
  const versions = new Map();
  scene.traverseVisible(obj => {
    if (obj.isInstancedMesh) versions.set(obj, obj.instanceMatrix.version);
  });
  frame();
  let updates = 0;
  for (const [obj, version] of versions) {
    if (obj.instanceMatrix.version !== version) updates++;
  }
  console.log(`  Buffers de matrices marcados para actualizar por fotograma: ${updates}`);
}

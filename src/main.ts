import * as THREE from 'three';
import './style.css';
import { HUB_X, HUB_Z, RESOURCES, TICK_DT } from './core/Recipes.ts';
import { Simulation } from './core/Simulation.ts';
import { clearLocalSave, loadFromLocalStorage, saveToLocalStorage } from './core/SaveSystem.ts';
import type { SaveDataV1 } from './core/Types.ts';
import { SoundEngine } from './audio/SoundEngine.ts';
import { SceneManager } from './render/SceneManager.ts';
import { BuildingSync } from './render/BuildingSync.ts';
import { ItemRenderer } from './render/ItemRenderer.ts';
import { loadKit, setKitEnabled } from './render/KitModels.ts';
import { Builder } from './input/Builder.ts';
import { Hud } from './ui/Hud.ts';

const canvasContainer = document.getElementById('canvas-container')!;
const popupsLayer = document.getElementById('popups-layer')!;
const hudRoot = document.getElementById('hud-root')!;

const audio = new SoundEngine();
const sceneMgr = new SceneManager(canvasContainer);
const projVec = new THREE.Vector3();

let hud: Hud;
let buildingSync: BuildingSync;

const sim = new Simulation({
  onHubDelivery: (ev) => {
    buildingSync?.triggerHubPulse(RESOURCES[ev.resource].hex);
    audio.playDeliver();
    projVec.set(HUB_X, 1.35, HUB_Z).project(sceneMgr.camera);
    const sx = (projVec.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-projVec.y * 0.5 + 0.5) * window.innerHeight;
    hud?.spawnFloatingPopup(sx, sy, `+${ev.amount} ${RESOURCES[ev.resource].shortName}`, RESOURCES[ev.resource].color);
  },
  onNotify: (ev) => hud?.notify(ev),
  onTierComplete: (def) => {
    audio.playTierComplete();
    sceneMgr.triggerShake(0.22, 0.35);
    hud?.notify({
      kind: 'tier',
      title: `Tier ${def.tier} completado`,
      message: `${def.rewardMessage} (+${def.rewardCredits} cr)`,
    });
    hud?.renderAll();
    saveToLocalStorage(sim.serialize());
  },
  onBeaconComplete: () => {
    audio.playTierComplete();
    sceneMgr.triggerShake(0.4, 0.55);
    hud?.showBeaconVictoryModal();
    saveToLocalStorage(sim.serialize());
  },
  onAchievement: (ach) => {
    audio.playAchievement();
    hud?.notify({
      kind: 'achievement',
      title: `Logro: ${ach.name}`,
      message: ach.description,
    });
  },
  onMeteorIntercept: () => {
    audio.playMeteorIntercept();
  },
  onMeteorHit: () => {
    audio.playMeteorHit();
    sceneMgr.triggerShake(0.32, 0.3);
    hud?.notify({
      kind: 'danger',
      title: 'Impacto de micrometeorito',
      message: 'Una estructura quedó desactivada. Haz clic en ella para reparar.',
    });
  },
});

// Load saved game if present
const existingSave = loadFromLocalStorage();
if (existingSave) {
  sim.hydrate(existingSave, true);
  audio.setConfig(sim.settings.muted, sim.settings.volume);
  sceneMgr.setHighQuality(sim.settings.highQuality);
}

buildingSync = new BuildingSync(sceneMgr.scene, sim);
buildingSync.setHighQuality(sim.settings.highQuality);
const itemRenderer = new ItemRenderer(sceneMgr.scene);
const builder = new Builder(sceneMgr.scene, sceneMgr.camera, sceneMgr.renderer.domElement, sim, audio);

hud = new Hud(hudRoot, popupsLayer, sim, builder, audio, existingSave !== null);

builder.onStateChange = () => hud.renderAll();
builder.onHover = (info) => hud.setHoverInfo(info);
builder.onBlueprintCaptured = (code, count) => hud.showBlueprintCapturedModal(code, count);
builder.onToast = (kind, title, message) => hud.notify({ kind, title, message });

hud.onStartGame = () => {
  sceneMgr.setTitleMode(false);
  builder.setEnabled(true);
};
hud.onFocusIsland = (x, z, dist) => sceneMgr.focusPoint(x, z, dist);
hud.onQualityChange = (high) => {
  sceneMgr.setHighQuality(high);
  buildingSync.setHighQuality(high);
};
hud.onSaveNow = () => saveToLocalStorage(sim.serialize());
hud.onModelsChange = () => void applyModelSetting();
hud.onResetSave = () => {
  clearLocalSave();
  sim.resetFull();
  hud.renderAll();
};
hud.onApplyImportedSave = (data) => {
  sim.hydrate(data, false);
  saveToLocalStorage(sim.serialize());
  sceneMgr.setHighQuality(sim.settings.highQuality);
  buildingSync.setHighQuality(sim.settings.highQuality);
  audio.setConfig(sim.settings.muted, sim.settings.volume);
  void applyModelSetting();
};

/** Downloads the low-poly models the first time they are wanted */
async function applyModelSetting(): Promise<void> {
  if (sim.settings.lowPolyModels) {
    try {
      await loadKit();
    } catch {
      // Keep the preference: one bad connection must not switch the models off for good
      hud.notify({ kind: 'warning', title: 'Modelos nuevos', message: 'No se pudieron descargar. Se usan los clásicos por ahora.' });
    }
  }
  setKitEnabled(sim.settings.lowPolyModels);
}

void applyModelSetting();
sceneMgr.setTitleMode(true);
builder.setEnabled(false);

// Auto-save every 15s and when the tab is hidden
let lastAutoSave = performance.now();
let hiddenSnapshot: SaveDataV1 | null = null;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenSnapshot = sim.serialize();
    saveToLocalStorage(hiddenSnapshot);
    return;
  }
  // requestAnimationFrame stops in background tabs, so credit the time away like a reload does
  const report = hiddenSnapshot && !sim.paused ? sim.applyOfflineProgress(hiddenSnapshot) : null;
  hiddenSnapshot = null;
  if (report) hud.presentOfflineReport(report);
});
window.addEventListener('pagehide', () => {
  // A tab closed while hidden must keep the timestamp taken when it was hidden
  if (document.visibilityState !== 'hidden') saveToLocalStorage(sim.serialize());
});

// Fixed-timestep simulation loop decoupled from Three.js render FPS
let prevFrame = performance.now();
let accumulator = 0;
let elapsed = 0;

function animate(now: number): void {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.1, (now - prevFrame) / 1000);
  prevFrame = now;
  elapsed += rawDt;

  const simDt = rawDt * sim.speedMultiplier;
  accumulator += simDt;
  let steps = 0;
  while (accumulator >= TICK_DT && steps < 6) {
    sim.step();
    accumulator -= TICK_DT;
    steps++;
  }
  // While paused no tick happens, so interpolating would make items jitter
  const alpha = sim.paused ? 1 : Math.min(1, accumulator / TICK_DT);

  builder.updatePan(rawDt, (dx, dz) => sceneMgr.panBy(dx, dz));
  builder.refreshPreview();
  sceneMgr.updateAtmosphere(rawDt, elapsed, sim.powerSummary, sim.events.isSolarFlare);
  buildingSync.sync(rawDt, elapsed);
  itemRenderer.update(sim, alpha, elapsed);
  sceneMgr.render();
  hud.tickSync(now);

  if (now - lastAutoSave > 15000) {
    lastAutoSave = now;
    saveToLocalStorage(sim.serialize());
  }
}

requestAnimationFrame(animate);

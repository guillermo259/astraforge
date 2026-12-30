import {
  BRIDGE_MAX_SPAN,
  BUILDINGS,
  HUB_X,
  HUB_Z,
  ISLANDS,
  PRESTIGE_UPGRADES,
  RESOURCES,
  SILO_CAPACITY,
  TICK_DT,
  TICK_RATE,
  TIERS,
  ACHIEVEMENTS,
  BELT_SUBSTEPS,
  DRONE_BATCH_SIZE,
  DRONE_BATCH_WAIT,
  REACTOR_FUEL_SECONDS,
  TEMP_DEPOSIT_SPEED,
} from './Recipes.ts';
import { Grid } from './Grid.ts';
import { PowerNetwork } from './PowerNetwork.ts';
import { StatsTracker, WINDOW_SECONDS } from './StatsTracker.ts';
import { EventSystem } from './EventSystem.ts';
import { CommandHistory } from './CommandHistory.ts';
import { createBuiltinBlueprints, decodeBlueprint } from './Blueprints.ts';
import { computeOfflineProgress } from './SaveSystem.ts';
import {
  ALL_RESOURCES,
  DIR_DX,
  DIR_DZ,
  dirFromDelta,
  oppositeDir,
  rotateDirCCW,
  rotateDirCW,
} from './Types.ts';
import type {
  BlueprintEntry,
  Building,
  BuildingType,
  Direction,
  DroneFlight,
  GameSettings,
  OfflineReport,
  PowerSummary,
  PrestigeState,
  PrestigeUpgradeDef,
  ResourceId,
  ResourceItem,
  SaveDataV1,
  SavedBlueprint,
  SerializedBuilding,
  SimCallbacks,
  TierDef,
} from './Types.ts';

function hasRecipeInputs(b: Building): boolean {
  const inputs = BUILDINGS[b.type].recipe!.inputs;
  for (const key in inputs) {
    const res = key as ResourceId;
    if ((b.inputBuffer[res] ?? 0) < (inputs[res] ?? 0)) return false;
  }
  return true;
}

function emptyResourceRecord(): Record<ResourceId, number> {
  const rec = {} as Record<ResourceId, number>;
  for (const r of ALL_RESOURCES) rec[r] = 0;
  return rec;
}

function isResource(v: unknown): v is ResourceId {
  return ALL_RESOURCES.includes(v as ResourceId);
}

/** Saves can be hand-edited or shared, so every numeric field is checked on load */
function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function resourceRecord(source: Partial<Record<ResourceId, number>> | undefined): Record<ResourceId, number> {
  const rec = emptyResourceRecord();
  for (const r of ALL_RESOURCES) rec[r] = num(source?.[r]);
  return rec;
}

export class Simulation {
  readonly grid = new Grid();
  readonly power = new PowerNetwork();
  readonly stats = new StatsTracker();
  readonly events = new EventSystem();
  readonly history = new CommandHistory();

  simTick = 0;
  simTime = 0;
  dayCycleTime = 14; // Start in crisp bright morning light
  totalPlayTime = 0;
  credits = 180;
  tier = 0;
  beaconComplete = false;
  goalSustainTimers: number[] = [];
  lifetimeDelivered = emptyResourceRecord();
  tierBaseline = emptyResourceRecord();
  stockpile = emptyResourceRecord();
  totalBuilt = 0;
  paused = false;
  speedMultiplier = 1;

  achievements = new Set<string>();
  blueprints: SavedBlueprint[] = createBuiltinBlueprints();
  prestige: PrestigeState = {
    ascensions: 0,
    aetherCores: 0,
    totalAetherEarned: 0,
    upgrades: {
      rail_speed: 0,
      drill_speed: 0,
      solar_yield: 0,
      start_credits: 0,
    },
  };

  settings: GameSettings = {
    muted: false,
    volume: 0.45,
    highQuality: true,
    meteorEvents: true,
    cameraHintDismissed: false,
    guideEnabled: true,
    guideStep: 0,
    lowPolyModels: true,
  };

  drones: DroneFlight[] = [];
  powerSummary: PowerSummary;
  offlineReport: OfflineReport | null = null;

  private nextBuildingId = 1;
  private nextItemId = 1;
  private nextDroneId = 1;
  /** Advances once per belt sub-step; items move at most once per stamp */
  private stamp = 0;
  private wasEclipseWithBattery = false;
  /** Rates from the loaded save, kept until the stats window refills */
  private carriedRates = emptyResourceRecord();
  private carriedRatesUntil = 0;
  private callbacks: SimCallbacks;

  constructor(callbacks: SimCallbacks = {}) {
    this.callbacks = callbacks;
    this.grid.setUnlockedByTier(0);
    this.seedStarterLayout();
    this.goalSustainTimers = new Array(TIERS[0].goals.length).fill(0);
    this.powerSummary = this.evaluatePower(0);
  }

  private seedStarterLayout(): void {
    this.placeBuildingRaw(HUB_X, HUB_Z, 'hub', 0);
    // Tiny welcoming hint: one iron extractor pointing toward the Hub so player instantly grasps the goal
    this.placeBuildingRaw(-4, 0, 'extractor', 1);
    this.placeBuildingRaw(-3, 0, 'rail', 1);
  }

  get currentTierDef(): TierDef {
    return TIERS[Math.min(this.tier, TIERS.length - 1)];
  }

  get beaconStage(): number {
    // 0..4 visual stages of the Orbital Beacon atop the Hub
    if (this.beaconComplete) return 4;
    if (this.tier < 2) return 0;
    if (this.tier === 2) return this.isDeliveryGoalDone('plate') ? 1 : 0;
    if (this.tier < TIERS.length - 1) return 1;
    if (!this.isDeliveryGoalDone('circuit')) return 1;
    return this.isDeliveryGoalDone('wafer') ? 3 : 2;
  }

  private isDeliveryGoalDone(resource: ResourceId): boolean {
    const i = this.currentTierDef.goals.findIndex((g) => g.kind === 'deliver' && g.resource === resource);
    return i >= 0 && this.getGoalProgress(i).done;
  }

  get railSpeedMult(): number {
    return 1 + this.prestige.upgrades.rail_speed * 0.18;
  }

  get drillSpeedMult(): number {
    return 1 + this.prestige.upgrades.drill_speed * 0.2;
  }

  get solarPrestigeMult(): number {
    return 1 + this.prestige.upgrades.solar_yield * 0.25;
  }

  isBuildingUnlocked(type: BuildingType): boolean {
    return BUILDINGS[type].unlockTier <= this.tier;
  }

  private placeBuildingRaw(
    x: number,
    z: number,
    type: BuildingType,
    dir: Direction,
    filterResource: ResourceId | null = null,
    deferConnections = false,
  ): Building | null {
    const cell = this.grid.getCell(x, z);
    if (!cell) return null;

    const b: Building = {
      id: this.nextBuildingId++,
      type,
      x,
      z,
      dir,
      inDir: null,
      slots: [null, null],
      inputBuffer: {},
      outputQueue: [],
      bridgeQueue: [],
      siloResource: null,
      siloCount: 0,
      filterResource: filterResource ?? (type === 'filter' ? 'slag' : null),
      moveAccum: 0,
      craftProgress: 0,
      rrIndex: 0,
      fuelTicks: type === 'reactor' ? 28 * TICK_RATE : 0, // Friendly starter reserve
      bridgeTarget: null,
      bridgeSpan: 0,
      damaged: false,
      status: 'ok',
      efficiency: 1,
      edgeBonus: type === 'solar' && cell.isEdge,
      relayBoost: false,
      overclockBoost: false,
      droneCooldown: 0,
      processedCount: 0,
      invested: BUILDINGS[type].cost,
    };

    cell.building = b;
    if (!deferConnections) {
      this.recomputeNeighborCurves(x, z);
      this.recomputeBridges();
    }
    return b;
  }

  canPlace(x: number, z: number, type: BuildingType): { ok: boolean; reason?: string; upgrade?: boolean } {
    if (!this.isBuildingUnlocked(type)) {
      return { ok: false, reason: `Se desbloquea en Tier ${BUILDINGS[type].unlockTier}` };
    }
    const cell = this.grid.getCell(x, z);
    if (!cell) return { ok: false, reason: 'Fuera del asteroide' };
    if (!this.grid.isCellUnlocked(x, z)) {
      const isl = ISLANDS.find((i) => i.id === cell.island);
      return { ok: false, reason: `${isl?.name ?? 'Isla'} bloqueada (Tier ${isl?.unlockTier ?? '?'})` };
    }

    const meta = BUILDINGS[type];
    const existing = cell.building;

    if (existing) {
      if (existing.type === type) return { ok: false, reason: 'Ya construido' };
      // Allow in-place upgrade Mk.I -> Mk.II
      if (meta.upgradesFrom && existing.type === meta.upgradesFrom) {
        if (this.credits < meta.cost) return { ok: false, reason: `Faltan ${meta.cost - this.credits} cr` };
        return { ok: true, upgrade: true };
      }
      return { ok: false, reason: 'Celda ocupada' };
    }

    if (this.credits < meta.cost) {
      return { ok: false, reason: `Faltan ${meta.cost - this.credits} cr` };
    }
    return { ok: true };
  }

  placeBuilding(
    x: number,
    z: number,
    type: BuildingType,
    dir: Direction,
    recordHistory = true,
    filterResource: ResourceId | null = null,
  ): { ok: boolean; upgraded?: boolean; building?: Building; reason?: string } {
    const check = this.canPlace(x, z, type);
    if (!check.ok) return { ok: false, reason: check.reason };

    const cell = this.grid.getCell(x, z)!;
    const prev = cell.building
      ? {
          type: cell.building.type,
          dir: cell.building.dir,
          filterResource: cell.building.filterResource,
          invested: cell.building.invested,
        }
      : null;

    if (check.upgrade && cell.building) {
      // Preserve items & facing direction when upgrading Mk.I -> Mk.II!
      const b = cell.building;
      this.credits -= BUILDINGS[type].cost;
      b.invested += BUILDINGS[type].cost;
      b.type = type;
      b.damaged = false;
      this.unlockAchievement('mk2_upgrade');
      if (recordHistory) {
        this.history.record({ x, z, prev, next: { type, dir: b.dir, filterResource: b.filterResource } });
      }
      return { ok: true, upgraded: true, building: b };
    }

    this.credits -= BUILDINGS[type].cost;
    const b = this.placeBuildingRaw(x, z, type, dir, filterResource)!;
    this.totalBuilt++;

    if (b.type === 'solar' && cell.isEdge) {
      this.unlockAchievement('edge_solar');
    }
    if (b.type === 'recycler') {
      this.unlockAchievement('zero_waste');
    }
    if (recordHistory) {
      this.history.record({ x, z, prev, next: { type, dir, filterResource: b.filterResource } });
    }
    return { ok: true, building: b };
  }

  /** Smart rail curve update when dragging consecutive rails */
  orientRailCurve(x: number, z: number, outgoingDir: Direction): void {
    const b = this.grid.getCell(x, z)?.building;
    if (!b || (b.type !== 'rail' && b.type !== 'rail_mk2')) return;
    b.dir = outgoingDir;
    this.recomputeNeighborCurves(x, z);
    this.recomputeBridges();
  }

  recomputeNeighborCurves(x: number, z: number): void {
    const coords = [
      [x, z],
      [x + 1, z],
      [x - 1, z],
      [x, z + 1],
      [x, z - 1],
    ];
    for (const [cx, cz] of coords) {
      const b = this.grid.getCell(cx, cz)?.building;
      if (!b || (b.type !== 'rail' && b.type !== 'rail_mk2')) continue;
      const backDir = oppositeDir(b.dir);
      const backNeighbor = this.grid.getNeighbor(cx, cz, backDir)?.building;
      if (backNeighbor && this.doesBuildingOutputToward(backNeighbor, b.dir)) {
        b.inDir = backDir;
        continue;
      }
      // Check side feeds for automatic visual curve
      const leftDir = rotateDirCCW(b.dir);
      const rightDir = rotateDirCW(b.dir);
      const leftB = this.grid.getNeighbor(cx, cz, leftDir)?.building;
      const rightB = this.grid.getNeighbor(cx, cz, rightDir)?.building;
      if (leftB && this.doesBuildingOutputToward(leftB, oppositeDir(leftDir))) {
        b.inDir = leftDir;
      } else if (rightB && this.doesBuildingOutputToward(rightB, oppositeDir(rightDir))) {
        b.inDir = rightDir;
      } else {
        b.inDir = null;
      }
    }
  }

  private doesBuildingOutputToward(b: Building, travelDir: Direction): boolean {
    if (b.type === 'hub' || b.type === 'vent' || b.type === 'solar' || b.type === 'battery' || b.type === 'relay' || b.type === 'shield' || b.type === 'overclocker' || b.type === 'reactor' || b.type === 'drone_pad') {
      return false;
    }
    if (b.type === 'splitter') {
      return travelDir !== oppositeDir(b.dir);
    }
    if (b.type === 'filter') {
      return travelDir === b.dir || travelDir === rotateDirCW(b.dir);
    }
    return b.dir === travelDir;
  }

  bridgeRevision = 0;

  recomputeBridges(): void {
    this.bridgeRevision++;
    const all = this.grid.getAllBuildings();
    for (const b of all) {
      if (b.type !== 'bridge') continue;
      b.bridgeTarget = null;
      b.bridgeSpan = 0;
      const dx = DIR_DX[b.dir];
      const dz = DIR_DZ[b.dir];
      for (let dist = 1; dist <= BRIDGE_MAX_SPAN; dist++) {
        const tx = b.x + dx * dist;
        const tz = b.z + dz * dist;
        const target = this.grid.getCell(tx, tz);
        if (!target || !this.grid.isCellUnlocked(tx, tz)) continue;
        if (target.building && target.building.type !== 'solar' && target.building.type !== 'battery' && target.building.type !== 'relay' && target.building.type !== 'shield' && target.building.type !== 'overclocker') {
          const crossing = this.isCrossingRail(target.building, b.dir);
          // A crossing belt is only the target when nothing lies beyond it
          if (!crossing || !b.bridgeTarget) {
            b.bridgeTarget = { x: tx, z: tz };
            b.bridgeSpan = dist;
          }
          if (!crossing) break;
        }
      }
    }
  }

  /** A belt running perpendicular to `dir` that is already fed from behind */
  private isCrossingRail(b: Building, dir: Direction): boolean {
    if (b.type !== 'rail' && b.type !== 'rail_mk2') return false;
    if (b.dir === dir || b.dir === oppositeDir(dir)) return false;
    const feeder = this.grid.getNeighbor(b.x, b.z, oppositeDir(b.dir))?.building;
    return Boolean(feeder && this.doesBuildingOutputToward(feeder, b.dir));
  }

  removeBuilding(x: number, z: number, recordHistory = true): boolean {
    const cell = this.grid.getCell(x, z);
    if (!cell?.building) return false;
    const b = cell.building;
    if (!BUILDINGS[b.type].removable) return false;

    const prev = { type: b.type, dir: b.dir, filterResource: b.filterResource, invested: b.invested };
    // 100% refund encourages joyful refactoring!
    this.credits += b.invested;
    cell.building = null;
    this.recomputeNeighborCurves(x, z);
    this.recomputeBridges();
    if (recordHistory) {
      this.history.record({ x, z, prev, next: null });
    }
    return true;
  }

  repairBuilding(x: number, z: number): boolean {
    const b = this.grid.getCell(x, z)?.building;
    if (!b || !b.damaged) return false;
    b.damaged = false;
    return true;
  }

  repairAll(): number {
    let count = 0;
    for (const b of this.grid.getAllBuildings()) {
      if (b.damaged) {
        b.damaged = false;
        count++;
      }
    }
    return count;
  }

  getDamagedCount(): number {
    let n = 0;
    for (const b of this.grid.getAllBuildings()) if (b.damaged) n++;
    return n;
  }

  cycleFilterResource(x: number, z: number): ResourceId | null {
    const b = this.grid.getCell(x, z)?.building;
    if (!b || b.type !== 'filter') return null;
    const idx = b.filterResource ? ALL_RESOURCES.indexOf(b.filterResource) : -1;
    const next = ALL_RESOURCES[(idx + 1) % ALL_RESOURCES.length];
    b.filterResource = next;
    return next;
  }

  setFilterResource(x: number, z: number, resource: ResourceId): void {
    const b = this.grid.getCell(x, z)?.building;
    if (!b || b.type !== 'filter') return;
    b.filterResource = resource;
  }

  rotateBuilding(x: number, z: number): boolean {
    const b = this.grid.getCell(x, z)?.building;
    if (!b || b.type === 'hub') return false;
    const prev = { type: b.type, dir: b.dir, filterResource: b.filterResource, invested: b.invested };
    b.dir = rotateDirCW(b.dir);
    this.history.record({ x, z, prev, next: { type: b.type, dir: b.dir, filterResource: b.filterResource } });
    this.recomputeNeighborCurves(x, z);
    this.recomputeBridges();
    return true;
  }

  undo(): number {
    const batch = this.history.popUndo();
    if (!batch) return 0;
    let applied = 0;
    for (let i = batch.length - 1; i >= 0; i--) {
      const entry = batch[i];
      if (!entry.prev) {
        if (this.removeBuilding(entry.x, entry.z, false)) applied++;
      } else {
        const cell = this.grid.getCell(entry.x, entry.z);
        const cur = cell?.building;
        if (cur && cur.type === entry.prev.type) {
          // A rotation: turn it back in place so items and stored contents survive
          cur.dir = entry.prev.dir;
          this.recomputeNeighborCurves(entry.x, entry.z);
          this.recomputeBridges();
          applied++;
          continue;
        }
        if (cur && BUILDINGS[cur.type].upgradesFrom === entry.prev.type) {
          // Revert an upgrade in place so items on it survive
          this.credits += cur.invested - entry.prev.invested;
          cur.type = entry.prev.type;
          cur.invested = entry.prev.invested;
          applied++;
          continue;
        }
        if (cell && cur && cur.type !== 'hub') {
          this.credits += cur.invested;
          cell.building = null;
        }
        const cost = entry.prev.invested;
        if (this.credits >= cost && cell) {
          this.credits -= cost;
          const b = this.placeBuildingRaw(entry.x, entry.z, entry.prev.type, entry.prev.dir, entry.prev.filterResource);
          if (b) b.invested = cost;
          applied++;
        }
      }
    }
    return applied;
  }

  applyBlueprint(entries: BlueprintEntry[], originX: number, originZ: number): { placed: number; skipped: number } {
    let placed = 0;
    let skipped = 0;
    this.history.beginBatch();
    for (const e of entries) {
      const res = this.placeBuilding(originX + e.dx, originZ + e.dz, e.type, e.dir, true, e.filterResource ?? null);
      if (res.ok) placed++;
      else skipped++;
    }
    this.history.endBatch();
    if (placed > 0) this.unlockAchievement('blueprint_user');
    return { placed, skipped };
  }

  saveBlueprint(name: string, code: string, count: number): SavedBlueprint {
    const bp: SavedBlueprint = {
      id: `bp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || 'Blueprint',
      code,
      createdAt: Date.now(),
      count,
    };
    this.blueprints.push(bp);
    this.unlockAchievement('blueprint_user');
    return bp;
  }

  importBlueprint(name: string, code: string): SavedBlueprint | null {
    const decoded = decodeBlueprint(code);
    if (!decoded) return null;
    return this.saveBlueprint(name, code.trim(), decoded.length);
  }

  deleteBlueprint(id: string): void {
    this.blueprints = this.blueprints.filter((b) => b.id !== id || b.builtin);
  }

  private evaluatePower(dt: number): PowerSummary {
    return this.power.evaluate(
      this.grid.getAllBuildings(),
      (x, z) => this.grid.getCell(x, z),
      this.dayCycleTime,
      dt,
      this.events.isSolarFlare,
      this.solarPrestigeMult,
    );
  }

  private newItem(type: ResourceId, x: number, z: number, slot: number): ResourceItem {
    return {
      id: this.nextItemId++,
      type,
      prevX: x,
      prevZ: z,
      prevSlot: slot,
      slot,
      progress: 1,
      movedTick: this.stamp,
    };
  }

  step(): void {
    if (this.paused) return;
    const dt = TICK_DT;
    this.simTick++;
    this.stamp = this.simTick * BELT_SUBSTEPS;
    this.simTime += dt;
    this.dayCycleTime += dt;
    this.totalPlayTime += dt;

    // Update space events
    this.events.tick(
      dt,
      this.tier,
      this.grid,
      this.settings.meteorEvents,
      (ev) => this.callbacks.onNotify?.(ev),
      (x, z) => {
        this.unlockAchievement('shield_hero');
        this.callbacks.onMeteorIntercept?.(x, z);
      },
      (x, z) => this.callbacks.onMeteorHit?.(x, z),
    );
    this.grid.tickTempDeposits();

    // Evaluate power network
    this.powerSummary = this.evaluatePower(dt);
    this.stats.recordPowerSample(dt, this.powerSummary.generation, this.powerSummary.consumption);

    // Track eclipse survival achievement
    if (this.powerSummary.isEclipse && (this.powerSummary.batteryCapacity > 0 || this.powerSummary.reactorGeneration > 0)) {
      this.wasEclipseWithBattery = true;
    } else if (!this.powerSummary.isEclipse && this.wasEclipseWithBattery) {
      this.wasEclipseWithBattery = false;
      if (this.powerSummary.efficiency > 0.95) {
        this.unlockAchievement('eclipse_survivor');
      }
    }

    const buildings = this.grid.getAllBuildings();
    const eff = this.powerSummary.efficiency;

    // Sync prev coordinates on all items for smooth rendering interpolation
    for (const b of buildings) {
      for (let s = 0; s < 2; s++) {
        const it = b.slots[s];
        if (it) {
          it.prevX = b.x;
          it.prevZ = b.z;
          it.prevSlot = s;
        }
      }
      b.efficiency = b.damaged ? 0 : eff;
    }

    // 1. Update machines (fuel, crafting, extractors, vents, drones)
    for (const b of buildings) {
      this.tickMachine(b, dt);
    }

    // 2. Update bridges internal queues
    for (const b of buildings) {
      if (b.type === 'bridge' && !b.damaged) {
        this.tickBridge(b);
      }
    }

    // 3. Move items forward along belts, splitters, filters, mergers, silos
    for (let sub = 0; sub < BELT_SUBSTEPS; sub++) {
      this.stamp = this.simTick * BELT_SUBSTEPS + sub;
      this.tickTransport(buildings, eff);
    }

    // 4. Advance flying courier drones
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const d = this.drones[i];
      d.progress += dt / d.duration;
      if (d.progress >= 1) {
        this.deliverToHub(d.resource, d.amount, d.endX, d.endZ);
        this.drones.splice(i, 1);
      }
    }

    // 5. Refresh status badges
    for (const b of buildings) {
      b.status = this.computeBuildingStatus(b);
    }

    // 6. Check throughput achievement & contract progression
    if (this.stats.getTotalRatePerMin(this.simTime) >= 60) {
      this.unlockAchievement('speed_demon');
    }
    this.checkTierProgress(dt);
  }

  private tickTransport(buildings: readonly Building[], eff: number): void {
    // Deterministic order: move front slots first into downstream cells, then internal slot 0 -> 1
    for (const b of buildings) {
      if (b.damaged) continue;
      if (b.type === 'rail' || b.type === 'rail_mk2') {
        this.tickBeltTransfer(b, eff);
      } else if (b.type === 'splitter') {
        this.tickSplitter(b);
      } else if (b.type === 'filter') {
        this.tickFilter(b);
      } else if (b.type === 'merger') {
        this.tickMerger(b);
      } else if (b.type === 'silo') {
        this.tickSilo(b);
      }
    }

    // Internal back-to-front slide on rails
    for (const b of buildings) {
      if (b.damaged) continue;
      if (b.type === 'rail' || b.type === 'rail_mk2') this.slideToFront(b);
    }
  }

  private slideToFront(b: Building): void {
    const back = b.slots[0];
    if (b.slots[1] || !back || back.movedTick >= this.stamp) return;
    back.slot = 1;
    back.movedTick = this.stamp;
    b.slots[1] = back;
    b.slots[0] = null;
  }

  private getMachineSpeedMult(b: Building): number {
    const meta = BUILDINGS[b.type];
    let mult = (meta.drillSpeed ?? 1) * this.drillSpeedMult * b.efficiency;
    if (b.overclockBoost) mult *= 1.5;
    if (meta.drillSpeed && this.grid.getCell(b.x, b.z)?.tempDeposit) mult *= TEMP_DEPOSIT_SPEED;
    return mult;
  }

  private tickMachine(b: Building, dt: number): void {
    if (b.damaged) return;

    if (b.type === 'reactor') {
      if (b.fuelTicks > 0) {
        b.fuelTicks--;
      }
      // Pull coolant or plasma from inputBuffer to refuel
      if (b.fuelTicks < 8 * TICK_RATE) {
        if ((b.inputBuffer.plasma ?? 0) >= 1) {
          b.inputBuffer.plasma = (b.inputBuffer.plasma ?? 0) - 1;
          b.fuelTicks += REACTOR_FUEL_SECONDS.plasma * TICK_RATE;
          b.processedCount++;
        } else if ((b.inputBuffer.coolant ?? 0) >= 1) {
          b.inputBuffer.coolant = (b.inputBuffer.coolant ?? 0) - 1;
          b.fuelTicks += REACTOR_FUEL_SECONDS.coolant * TICK_RATE;
          b.processedCount++;
        }
      }
      return;
    }

    if (b.type === 'drone_pad') {
      if (b.outputQueue.length > 0 || (b.siloResource && b.siloCount > 0)) {
        b.droneCooldown -= dt * Math.max(0.25, b.efficiency);
        if (b.siloResource && (b.siloCount >= DRONE_BATCH_SIZE || (b.siloCount > 0 && b.droneCooldown <= 0))) {
          const amount = Math.min(DRONE_BATCH_SIZE, b.siloCount);
          const res = b.siloResource;
          b.siloCount -= amount;
          if (b.siloCount === 0) b.siloResource = null;
          b.droneCooldown = DRONE_BATCH_WAIT;
          b.processedCount += amount;
          this.drones.push({
            id: this.nextDroneId++,
            resource: res,
            amount,
            startX: b.x,
            startZ: b.z,
            endX: HUB_X,
            endZ: HUB_Z,
            progress: 0,
            duration: Math.max(2.2, Math.hypot(b.x - HUB_X, b.z - HUB_Z) * 0.24),
          });
          this.unlockAchievement('sky_courier');
        }
      }
      return;
    }

    const meta = BUILDINGS[b.type];

    // Extractor
    if (b.type === 'extractor' || b.type === 'extractor_mk2') {
      const dep = this.grid.getDeposit(b.x, b.z);
      if (!dep) return;
      const craftTime = meta.recipe!.craftSeconds;
      if (b.outputQueue.length < 2) {
        b.craftProgress += dt * this.getMachineSpeedMult(b);
        if (b.craftProgress >= craftTime) {
          b.craftProgress -= craftTime;
          b.outputQueue.push(dep);
          b.processedCount++;
        }
      }
      this.tryPushMachineOutput(b);
      return;
    }

    // Vent (only works on edge!)
    if (b.type === 'vent') {
      const cell = this.grid.getCell(b.x, b.z);
      if (!cell?.isEdge) return;
      if (b.outputQueue.length > 0) {
        b.outputQueue.shift();
        b.processedCount++;
      }
      return;
    }

    // Recipe machines
    if (!meta.recipe) return;
    if (b.outputQueue.length < 2) {
      if (hasRecipeInputs(b)) {
        b.craftProgress += dt * this.getMachineSpeedMult(b);
        if (b.craftProgress >= meta.recipe.craftSeconds) {
          b.craftProgress -= meta.recipe.craftSeconds;
          for (const [res, amt] of Object.entries(meta.recipe.inputs)) {
            b.inputBuffer[res as ResourceId] = (b.inputBuffer[res as ResourceId] ?? 0) - (amt ?? 0);
          }
          for (const [res, amt] of Object.entries(meta.recipe.outputs)) {
            for (let k = 0; k < (amt ?? 0); k++) {
              b.outputQueue.push(res as ResourceId);
            }
          }
          b.processedCount++;
        }
      } else {
        b.craftProgress = Math.max(0, b.craftProgress - dt * 0.5);
      }
    }
    this.tryPushMachineOutput(b);
  }

  private tryPushMachineOutput(b: Building): void {
    if (b.outputQueue.length === 0) return;
    const res = b.outputQueue[0];
    const target = this.grid.getNeighbor(b.x, b.z, b.dir)?.building;
    if (target && this.tryAcceptItem(target, res, b.x, b.z, b.dir)) {
      b.outputQueue.shift();
    }
  }

  private tickBridge(b: Building): void {
    const travelTicks = Math.max(2, b.bridgeSpan * 2);
    for (const q of b.bridgeQueue) {
      if (q.ticksLeft > 0) q.ticksLeft--;
    }
    if (b.bridgeQueue.length > 0 && b.bridgeQueue[0].ticksLeft <= 0 && b.bridgeTarget) {
      const target = this.grid.getCell(b.bridgeTarget.x, b.bridgeTarget.z)?.building;
      if (target && this.tryAcceptItem(target, b.bridgeQueue[0].type, b.x, b.z, b.dir)) {
        b.bridgeQueue.shift();
        b.processedCount++;
      }
    }
    void travelTicks;
  }

  private tickBeltTransfer(b: Building, eff: number): void {
    const baseSpeed = (BUILDINGS[b.type].railSpeed ?? 1) * this.railSpeedMult * Math.max(0.3, eff);
    b.moveAccum += (baseSpeed * 0.42) / BELT_SUBSTEPS; // Base ~5 cells/sec, Mk.II ~10 cells/sec
    if (b.moveAccum < 1) return;
    b.moveAccum -= 1;

    const front = b.slots[1];
    if (front && front.movedTick < this.stamp) {
      const target = this.grid.getNeighbor(b.x, b.z, b.dir)?.building;
      if (target && this.tryAcceptItem(target, front.type, b.x, b.z, b.dir)) {
        b.slots[1] = null;
        b.processedCount++;
      }
    }
    this.slideToFront(b);
  }

  private tickSplitter(b: Building): void {
    const item = b.slots[0] ?? b.slots[1];
    if (!item || item.movedTick >= this.stamp) return;
    const dirs: Direction[] = [b.dir, rotateDirCW(b.dir), rotateDirCCW(b.dir)];
    for (let i = 0; i < 3; i++) {
      const idx = (b.rrIndex + i) % 3;
      const d = dirs[idx];
      const target = this.grid.getNeighbor(b.x, b.z, d)?.building;
      // Never push back into a line that feeds this splitter
      if (target && target.type !== 'splitter' && this.doesBuildingOutputToward(target, oppositeDir(d))) continue;
      if (target && this.tryAcceptItem(target, item.type, b.x, b.z, d)) {
        b.slots[0] = null;
        b.slots[1] = null;
        b.rrIndex = (idx + 1) % 3;
        b.processedCount++;
        return;
      }
    }
  }

  private tickFilter(b: Building): void {
    const item = b.slots[0] ?? b.slots[1];
    if (!item || item.movedTick >= this.stamp) return;
    const match = b.filterResource !== null && item.type === b.filterResource;
    const outDir = match ? rotateDirCW(b.dir) : b.dir;
    const target = this.grid.getNeighbor(b.x, b.z, outDir)?.building;
    if (target && this.tryAcceptItem(target, item.type, b.x, b.z, outDir)) {
      b.slots[0] = null;
      b.slots[1] = null;
      b.processedCount++;
    }
  }

  private tickMerger(b: Building): void {
    const item = b.slots[0] ?? b.slots[1];
    if (!item || item.movedTick >= this.stamp) return;
    const target = this.grid.getNeighbor(b.x, b.z, b.dir)?.building;
    if (target && this.tryAcceptItem(target, item.type, b.x, b.z, b.dir)) {
      b.slots[0] = null;
      b.slots[1] = null;
      b.processedCount++;
    }
  }

  private tickSilo(b: Building): void {
    if (!b.siloResource || b.siloCount <= 0) return;
    const target = this.grid.getNeighbor(b.x, b.z, b.dir)?.building;
    if (target && this.tryAcceptItem(target, b.siloResource, b.x, b.z, b.dir)) {
      b.siloCount--;
      if (b.siloCount === 0) b.siloResource = null;
      b.processedCount++;
    }
  }

  tryAcceptItem(
    target: Building,
    resource: ResourceId,
    fromX: number,
    fromZ: number,
    travelDir: Direction,
  ): boolean {
    if (target.damaged) return false;

    if (target.type === 'hub') {
      this.deliverToHub(resource, 1, fromX, fromZ);
      target.processedCount++;
      return true;
    }

    if (target.type === 'rail' || target.type === 'rail_mk2') {
      if (target.slots[0]) return false;
      const it = this.newItem(resource, target.x, target.z, 0);
      it.prevX = fromX;
      it.prevZ = fromZ;
      it.prevSlot = 1;
      it.movedTick = this.stamp;
      target.slots[0] = it;
      return true;
    }

    if (target.type === 'splitter' || target.type === 'filter' || target.type === 'merger') {
      if (target.slots[0] || target.slots[1]) return false;
      // Don't accept straight backwards into own output
      if (travelDir === oppositeDir(target.dir) && target.type !== 'merger') return false;
      const it = this.newItem(resource, target.x, target.z, 0);
      it.prevX = fromX;
      it.prevZ = fromZ;
      it.prevSlot = 1;
      it.movedTick = this.stamp;
      target.slots[0] = it;
      return true;
    }

    if (target.type === 'bridge') {
      if (!target.bridgeTarget) return false;
      if (target.bridgeQueue.length >= 4) return false;
      target.bridgeQueue.push({
        type: resource,
        ticksLeft: Math.max(2, Math.round((target.bridgeSpan * 2) / this.railSpeedMult)),
      });
      return true;
    }

    if (target.type === 'silo') {
      if (target.siloCount >= SILO_CAPACITY) return false;
      if (target.siloResource && target.siloResource !== resource) return false;
      target.siloResource = resource;
      target.siloCount++;
      return true;
    }

    if (target.type === 'drone_pad') {
      if (target.siloCount >= 16) return false;
      if (target.siloResource && target.siloResource !== resource) return false;
      if (target.siloCount === 0) target.droneCooldown = DRONE_BATCH_WAIT;
      target.siloResource = resource;
      target.siloCount++;
      return true;
    }

    if (target.type === 'vent') {
      const cell = this.grid.getCell(target.x, target.z);
      if (!cell?.isEdge) return false;
      if (target.outputQueue.length >= 2) return false;
      target.outputQueue.push(resource);
      return true;
    }

    if (target.type === 'reactor') {
      if (resource !== 'coolant' && resource !== 'plasma') return false;
      const cur = target.inputBuffer[resource] ?? 0;
      if (cur >= 6) return false;
      target.inputBuffer[resource] = cur + 1;
      return true;
    }

    // Recipe processing machines
    const meta = BUILDINGS[target.type];
    if (meta.recipe && resource in meta.recipe.inputs) {
      const need = meta.recipe.inputs[resource] ?? 1;
      const cur = target.inputBuffer[resource] ?? 0;
      if (cur >= Math.max(4, need * 3)) return false;
      target.inputBuffer[resource] = cur + 1;
      return true;
    }

    return false;
  }

  private deliverToHub(resource: ResourceId, amount: number, worldX: number, worldZ: number): void {
    this.lifetimeDelivered[resource] += amount;
    this.stockpile[resource] += amount;
    const credits = RESOURCES[resource].creditValue * amount;
    this.credits += credits;
    this.stats.recordDelivery(this.simTime, resource, amount);

    if (resource === 'ingot') this.unlockAchievement('first_ingot');
    if (resource === 'plate') this.unlockAchievement('first_plate');
    if (resource === 'circuit') this.unlockAchievement('first_circuit');
    if (resource === 'plasma') this.unlockAchievement('first_plasma');
    if (resource === 'wafer') this.unlockAchievement('first_wafer');

    this.callbacks.onHubDelivery?.({ resource, amount, worldX, worldZ, credits });
  }

  private computeBuildingStatus(b: Building): Building['status'] {
    if (b.damaged) return 'damaged';
    if (b.type === 'vent') {
      return this.grid.getCell(b.x, b.z)?.isEdge ? 'ok' : 'no_edge';
    }
    if (b.type === 'extractor' || b.type === 'extractor_mk2') {
      if (!this.grid.getDeposit(b.x, b.z)) return 'no_deposit';
      if (b.efficiency < 0.5) return 'low_power';
      if (b.outputQueue.length >= 2) return 'blocked';
      return 'ok';
    }
    if (b.type === 'reactor') {
      return b.fuelTicks > 0 ? 'ok' : 'no_fuel';
    }
    if (b.type === 'solar') {
      return this.powerSummary.solarFactor > 0.05 ? 'ok' : 'idle';
    }
    if (b.type === 'battery' || b.type === 'hub' || b.type === 'relay' || b.type === 'overclocker' || b.type === 'shield') {
      return b.efficiency < 0.5 && b.type !== 'hub' && b.type !== 'battery' ? 'low_power' : 'ok';
    }
    if (b.type === 'bridge') {
      return b.bridgeTarget ? 'ok' : 'blocked';
    }
    const meta = BUILDINGS[b.type];
    if (meta.recipe) {
      if (b.efficiency < 0.5) return 'low_power';
      if (b.outputQueue.length >= 2) return 'blocked';
      if ((b.inputBuffer.coolant ?? 0) < (meta.recipe.inputs.coolant ?? 0)) return 'no_fuel';
      return hasRecipeInputs(b) ? 'ok' : 'idle';
    }
    return 'ok';
  }

  getMissingInputs(b: Building): ResourceId[] {
    const inputs = BUILDINGS[b.type].recipe?.inputs ?? {};
    return (Object.keys(inputs) as ResourceId[]).filter((res) => (b.inputBuffer[res] ?? 0) < (inputs[res] ?? 0));
  }

  getGoalProgress(goalIndex: number): { current: number; target: number; done: boolean; sustainLeft: number } {
    const def = this.currentTierDef;
    const goal = def.goals[goalIndex];
    if (!goal) return { current: 0, target: 1, done: true, sustainLeft: 0 };

    if (goal.kind === 'deliver' && goal.resource) {
      const current = this.lifetimeDelivered[goal.resource] - this.tierBaseline[goal.resource];
      return { current, target: goal.target, done: current >= goal.target, sustainLeft: 0 };
    }
    if (goal.kind === 'build' && goal.building) {
      let current = 0;
      for (const b of this.grid.getAllBuildings()) {
        if (b.type === goal.building && !b.damaged) current++;
      }
      return { current, target: goal.target, done: current >= goal.target, sustainLeft: 0 };
    }
    if (goal.kind === 'rate' && goal.resource) {
      const rate = this.stats.getRatePerMin(this.simTime, goal.resource);
      const held = this.goalSustainTimers[goalIndex] ?? 0;
      const needed = goal.sustainSeconds ?? 10;
      return {
        current: rate,
        target: goal.target,
        done: held >= needed,
        sustainLeft: Math.max(0, needed - held),
      };
    }
    return { current: 0, target: goal.target, done: false, sustainLeft: 0 };
  }

  private checkTierProgress(dt: number): void {
    const def = this.currentTierDef;
    if (this.goalSustainTimers.length !== def.goals.length) {
      this.goalSustainTimers = new Array(def.goals.length).fill(0);
    }

    let allDone = true;
    for (let i = 0; i < def.goals.length; i++) {
      const g = def.goals[i];
      if (g.kind === 'rate' && g.resource) {
        const rate = this.stats.getRatePerMin(this.simTime, g.resource);
        if (rate >= g.target) {
          this.goalSustainTimers[i] = Math.min(g.sustainSeconds ?? 10, (this.goalSustainTimers[i] ?? 0) + dt);
        } else {
          this.goalSustainTimers[i] = Math.max(0, (this.goalSustainTimers[i] ?? 0) - dt * 0.6);
        }
      }
      if (!this.getGoalProgress(i).done) {
        allDone = false;
      }
    }

    if (allDone) {
      if (this.tier < TIERS.length - 1) {
        this.credits += def.rewardCredits;
        this.tier++;
        this.settings.guideStep = 0;
        this.tierBaseline = { ...this.lifetimeDelivered };
        const nextDef = this.currentTierDef;
        if (nextDef.unlocksIsland) {
          this.grid.unlockIsland(nextDef.unlocksIsland);
        }
        this.goalSustainTimers = new Array(nextDef.goals.length).fill(0);
        this.recomputeBridges();
        this.callbacks.onTierComplete?.(def);
      } else if (!this.beaconComplete) {
        this.beaconComplete = true;
        this.credits += def.rewardCredits;
        this.unlockAchievement('beacon_lit');
        this.callbacks.onBeaconComplete?.();
      }
    }
  }

  unlockAchievement(id: string): void {
    if (this.achievements.has(id)) return;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    this.achievements.add(id);
    this.callbacks.onAchievement?.(def);
  }

  getPendingAetherCores(): number {
    if (!this.beaconComplete) return 0;
    const score =
      (this.beaconComplete ? 4 : 0) +
      this.tier * 0.7 +
      Math.log10(1 + this.lifetimeDelivered.starcore * 8 + this.lifetimeDelivered.wafer * 2 + this.lifetimeDelivered.plasma * 0.6);
    return Math.max(0, Math.floor(score));
  }

  buyPrestigeUpgrade(id: PrestigeUpgradeDef['id']): boolean {
    const def = PRESTIGE_UPGRADES.find((u) => u.id === id);
    if (!def) return false;
    const lv = this.prestige.upgrades[id];
    if (lv >= def.maxLevel) return false;
    const cost = def.baseCost + lv;
    if (this.prestige.aetherCores < cost) return false;
    this.prestige.aetherCores -= cost;
    this.prestige.upgrades[id] = lv + 1;
    return true;
  }

  ascend(): number {
    if (!this.beaconComplete) return 0;
    const gain = Math.max(1, this.getPendingAetherCores());
    this.prestige.ascensions++;
    this.prestige.aetherCores += gain;
    this.prestige.totalAetherEarned += gain;
    this.unlockAchievement('first_ascension');

    // Reset sector while preserving blueprints, achievements, and prestige upgrades!
    this.grid.clearBuildings();
    this.grid.setUnlockedByTier(0);
    this.drones = [];
    this.events.reset();
    this.stats.reset();
    this.history.clear();
    this.power.batteryStored = 0;

    this.simTick = 0;
    this.simTime = 0;
    this.carriedRatesUntil = 0;
    this.dayCycleTime = 14;
    this.tier = 0;
    this.settings.guideStep = 0;
    this.beaconComplete = false;
    this.credits = 200 + this.prestige.upgrades.start_credits * 250;
    this.lifetimeDelivered = emptyResourceRecord();
    this.tierBaseline = emptyResourceRecord();
    this.stockpile = emptyResourceRecord();
    this.goalSustainTimers = new Array(TIERS[0].goals.length).fill(0);

    this.seedStarterLayout();
    this.powerSummary = this.evaluatePower(0);
    return gain;
  }

  /** Helper for drag-to-build rail orientation between last cell and new cell */
  getDragDirection(fromX: number, fromZ: number, toX: number, toZ: number): Direction | null {
    return dirFromDelta(toX - fromX, toZ - fromZ);
  }

  serialize(): SaveDataV1 {
    const buildings: SerializedBuilding[] = [];
    for (const b of this.grid.getAllBuildings()) {
      const sb: SerializedBuilding = {
        x: b.x,
        z: b.z,
        type: b.type,
        dir: b.dir,
      };
      if (b.damaged) sb.damaged = true;
      if (b.rrIndex) sb.rrIndex = b.rrIndex;
      // An empty reactor must be saved too, or reloading refills its starter fuel
      if (b.type === 'reactor' || b.fuelTicks > 0) sb.fuelTicks = b.fuelTicks;
      if (b.invested !== BUILDINGS[b.type].cost) sb.invested = b.invested;
      if (b.processedCount > 0) sb.processedCount = b.processedCount;
      if (b.filterResource) sb.filterResource = b.filterResource;
      if (b.siloResource && b.siloCount > 0) {
        sb.siloResource = b.siloResource;
        sb.siloCount = b.siloCount;
      }
      if (Object.keys(b.inputBuffer).length > 0) sb.inputBuffer = { ...b.inputBuffer };
      if (b.outputQueue.length > 0) sb.outputQueue = [...b.outputQueue];
      if (b.slots[0] || b.slots[1]) {
        sb.slots = [b.slots[0]?.type ?? null, b.slots[1]?.type ?? null];
      }
      buildings.push(sb);
    }

    const measuredRates = this.stats.getAllRatesPerMin(this.simTime);
    if (this.simTime < this.carriedRatesUntil) {
      for (const r of ALL_RESOURCES) measuredRates[r] = Math.max(measuredRates[r], this.carriedRates[r]);
    }

    return {
      schemaVersion: 2,
      savedAt: Date.now(),
      simTime: this.simTime,
      dayCycleTime: this.dayCycleTime,
      credits: this.credits,
      tier: this.tier,
      beaconComplete: this.beaconComplete,
      goalSustainTimers: [...this.goalSustainTimers],
      lifetimeDelivered: { ...this.lifetimeDelivered },
      tierBaseline: { ...this.tierBaseline },
      stockpile: { ...this.stockpile },
      measuredRates,
      lastEfficiency: this.powerSummary.efficiency,
      batteryStored: this.power.batteryStored,
      totalBuilt: this.totalBuilt,
      totalPlayTime: this.totalPlayTime,
      achievements: Array.from(this.achievements),
      prestige: {
        ascensions: this.prestige.ascensions,
        aetherCores: this.prestige.aetherCores,
        totalAetherEarned: this.prestige.totalAetherEarned,
        upgrades: { ...this.prestige.upgrades },
      },
      blueprints: this.blueprints.filter((b) => !b.builtin),
      buildings,
      settings: { ...this.settings },
    };
  }

  hydrate(save: SaveDataV1, applyOffline = true): OfflineReport | null {
    this.grid.clearBuildings();
    this.drones = [];
    this.events.reset();
    this.stats.reset();
    this.history.clear();

    this.simTime = num(save.simTime);
    this.dayCycleTime = num(save.dayCycleTime, 14);
    this.credits = num(save.credits, 180);
    this.tier = Math.max(0, Math.min(TIERS.length - 1, Math.trunc(num(save.tier))));
    this.beaconComplete = Boolean(save.beaconComplete);
    this.grid.setUnlockedByTier(this.tier);
    this.goalSustainTimers = Array.isArray(save.goalSustainTimers)
      ? save.goalSustainTimers.map((t) => num(t))
      : new Array(this.currentTierDef.goals.length).fill(0);
    this.lifetimeDelivered = resourceRecord(save.lifetimeDelivered);
    this.tierBaseline = resourceRecord(save.tierBaseline);
    this.stockpile = resourceRecord(save.stockpile);
    this.carriedRates = resourceRecord(save.measuredRates);
    this.carriedRatesUntil = this.simTime + WINDOW_SECONDS;
    this.totalBuilt = num(save.totalBuilt);
    this.totalPlayTime = num(save.totalPlayTime);
    this.power.batteryStored = num(save.batteryStored);
    this.achievements = new Set(save.achievements ?? []);
    if (save.prestige) {
      this.prestige = {
        ascensions: num(save.prestige.ascensions),
        aetherCores: num(save.prestige.aetherCores),
        totalAetherEarned: num(save.prestige.totalAetherEarned),
        upgrades: {
          rail_speed: num(save.prestige.upgrades?.rail_speed),
          drill_speed: num(save.prestige.upgrades?.drill_speed),
          solar_yield: num(save.prestige.upgrades?.solar_yield),
          start_credits: num(save.prestige.upgrades?.start_credits),
        },
      };
    }
    this.settings = {
      muted: Boolean(save.settings?.muted ?? this.settings.muted),
      volume: num(save.settings?.volume, this.settings.volume),
      highQuality: Boolean(save.settings?.highQuality ?? this.settings.highQuality),
      meteorEvents: Boolean(save.settings?.meteorEvents ?? this.settings.meteorEvents),
      guideEnabled: Boolean(save.settings?.guideEnabled ?? true),
      guideStep: Math.max(0, Math.trunc(num(save.settings?.guideStep))),
      cameraHintDismissed: Boolean(save.settings?.cameraHintDismissed ?? this.settings.cameraHintDismissed),
      lowPolyModels: Boolean(save.settings?.lowPolyModels ?? this.settings.lowPolyModels),
    };
    this.blueprints = [
      ...createBuiltinBlueprints(),
      ...(save.blueprints ?? [])
        .filter((b) => b && !b.builtin && typeof b.code === 'string')
        .map((b) => ({
          id: String(b.id),
          name: String(b.name).slice(0, 32),
          code: b.code,
          createdAt: num(b.createdAt),
          count: num(b.count),
        })),
    ];

    let hasHub = false;
    for (const sb of save.buildings) {
      if (!sb || !Object.hasOwn(BUILDINGS, sb.type)) continue;
      if (!Number.isInteger(sb.x) || !Number.isInteger(sb.z)) continue;
      const dir = ([0, 1, 2, 3] as const).find((d) => d === sb.dir) ?? 0;
      const filter = isResource(sb.filterResource) ? sb.filterResource : null;
      const b = this.placeBuildingRaw(sb.x, sb.z, sb.type, dir, filter, true);
      if (!b) continue;
      if (b.type === 'hub') hasHub = true;
      b.damaged = Boolean(sb.damaged);
      b.rrIndex = Math.abs(Math.trunc(num(sb.rrIndex))) % 3;
      b.fuelTicks = num(sb.fuelTicks, b.fuelTicks);
      b.processedCount = num(sb.processedCount);
      b.invested = num(sb.invested, b.invested);
      if (isResource(sb.siloResource) && num(sb.siloCount) > 0) {
        b.siloResource = sb.siloResource;
        b.siloCount = Math.min(SILO_CAPACITY, Math.trunc(num(sb.siloCount)));
      }
      for (const r of ALL_RESOURCES) {
        const n = num(sb.inputBuffer?.[r]);
        if (n > 0) b.inputBuffer[r] = n;
      }
      if (Array.isArray(sb.outputQueue)) b.outputQueue = sb.outputQueue.filter(isResource);
      for (const slot of [0, 1] as const) {
        const res = sb.slots?.[slot];
        if (isResource(res)) b.slots[slot] = this.newItem(res, b.x, b.z, slot);
      }
    }
    if (!hasHub) this.placeBuildingRaw(HUB_X, HUB_Z, 'hub', 0, null, true);

    // Curves first: bridge targeting depends on which belts are fed
    for (const b of this.grid.getAllBuildings()) {
      this.recomputeNeighborCurves(b.x, b.z);
    }
    this.recomputeBridges();

    const report = applyOffline ? this.applyOfflineProgress(save) : null;
    if (report) this.offlineReport = report;

    this.powerSummary = this.evaluatePower(0);
    return report;
  }

  /** Credits the time elapsed since `save` was taken (reload or background tab) */
  applyOfflineProgress(save: SaveDataV1, nowMs = Date.now()): OfflineReport | null {
    const report = computeOfflineProgress(save, nowMs);
    if (!report) return null;
    this.credits += report.creditsGained;
    for (const [res, amt] of Object.entries(report.gained)) {
      if (!amt) continue;
      this.lifetimeDelivered[res as ResourceId] += amt;
      this.stockpile[res as ResourceId] += amt;
    }
    return report;
  }

  getResourceColor(res: ResourceId): string {
    return RESOURCES[res].color;
  }

  resetFull(): void {
    this.grid.clearBuildings();
    this.grid.setUnlockedByTier(0);
    this.drones = [];
    this.events.reset();
    this.stats.reset();
    this.history.clear();
    this.power.batteryStored = 0;
    this.simTick = 0;
    this.simTime = 0;
    this.carriedRatesUntil = 0;
    this.offlineReport = null;
    this.totalBuilt = 0;
    this.dayCycleTime = 14;
    this.totalPlayTime = 0;
    this.credits = 180;
    this.tier = 0;
    this.settings.guideStep = 0;
    this.beaconComplete = false;
    this.lifetimeDelivered = emptyResourceRecord();
    this.tierBaseline = emptyResourceRecord();
    this.stockpile = emptyResourceRecord();
    this.goalSustainTimers = new Array(TIERS[0].goals.length).fill(0);
    this.achievements.clear();
    this.prestige = {
      ascensions: 0,
      aetherCores: 0,
      totalAetherEarned: 0,
      upgrades: { rail_speed: 0, drill_speed: 0, solar_yield: 0, start_credits: 0 },
    };
    this.blueprints = createBuiltinBlueprints();
    this.seedStarterLayout();
    this.powerSummary = this.evaluatePower(0);
  }
}

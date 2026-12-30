export type Direction = 0 | 1 | 2 | 3; // 0: +Z (South/Down), 1: +X (East/Right), 2: -Z (North/Up), 3: -X (West/Left)

export const DIR_DX: readonly [number, number, number, number] = [0, 1, 0, -1];
export const DIR_DZ: readonly [number, number, number, number] = [1, 0, -1, 0];

export function oppositeDir(dir: Direction): Direction {
  return ((dir + 2) & 3) as Direction;
}

export function rotateDirCW(dir: Direction): Direction {
  // Looking down from +Y: +Z (0) -> -X (3) -> -Z (2) -> +X (1) is visually clockwise
  return ((dir + 3) & 3) as Direction;
}

export function rotateDirCCW(dir: Direction): Direction {
  return ((dir + 1) & 3) as Direction;
}

/** +1 when a belt is fed from its local +X side, -1 from local -X, 0 when straight */
export function railCurve(dir: Direction, inDir: Direction | null): -1 | 0 | 1 {
  if (inDir === rotateDirCCW(dir)) return 1;
  if (inDir === rotateDirCW(dir)) return -1;
  return 0;
}

export function dirFromDelta(dx: number, dz: number): Direction | null {
  if (dx === 0 && dz === 1) return 0;
  if (dx === 1 && dz === 0) return 1;
  if (dx === 0 && dz === -1) return 2;
  if (dx === -1 && dz === 0) return 3;
  return null;
}

export function dirToYaw(dir: Direction): number {
  switch (dir) {
    case 0: return 0;
    case 1: return Math.PI / 2;
    case 2: return Math.PI;
    case 3: return -Math.PI / 2;
  }
}

export type ResourceId =
  | 'iron'
  | 'ice'
  | 'silicon'
  | 'titanium'
  | 'ingot'
  | 'plate'
  | 'coolant'
  | 'circuit'
  | 'plasma'
  | 'wafer'
  | 'starcore'
  | 'slag';

export const ALL_RESOURCES: readonly ResourceId[] = [
  'iron',
  'ice',
  'silicon',
  'titanium',
  'ingot',
  'plate',
  'coolant',
  'circuit',
  'plasma',
  'wafer',
  'starcore',
  'slag',
] as const;

export type BuildingType =
  | 'hub'
  | 'rail'
  | 'rail_mk2'
  | 'splitter'
  | 'filter'
  | 'merger'
  | 'bridge'
  | 'silo'
  | 'extractor'
  | 'extractor_mk2'
  | 'smelter'
  | 'press'
  | 'liquifier'
  | 'assembler'
  | 'synthesizer'
  | 'refinery'
  | 'recycler'
  | 'vent'
  | 'starforge'
  | 'solar'
  | 'battery'
  | 'reactor'
  | 'overclocker'
  | 'relay'
  | 'shield'
  | 'drone_pad';

export type BuildingCategory = 'logistics' | 'production' | 'power' | 'advanced';

export type BuildingStatus =
  | 'ok'
  | 'idle'
  | 'no_power'
  | 'low_power'
  | 'blocked'
  | 'damaged'
  | 'no_deposit'
  | 'no_edge'
  | 'no_fuel';

export type IslandId = 'core' | 'cryo' | 'silicon' | 'titanium';

export interface IslandDef {
  id: IslandId;
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  unlockTier: number;
  accentColor: string;
  rockColor: string;
  topColor: string;
}

export interface ResourceItem {
  id: number;
  type: ResourceId;
  prevX: number;
  prevZ: number;
  prevSlot: number;
  slot: number; // 0 = back, 1 = front
  progress: number;
  movedTick: number;
}

export interface Building {
  id: number;
  type: BuildingType;
  x: number;
  z: number;
  dir: Direction;
  inDir: Direction | null;
  slots: [ResourceItem | null, ResourceItem | null];
  inputBuffer: Partial<Record<ResourceId, number>>;
  outputQueue: ResourceId[];
  bridgeQueue: { type: ResourceId; ticksLeft: number }[];
  /** Silo storage contents (max 100 items) */
  siloResource: ResourceId | null;
  siloCount: number;
  /** Filter sorter target resource sent to the right side (+1 CW from facing dir) */
  filterResource: ResourceId | null;
  /** Accumulator for fractional ticks (supports smooth Mk.II / Overclock / Prestige speeds) */
  moveAccum: number;
  craftProgress: number;
  rrIndex: number;
  fuelTicks: number;
  bridgeTarget: { x: number; z: number } | null;
  bridgeSpan: number;
  damaged: boolean;
  status: BuildingStatus;
  efficiency: number;
  edgeBonus: boolean;
  relayBoost: boolean;
  overclockBoost: boolean;
  droneCooldown: number;
  processedCount: number;
  /** Credits actually paid for this cell (base + upgrade); refunded in full on demolish */
  invested: number;
}

export interface GridCell {
  x: number;
  z: number;
  island: IslandId;
  deposit: ResourceId | null;
  tempDeposit: ResourceId | null;
  tempDepositTicks: number;
  building: Building | null;
  isEdge: boolean;
  edgeMask: number;
}

export interface DroneFlight {
  id: number;
  resource: ResourceId;
  amount: number;
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  progress: number;
  duration: number;
}

export interface SpaceEventState {
  type: 'none' | 'solar_flare' | 'meteor_shower' | 'passing_asteroid';
  timeLeft: number;
  duration: number;
  cooldown: number;
  label: string;
}

export interface MeteorWarning {
  id: number;
  x: number;
  z: number;
  timeLeft: number;
  duration: number;
  intercepted: boolean;
}

export interface MeteorImpactFX {
  id: number;
  x: number;
  z: number;
  shielded: boolean;
  shieldX?: number;
  shieldZ?: number;
  age: number;
}

export interface HubDeliveryEvent {
  resource: ResourceId;
  amount: number;
  worldX: number;
  worldZ: number;
  credits: number;
}

export interface PowerSummary {
  generation: number;
  baseGeneration: number;
  solarGeneration: number;
  reactorGeneration: number;
  consumption: number;
  net: number;
  batteryStored: number;
  batteryCapacity: number;
  batteryPct: number;
  batteryFlow: number;
  efficiency: number;
  solarFactor: number;
  isEclipse: boolean;
  eclipseFactor: number;
  dayCycleProgress: number;
  deficit: boolean;
  relayLinks: Array<{ x1: number; z1: number; x2: number; z2: number }>;
}

export interface ContractGoal {
  kind: 'deliver' | 'rate' | 'build' | 'power';
  resource?: ResourceId;
  building?: BuildingType;
  target: number;
  sustainSeconds?: number;
  label: string;
}

export interface TierDef {
  tier: number;
  name: string;
  subtitle: string;
  unlocks: BuildingType[];
  unlocksIsland?: IslandId;
  goals: ContractGoal[];
  rewardCredits: number;
  rewardMessage: string;
}

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  icon: string;
}

export interface PrestigeUpgradeDef {
  id: 'rail_speed' | 'drill_speed' | 'solar_yield' | 'start_credits';
  name: string;
  description: string;
  baseCost: number;
  maxLevel: number;
  effectPerLevel: number;
  unit: string;
}

export interface PrestigeState {
  ascensions: number;
  aetherCores: number;
  totalAetherEarned: number;
  upgrades: Record<PrestigeUpgradeDef['id'], number>;
}

export interface BlueprintEntry {
  dx: number;
  dz: number;
  type: BuildingType;
  dir: Direction;
  filterResource?: ResourceId | null;
}

export interface SavedBlueprint {
  id: string;
  name: string;
  code: string;
  createdAt: number;
  count: number;
  builtin?: boolean;
}

export interface CommandEntry {
  x: number;
  z: number;
  prev: { type: BuildingType; dir: Direction; filterResource: ResourceId | null; invested: number } | null;
  next: { type: BuildingType; dir: Direction; filterResource: ResourceId | null } | null;
}

export interface GameSettings {
  muted: boolean;
  volume: number;
  highQuality: boolean;
  meteorEvents: boolean;
  cameraHintDismissed: boolean;
  guideEnabled?: boolean;
  guideStep?: number;
  /** Low-poly models from Kenney's Space Kit */
  lowPolyModels: boolean;
}

export interface OfflineReport {
  elapsedSeconds: number;
  cappedSeconds: number;
  gained: Partial<Record<ResourceId, number>>;
  creditsGained: number;
  efficiencyPct: number;
}

export interface NotificationEvent {
  kind: 'info' | 'success' | 'warning' | 'danger' | 'tier' | 'achievement' | 'event';
  title: string;
  message: string;
}

export interface SerializedBuilding {
  x: number;
  z: number;
  type: BuildingType;
  dir: Direction;
  damaged?: boolean;
  rrIndex?: number;
  fuelTicks?: number;
  processedCount?: number;
  invested?: number;
  filterResource?: ResourceId | null;
  siloResource?: ResourceId | null;
  siloCount?: number;
  inputBuffer?: Partial<Record<ResourceId, number>>;
  outputQueue?: ResourceId[];
  slots?: Array<ResourceId | null>;
}

export interface SaveDataV1 {
  schemaVersion: 2;
  savedAt: number;
  simTime: number;
  dayCycleTime: number;
  credits: number;
  tier: number;
  beaconComplete: boolean;
  goalSustainTimers: number[];
  lifetimeDelivered: Record<ResourceId, number>;
  /** Lifetime deliveries when the current tier started; quotas count from here */
  tierBaseline?: Record<ResourceId, number>;
  stockpile: Record<ResourceId, number>;
  measuredRates: Record<ResourceId, number>;
  lastEfficiency: number;
  batteryStored: number;
  totalBuilt: number;
  totalPlayTime: number;
  achievements: string[];
  prestige: PrestigeState;
  blueprints: SavedBlueprint[];
  buildings: SerializedBuilding[];
  settings: GameSettings;
}

export interface SimCallbacks {
  onHubDelivery?: (ev: HubDeliveryEvent) => void;
  onNotify?: (ev: NotificationEvent) => void;
  onTierComplete?: (tier: TierDef) => void;
  onBeaconComplete?: () => void;
  onAchievement?: (ach: AchievementDef) => void;
  onMeteorIntercept?: (x: number, z: number) => void;
  onMeteorHit?: (x: number, z: number) => void;
}

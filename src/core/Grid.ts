import { ISLANDS, HUB_X, HUB_Z } from './Recipes.ts';
import { DIR_DX, DIR_DZ } from './Types.ts';
import type { Building, Direction, GridCell, IslandId, ResourceId } from './Types.ts';

function cellKey(x: number, z: number): string {
  return `${x},${z}`;
}

const minX = Math.min(...ISLANDS.map(i => i.minX));
const minZ = Math.min(...ISLANDS.map(i => i.minZ));

interface CellIndex {
  buildings: Building[] | null;
  temporary: Set<GridCell>;
}

/** Keep the sparse indexes in sync even when a cell is edited directly. */
class Cell implements GridCell {
  x: number;
  z: number;
  island: IslandId;
  deposit: ResourceId | null = null;
  tempDepositTicks = 0;
  isEdge = false;
  edgeMask = 0;
  private index: CellIndex;
  private occupant: Building | null = null;
  private temporary: ResourceId | null = null;

  constructor(x: number, z: number, island: IslandId, index: CellIndex) {
    this.x = x;
    this.z = z;
    this.island = island;
    this.index = index;
  }

  get building() { return this.occupant; }
  set building(value: Building | null) {
    this.occupant = value;
    this.index.buildings = null;
  }

  get tempDeposit() { return this.temporary; }
  set tempDeposit(value: ResourceId | null) {
    this.temporary = value;
    if (value) this.index.temporary.add(this);
    else this.index.temporary.delete(this);
  }
}

export class Grid {
  private columns: GridCell[][] = [];
  private index: CellIndex = { buildings: null, temporary: new Set() };

  get tempDeposits(): ReadonlySet<GridCell> {
    return this.index.temporary;
  }

  readonly cells = new Map<string, GridCell>();
  private unlockedIslands = new Set<IslandId>(['core']);

  constructor() {
    this.initCells();
    this.seedDeposits();
    this.recomputeEdges();
  }

  private initCells(): void {
    this.cells.clear();
    for (const isl of ISLANDS) {
      for (let x = isl.minX; x <= isl.maxX; x++) {
        for (let z = isl.minZ; z <= isl.maxZ; z++) {
          const cell = new Cell(x, z, isl.id, this.index);
          this.cells.set(cellKey(x, z), cell);
          (this.columns[x - minX] ??= [])[z - minZ] = cell;
        }
      }
    }
  }

  private seedDeposits(): void {
    const setDep = (x: number, z: number, res: ResourceId) => {
      const c = this.getCell(x, z);
      if (c && !(x === HUB_X && z === HUB_Z)) c.deposit = res;
    };

    // Core asteroid: generous Iron clusters near Hub + 2 extra for scaling
    const coreIron: Array<[number, number]> = [
      [-4, 0], [-4, 1], [-5, 1], [-5, 2],
      [3, 2], [4, 2], [4, 3], [3, 3],
      [-2, 4], [-1, 4], [-2, 3],
      [2, -4], [3, -4], [3, -5],
    ];
    for (const [x, z] of coreIron) setDep(x, z, 'iron');

    // Also 2 tiny starter ice pockets? No — keep cryo island meaningful for Tier 2!
    // Give Cryo Island rich Ice deposits
    const cryoIce: Array<[number, number]> = [
      [9, -2], [10, -2], [10, -1], [11, -1],
      [11, 1], [12, 1], [12, 2], [10, 2],
      [12, -3], [11, -3],
    ];
    for (const [x, z] of cryoIce) setDep(x, z, 'ice');

    // Silicon Ring (west): rich Silicon deposits
    const siliconNodes: Array<[number, number]> = [
      [-10, -2], [-11, -2], [-11, -1], [-12, -1],
      [-12, 1], [-13, 1], [-13, 2], [-11, 2],
      [-13, -3], [-12, -3],
    ];
    for (const [x, z] of siliconNodes) setDep(x, z, 'silicon');

    // Titanium Crater (north): dense Titanium + bonus Iron edge
    const titaniumNodes: Array<[number, number]> = [
      [-2, -12], [-1, -12], [0, -12], [1, -12],
      [-2, -13], [1, -13], [-1, -14], [0, -14],
      [-3, -15], [2, -15],
    ];
    for (const [x, z] of titaniumNodes) setDep(x, z, 'titanium');
  }

  recomputeEdges(): void {
    for (const cell of this.cells.values()) {
      let mask = 0;
      for (let d = 0 as Direction; d < 4; d = (d + 1) as Direction) {
        const n = this.getCell(cell.x + DIR_DX[d], cell.z + DIR_DZ[d]);
        if (!n || n.island !== cell.island) {
          mask |= 1 << d;
        }
      }
      cell.edgeMask = mask;
      cell.isEdge = mask !== 0;
    }
  }

  getCell(x: number, z: number): GridCell | null {
    return this.columns[x - minX]?.[z - minZ] ?? null;
  }

  getNeighbor(x: number, z: number, dir: Direction): GridCell | null {
    return this.getCell(x + DIR_DX[dir], z + DIR_DZ[dir]);
  }

  isIslandUnlocked(id: IslandId): boolean {
    return this.unlockedIslands.has(id);
  }

  unlockIsland(id: IslandId): boolean {
    if (this.unlockedIslands.has(id)) return false;
    this.unlockedIslands.add(id);
    return true;
  }

  setUnlockedByTier(tier: number): void {
    this.unlockedIslands.clear();
    for (const isl of ISLANDS) {
      if (isl.unlockTier <= tier) {
        this.unlockedIslands.add(isl.id);
      }
    }
  }

  isCellUnlocked(x: number, z: number): boolean {
    const c = this.getCell(x, z);
    return c !== null && this.unlockedIslands.has(c.island);
  }

  getDeposit(x: number, z: number): ResourceId | null {
    const c = this.getCell(x, z);
    if (!c) return null;
    return c.tempDeposit ?? c.deposit;
  }

  /** Stable cell order determines belt priority. Replace the snapshot on edits. */
  getAllBuildings(): readonly Building[] {
    if (this.index.buildings) return this.index.buildings;
    const list: Building[] = [];
    for (const cell of this.cells.values()) {
      if (cell.building) list.push(cell.building);
    }
    this.index.buildings = list;
    return list;
  }

  clearBuildings(): void {
    for (const b of this.getAllBuildings()) this.getCell(b.x, b.z)!.building = null;
    for (const cell of this.index.temporary) {
      cell.tempDeposit = null;
      cell.tempDepositTicks = 0;
    }
  }

  findOpenEdgeDir(x: number, z: number, preferredDir: Direction): Direction | null {
    const c = this.getCell(x, z);
    if (!c || !c.isEdge) return null;
    if ((c.edgeMask & (1 << preferredDir)) !== 0) return preferredDir;
    for (let d = 0 as Direction; d < 4; d = (d + 1) as Direction) {
      if ((c.edgeMask & (1 << d)) !== 0) return d;
    }
    return null;
  }

  spawnTempDeposit(resource: ResourceId, durationTicks: number): GridCell | null {
    const candidates: GridCell[] = [];
    for (const c of this.cells.values()) {
      if (
        this.unlockedIslands.has(c.island) &&
        !c.deposit &&
        !c.tempDeposit &&
        !c.building &&
        !(c.x === HUB_X && c.z === HUB_Z)
      ) {
        candidates.push(c);
      }
    }
    if (candidates.length === 0) return null;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    pick.tempDeposit = resource;
    pick.tempDepositTicks = durationTicks;
    return pick;
  }

  tickTempDeposits(): void {
    for (const c of this.index.temporary) {
      if (--c.tempDepositTicks <= 0) {
        c.tempDeposit = null;
        c.tempDepositTicks = 0;
      }
    }
  }
}

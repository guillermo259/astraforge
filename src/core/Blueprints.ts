import { BUILDINGS } from './Recipes.ts';
import { ALL_RESOURCES } from './Types.ts';
import type { BlueprintEntry, BuildingType, Direction, ResourceId, SavedBlueprint } from './Types.ts';

const PREFIX = 'AF2:';

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeBlueprint(entries: BlueprintEntry[]): string {
  const payload = entries.map((e) => {
    const item: [number, number, string, number, string?] = [e.dx, e.dz, e.type, e.dir];
    if (e.filterResource) item.push(e.filterResource);
    return item;
  });
  return PREFIX + toBase64(JSON.stringify({ v: 2, b: payload }));
}

export function decodeBlueprint(code: string): BlueprintEntry[] | null {
  try {
    const trimmed = code.trim();
    if (!trimmed.startsWith(PREFIX)) return null;
    const raw = JSON.parse(fromBase64(trimmed.slice(PREFIX.length))) as {
      v: number;
      b: Array<[number, number, string, number, string?]>;
    };
    if (!Array.isArray(raw.b)) return null;
    const entries: BlueprintEntry[] = [];
    for (const row of raw.b) {
      if (!Array.isArray(row) || row.length < 4) continue;
      const [dx, dz, typeStr, dirNum, filterStr] = row;
      if (!Number.isFinite(dx) || !Number.isFinite(dz) || !Number.isFinite(dirNum)) continue;
      const type = typeStr as BuildingType;
      if (!Object.hasOwn(BUILDINGS, type) || type === 'hub') continue;
      const dir = ((Math.round(dirNum) % 4) + 4) % 4 as Direction;
      const entry: BlueprintEntry = {
        dx: Math.round(dx),
        dz: Math.round(dz),
        type,
        dir,
      };
      if (ALL_RESOURCES.includes(filterStr as ResourceId)) entry.filterResource = filterStr as ResourceId;
      entries.push(entry);
    }
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

export function createBuiltinBlueprints(): SavedBlueprint[] {
  const smelterPair: BlueprintEntry[] = [
    { dx: 0, dz: 0, type: 'extractor', dir: 1 },
    { dx: 1, dz: 0, type: 'rail', dir: 1 },
    { dx: 2, dz: 0, type: 'smelter', dir: 1 },
    { dx: 3, dz: 0, type: 'rail', dir: 1 },
  ];
  const pressModule: BlueprintEntry[] = [
    { dx: 0, dz: 0, type: 'splitter', dir: 1 },
    { dx: 1, dz: 0, type: 'smelter', dir: 1 },
    { dx: 2, dz: 0, type: 'press', dir: 1 },
    { dx: 3, dz: 0, type: 'rail', dir: 1 },
    { dx: 0, dz: 1, type: 'rail', dir: 1 },
    { dx: 1, dz: 1, type: 'smelter', dir: 1 },
    { dx: 2, dz: 1, type: 'press', dir: 1 },
    { dx: 3, dz: 1, type: 'merger', dir: 2 },
  ];
  const solarEdgeRow: BlueprintEntry[] = [
    { dx: 0, dz: 0, type: 'solar', dir: 0 },
    { dx: 1, dz: 0, type: 'solar', dir: 0 },
    { dx: 2, dz: 0, type: 'solar', dir: 0 },
    { dx: 0, dz: 1, type: 'battery', dir: 0 },
    { dx: 2, dz: 1, type: 'battery', dir: 0 },
  ];

  return [
    {
      id: 'builtin_smelter',
      name: 'Módulo Fundición Básico',
      code: encodeBlueprint(smelterPair),
      createdAt: 0,
      count: smelterPair.length,
      builtin: true,
    },
    {
      id: 'builtin_press',
      name: 'Doble Línea de Placas',
      code: encodeBlueprint(pressModule),
      createdAt: 0,
      count: pressModule.length,
      builtin: true,
    },
    {
      id: 'builtin_solar',
      name: 'Arreglo Solar + Baterías',
      code: encodeBlueprint(solarEdgeRow),
      createdAt: 0,
      count: solarEdgeRow.length,
      builtin: true,
    },
  ];
}

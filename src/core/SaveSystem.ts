import { OFFLINE_MAX_SECONDS, RESOURCES } from './Recipes.ts';
import { ALL_RESOURCES } from './Types.ts';
import type { OfflineReport, ResourceId, SaveDataV1 } from './Types.ts';

const SAVE_KEY = 'astraforge_save_v2';

export function saveToLocalStorage(data: SaveDataV1): boolean {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadFromLocalStorage(): SaveDataV1 | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SaveDataV1;
    if (!parsed || parsed.schemaVersion !== 2 || !Array.isArray(parsed.buildings)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearLocalSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore storage restrictions
  }
}

export function exportSaveJson(data: SaveDataV1): string {
  return JSON.stringify(data, null, 2);
}

export function parseSaveJson(json: string): SaveDataV1 | null {
  try {
    const parsed = JSON.parse(json) as SaveDataV1;
    if (!parsed || parsed.schemaVersion !== 2 || !Array.isArray(parsed.buildings)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Instant, deterministic offline progress using measured rolling items/min rates.
 * Avoids running 288,000+ ticks on tab load.
 */
export function computeOfflineProgress(
  save: SaveDataV1,
  nowMs: number,
): OfflineReport | null {
  const elapsedSeconds = Math.max(0, (nowMs - save.savedAt) / 1000);
  if (elapsedSeconds < 45) return null;

  const cappedSeconds = Math.min(elapsedSeconds, OFFLINE_MAX_SECONDS);
  const minutes = cappedSeconds / 60;
  // Slightly conservative offline efficiency factor (75%) * last power efficiency
  const eff = Math.max(0.25, Math.min(1, save.lastEfficiency || 1)) * 0.75;

  const gained: Partial<Record<ResourceId, number>> = {};
  let creditsGained = 0;
  let totalItems = 0;

  for (const r of ALL_RESOURCES) {
    const ratePerMin = save.measuredRates?.[r] ?? 0;
    if (ratePerMin > 0.2) {
      const amount = Math.floor(ratePerMin * minutes * eff);
      if (amount > 0) {
        gained[r] = amount;
        creditsGained += amount * RESOURCES[r].creditValue;
        totalItems += amount;
      }
    }
  }

  if (totalItems === 0) return null;

  return {
    elapsedSeconds,
    cappedSeconds,
    gained,
    creditsGained,
    efficiencyPct: Math.round(eff * 100),
  };
}

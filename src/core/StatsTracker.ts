import { ALL_RESOURCES } from './Types.ts';
import type { ResourceId } from './Types.ts';

interface DeliverySample {
  time: number;
  resource: ResourceId;
  amount: number;
}

export const WINDOW_SECONDS = 30;
const POWER_HISTORY_MAX = 60;

export class StatsTracker {
  private samples: DeliverySample[] = [];
  private powerHistory: number[] = [];
  private consumptionHistory: number[] = [];
  private sampleTimer = 0;

  recordDelivery(simTime: number, resource: ResourceId, amount = 1): void {
    this.samples.push({ time: simTime, resource, amount });
  }

  prune(simTime: number): void {
    const cutoff = simTime - WINDOW_SECONDS;
    while (this.samples.length > 0 && this.samples[0].time < cutoff) {
      this.samples.shift();
    }
  }

  recordPowerSample(dt: number, generation: number, consumption: number): void {
    this.sampleTimer += dt;
    if (this.sampleTimer >= 2.0) {
      this.sampleTimer = 0;
      this.powerHistory.push(generation);
      this.consumptionHistory.push(consumption);
      if (this.powerHistory.length > POWER_HISTORY_MAX) this.powerHistory.shift();
      if (this.consumptionHistory.length > POWER_HISTORY_MAX) this.consumptionHistory.shift();
    }
  }

  getRatePerMin(simTime: number, resource: ResourceId): number {
    this.prune(simTime);
    const effectiveWindow = Math.max(8, Math.min(WINDOW_SECONDS, simTime || WINDOW_SECONDS));
    let total = 0;
    for (const s of this.samples) {
      if (s.resource === resource) total += s.amount;
    }
    return (total / effectiveWindow) * 60;
  }

  getAllRatesPerMin(simTime: number): Record<ResourceId, number> {
    this.prune(simTime);
    const effectiveWindow = Math.max(8, Math.min(WINDOW_SECONDS, simTime || WINDOW_SECONDS));
    const out = {} as Record<ResourceId, number>;
    for (const r of ALL_RESOURCES) out[r] = 0;
    for (const s of this.samples) {
      out[s.resource] += s.amount;
    }
    for (const r of ALL_RESOURCES) {
      out[r] = (out[r] / effectiveWindow) * 60;
    }
    return out;
  }

  getTotalRatePerMin(simTime: number): number {
    this.prune(simTime);
    const effectiveWindow = Math.max(8, Math.min(WINDOW_SECONDS, simTime || WINDOW_SECONDS));
    let total = 0;
    for (const s of this.samples) total += s.amount;
    return (total / effectiveWindow) * 60;
  }

  getPowerHistory(): { generation: number[]; consumption: number[] } {
    return {
      generation: this.powerHistory,
      consumption: this.consumptionHistory,
    };
  }

  reset(): void {
    this.samples = [];
    this.powerHistory = [];
    this.consumptionHistory = [];
    this.sampleTimer = 0;
  }
}

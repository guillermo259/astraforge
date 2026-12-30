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
  private head = 0;
  private total = 0;
  private totals: Partial<Record<ResourceId, number>> = {};
  private powerHistory: number[] = [];
  private consumptionHistory: number[] = [];
  private sampleTimer = 0;

  recordDelivery(simTime: number, resource: ResourceId, amount = 1): void {
    this.samples.push({ time: simTime, resource, amount });
    this.total += amount;
    this.totals[resource] = (this.totals[resource] ?? 0) + amount;
  }

  prune(simTime: number): void {
    const cutoff = simTime - WINDOW_SECONDS;
    while (this.head < this.samples.length && this.samples[this.head].time < cutoff) {
      const { resource, amount } = this.samples[this.head++];
      this.total -= amount;
      this.totals[resource] = this.totals[resource]! - amount;
    }
    // Compact in batches instead of shifting the queue on every delivery.
    if (this.head >= 64 && this.head * 2 >= this.samples.length) {
      this.samples = this.samples.slice(this.head);
      this.head = 0;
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

  private windowLength(simTime: number): number {
    this.prune(simTime);
    return Math.max(8, Math.min(WINDOW_SECONDS, simTime || WINDOW_SECONDS));
  }

  getRatePerMin(simTime: number, resource: ResourceId): number {
    const seconds = this.windowLength(simTime);
    return ((this.totals[resource] ?? 0) / seconds) * 60;
  }

  getAllRatesPerMin(simTime: number): Record<ResourceId, number> {
    const seconds = this.windowLength(simTime);
    const out = {} as Record<ResourceId, number>;
    for (const r of ALL_RESOURCES) out[r] = ((this.totals[r] ?? 0) / seconds) * 60;
    return out;
  }

  getTotalRatePerMin(simTime: number): number {
    const seconds = this.windowLength(simTime);
    return (this.total / seconds) * 60;
  }

  getPowerHistory(): { generation: number[]; consumption: number[] } {
    return {
      generation: this.powerHistory,
      consumption: this.consumptionHistory,
    };
  }

  reset(): void {
    this.samples = [];
    this.head = 0;
    this.total = 0;
    this.totals = {};
    this.powerHistory = [];
    this.consumptionHistory = [];
    this.sampleTimer = 0;
  }
}

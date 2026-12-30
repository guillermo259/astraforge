import { BUILDINGS, DAY_CYCLE_SECONDS, OVERCLOCKER_RADIUS, RELAY_RADIUS } from './Recipes.ts';
import type { Building, GridCell, PowerSummary } from './Types.ts';

export class PowerNetwork {
  batteryStored = 0;
  private layout: readonly Building[] | null = null;
  private emitters: { building: Building; damaged: boolean }[] = [];
  private activeRelays: Building[] = [];
  private links: PowerSummary['relayLinks'] = [];

  private connect(buildings: readonly Building[]): void {
    this.layout = buildings;
    this.emitters = [];
    // Gather relays & overclockers
    const relays: Building[] = [];
    const overclockers: Building[] = [];
    for (const b of buildings) {
      b.relayBoost = false;
      b.overclockBoost = false;
      if (b.type !== 'relay' && b.type !== 'overclocker') continue;
      this.emitters.push({ building: b, damaged: b.damaged });
      if (b.damaged) continue;
      if (b.type === 'relay') relays.push(b);
      if (b.type === 'overclocker') overclockers.push(b);
    }

    // Tag nearby buildings
    for (const b of buildings) {
      if (b.type === 'hub' || b.type === 'solar' || b.type === 'battery' || b.type === 'relay' || b.type === 'overclocker') continue;
      for (const r of relays) {
        if ((b.x - r.x) ** 2 + (b.z - r.z) ** 2 <= RELAY_RADIUS ** 2) {
          b.relayBoost = true;
          break;
        }
      }
      for (const o of overclockers) {
        if ((b.x - o.x) ** 2 + (b.z - o.z) ** 2 <= OVERCLOCKER_RADIUS ** 2) {
          b.overclockBoost = true;
          break;
        }
      }
    }

    // Build visual links between relays within range 16 (connects islands!)
    if (relays.length === this.activeRelays.length && relays.every((r, i) => r === this.activeRelays[i])) return;
    this.activeRelays = relays;
    this.links = [];
    for (let i = 0; i < relays.length; i++) {
      for (let j = i + 1; j < relays.length; j++) {
        const dist = Math.hypot(relays[i].x - relays[j].x, relays[i].z - relays[j].z);
        if (dist <= 16) {
          this.links.push({
            x1: relays[i].x,
            z1: relays[i].z,
            x2: relays[j].x,
            z2: relays[j].z,
          });
        }
      }
    }
  }

  evaluate(
    buildings: readonly Building[],
    getCell: (x: number, z: number) => GridCell | null,
    dayCycleTime: number,
    dt: number,
    solarFlareActive: boolean,
    solarPrestigeMult: number,
  ): PowerSummary {
    // Compute day / eclipse cycle
    const progress = ((dayCycleTime % DAY_CYCLE_SECONDS) + DAY_CYCLE_SECONDS) % DAY_CYCLE_SECONDS / DAY_CYCLE_SECONDS;
    // 0.0 -> 0.72 full sunlit; 0.72 -> 0.80 dimming; 0.80 -> 0.94 deep eclipse; 0.94 -> 1.0 sunrise
    let eclipseFactor = 0;
    if (progress >= 0.72 && progress < 0.80) {
      eclipseFactor = (progress - 0.72) / 0.08;
    } else if (progress >= 0.80 && progress < 0.94) {
      eclipseFactor = 1;
    } else if (progress >= 0.94) {
      eclipseFactor = 1 - (progress - 0.94) / 0.06;
    }
    const isEclipse = eclipseFactor > 0.35;
    const flareMult = solarFlareActive ? 2.0 : 1.0;
    const solarFactor = Math.max(0, 1 - eclipseFactor) * flareMult;

    // Placement changes the grid snapshot. Meteors and repairs change emitters in place.
    if (this.layout !== buildings || this.emitters.some(e => e.building.damaged !== e.damaged)) {
      this.connect(buildings);
    }

    let baseGeneration = 0;
    let solarGeneration = 0;
    let reactorGeneration = 0;
    let consumption = 0;
    let batteryCapacity = 0;

    for (const b of buildings) {
      const meta = BUILDINGS[b.type];
      b.edgeBonus = b.type === 'solar' && Boolean(getCell(b.x, b.z)?.isEdge);

      if (b.damaged) continue;

      if (meta.powerMW < 0) {
        baseGeneration += -meta.powerMW;
      } else if (meta.powerMW > 0) {
        let draw = meta.powerMW;
        if (b.overclockBoost) draw *= 1.3;
        if (b.relayBoost) draw *= 0.8;
        consumption += draw;
      }

      if (b.type === 'solar' && meta.solarMW) {
        const edgeMult = b.edgeBonus ? 1.25 : 1.0;
        solarGeneration += meta.solarMW * edgeMult * solarFactor * solarPrestigeMult;
      }

      if (b.type === 'battery' && meta.batteryCapacity) {
        batteryCapacity += meta.batteryCapacity * solarPrestigeMult;
      }

      if (b.type === 'reactor' && meta.reactorMW) {
        if (b.fuelTicks > 0) {
          reactorGeneration += meta.reactorMW;
        }
      }
    }

    // Clamp stored energy to current capacity
    if (this.batteryStored > batteryCapacity) {
      this.batteryStored = batteryCapacity;
    }

    const generation = baseGeneration + solarGeneration + reactorGeneration;
    let net = generation - consumption;
    let batteryFlow = 0;
    let efficiency = 1;

    if (net >= 0) {
      // Charge batteries
      if (batteryCapacity > 0 && this.batteryStored < batteryCapacity) {
        const charge = Math.min(net * dt, batteryCapacity - this.batteryStored);
        this.batteryStored += charge;
        batteryFlow = charge / Math.max(dt, 0.0001);
      }
      efficiency = 1;
    } else {
      // Discharge batteries to cover deficit
      const needed = -net * dt;
      if (this.batteryStored >= needed) {
        this.batteryStored -= needed;
        batteryFlow = net; // negative
        efficiency = 1;
      } else {
        const providedEnergy = generation * dt + this.batteryStored;
        batteryFlow = -this.batteryStored / Math.max(dt, 0.0001);
        this.batteryStored = 0;
        const neededTotal = consumption * dt;
        efficiency = neededTotal > 0 ? Math.max(0.18, Math.min(1, providedEnergy / neededTotal)) : 1;
      }
    }

    const batteryPct = batteryCapacity > 0 ? (this.batteryStored / batteryCapacity) * 100 : 0;

    return {
      generation,
      baseGeneration,
      solarGeneration,
      reactorGeneration,
      consumption,
      net,
      batteryStored: this.batteryStored,
      batteryCapacity,
      batteryPct,
      batteryFlow,
      efficiency,
      solarFactor,
      isEclipse,
      eclipseFactor,
      dayCycleProgress: progress,
      deficit: net < -0.2 && efficiency < 0.99,
      relayLinks: this.links,
    };
  }
}

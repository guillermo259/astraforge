import { HUB_X, HUB_Z, SHIELD_RADIUS, TICK_RATE } from './Recipes.ts';
import type { Grid } from './Grid.ts';
import type {
  Building,
  MeteorImpactFX,
  MeteorWarning,
  NotificationEvent,
  ResourceId,
  SpaceEventState,
} from './Types.ts';

export class EventSystem {
  state: SpaceEventState = {
    type: 'none',
    timeLeft: 0,
    duration: 0,
    cooldown: 95,
    label: '',
  };

  warnings: MeteorWarning[] = [];
  impacts: MeteorImpactFX[] = [];
  private nextId = 1;
  private meteorSpawnTimer = 0;

  get isSolarFlare(): boolean {
    return this.state.type === 'solar_flare';
  }

  tick(
    dt: number,
    tier: number,
    grid: Grid,
    meteorEnabled: boolean,
    onNotify: (ev: NotificationEvent) => void,
    onIntercept: (x: number, z: number) => void,
    onHit: (x: number, z: number) => void,
  ): void {
    // Update impact FX ages
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      this.impacts[i].age += dt;
      if (this.impacts[i].age > 1.2) {
        this.impacts.splice(i, 1);
      }
    }

    // Update active meteor warnings
    for (let i = this.warnings.length - 1; i >= 0; i--) {
      const w = this.warnings[i];
      w.timeLeft -= dt;
      if (w.timeLeft <= 0) {
        this.resolveMeteor(w, grid, onIntercept, onHit);
        this.warnings.splice(i, 1);
      }
    }

    // Active event timer
    if (this.state.type !== 'none') {
      this.state.timeLeft -= dt;
      if (this.state.type === 'meteor_shower' && meteorEnabled) {
        this.meteorSpawnTimer -= dt;
        if (this.meteorSpawnTimer <= 0) {
          this.meteorSpawnTimer = 3.2;
          this.spawnMeteorWarning(grid, tier);
        }
      }
      if (this.state.timeLeft <= 0) {
        this.state.type = 'none';
        this.state.timeLeft = 0;
        this.state.duration = 0;
        this.state.label = '';
        this.state.cooldown = 85 + Math.random() * 45;
      }
      return;
    }

    // Only start events once player reaches Tier 1+
    if (tier < 1) return;

    this.state.cooldown -= dt;
    if (this.state.cooldown <= 0) {
      this.triggerRandomEvent(tier, grid, meteorEnabled, onNotify);
    }
  }

  private triggerRandomEvent(
    tier: number,
    grid: Grid,
    meteorEnabled: boolean,
    onNotify: (ev: NotificationEvent) => void,
  ): void {
    const roll = Math.random();
    if (roll < 0.45) {
      this.state = {
        type: 'solar_flare',
        duration: 28,
        timeLeft: 28,
        cooldown: 0,
        label: 'Ráfaga Solar ×2',
      };
      onNotify({
        kind: 'event',
        title: 'Ráfaga Solar',
        message: 'Los Paneles Solares producen el doble de MW durante 28 s.',
      });
    } else if (roll < 0.78 || !meteorEnabled || tier < 2) {
      const possible: ResourceId[] =
        tier >= 6
          ? ['titanium', 'silicon', 'ice']
          : tier >= 3
            ? ['silicon', 'ice', 'iron']
            : ['iron'];
      const res = possible[Math.floor(Math.random() * possible.length)];
      const spawned = grid.spawnTempDeposit(res, 55 * TICK_RATE);
      if (spawned) {
        this.state = {
          type: 'passing_asteroid',
          duration: 55,
          timeLeft: 55,
          cooldown: 0,
          label: `Asteroide de ${res === 'titanium' ? 'Titanio' : res === 'silicon' ? 'Silicio' : res === 'ice' ? 'Hielo' : 'Hierro'}`,
        };
        onNotify({
          kind: 'event',
          title: 'Asteroide de Paso',
          message: `Un depósito temporal rico (extracción ×2) aterrizó en (${spawned.x}, ${spawned.z}) por 55 s.`,
        });
      } else {
        this.state.cooldown = 40;
      }
    } else {
      this.state = {
        type: 'meteor_shower',
        duration: 18,
        timeLeft: 18,
        cooldown: 0,
        label: 'Lluvia de Micrometeoritos',
      };
      this.meteorSpawnTimer = 0.8;
      onNotify({
        kind: 'warning',
        title: 'Lluvia de Micrometeoritos',
        message: 'Coloca Escudos o repara máquinas dañadas con 1 clic (nunca se borran).',
      });
    }
  }

  private spawnMeteorWarning(grid: Grid, tier: number): void {
    const candidates = grid.getAllBuildings().filter((b) => b.type !== 'hub' && b.type !== 'rail' && b.type !== 'rail_mk2' && !b.damaged);
    if (candidates.length === 0) return;

    // Prefer titanium island slightly in Tier 6 for thematic danger
    const weighted = tier >= 6
      ? candidates.filter((b) => grid.getCell(b.x, b.z)?.island === 'titanium')
      : [];
    const pool = weighted.length > 0 && Math.random() < 0.5 ? weighted : candidates;
    const target = pool[Math.floor(Math.random() * pool.length)];

    const shield = this.findProtectingShield(grid.getAllBuildings(), target.x, target.z);
    this.warnings.push({
      id: this.nextId++,
      x: target.x,
      z: target.z,
      timeLeft: 4.0,
      duration: 4.0,
      intercepted: shield !== null,
    });
  }

  private findProtectingShield(buildings: readonly Building[], x: number, z: number): Building | null {
    for (const b of buildings) {
      if (b.type === 'shield' && !b.damaged && b.efficiency > 0.25) {
        if (Math.hypot(b.x - x, b.z - z) <= SHIELD_RADIUS) {
          return b;
        }
      }
    }
    return null;
  }

  private resolveMeteor(
    w: MeteorWarning,
    grid: Grid,
    onIntercept: (x: number, z: number) => void,
    onHit: (x: number, z: number) => void,
  ): void {
    if (w.x === HUB_X && w.z === HUB_Z) return;
    const shield = this.findProtectingShield(grid.getAllBuildings(), w.x, w.z);
    if (shield) {
      this.impacts.push({
        id: this.nextId++,
        x: w.x,
        z: w.z,
        shielded: true,
        shieldX: shield.x,
        shieldZ: shield.z,
        age: 0,
      });
      onIntercept(w.x, w.z);
      return;
    }

    const cell = grid.getCell(w.x, w.z);
    if (cell?.building && cell.building.type !== 'hub') {
      cell.building.damaged = true;
    }
    this.impacts.push({
      id: this.nextId++,
      x: w.x,
      z: w.z,
      shielded: false,
      age: 0,
    });
    onHit(w.x, w.z);
  }

  reset(): void {
    this.state = {
      type: 'none',
      timeLeft: 0,
      duration: 0,
      cooldown: 95,
      label: '',
    };
    this.warnings = [];
    this.impacts = [];
    this.meteorSpawnTimer = 0;
  }
}

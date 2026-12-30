import {
  ACHIEVEMENTS,
  BUILDABLE_ORDER,
  BUILDINGS,
  ISLANDS,
  PRESTIGE_UPGRADES,
  REACTOR_FUEL_SECONDS,
  RESOURCES,
  TEMP_DEPOSIT_SPEED,
  TIERS,
  getRecipeItemsPerMin,
} from '../core/Recipes.ts';
import type { Simulation } from '../core/Simulation.ts';
import { decodeBlueprint } from '../core/Blueprints.ts';
import { exportSaveJson, parseSaveJson } from '../core/SaveSystem.ts';
import { ALL_RESOURCES } from '../core/Types.ts';
import type {
  Building,
  BuildingCategory,
  BuildingType,
  NotificationEvent,
  OfflineReport,
  ResourceId,
} from '../core/Types.ts';
import type { Builder, HoverInfo } from '../input/Builder.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import { buildingIcon, ICONS } from './Icons.ts';
import type { PerspectiveCamera } from 'three';
import { headings } from './GuideSteps.ts';
import { Tutorial } from './Tutorial.ts';
import './hud.css';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

type DrawerTab = 'recipes' | 'stats' | 'blueprints' | 'achievements' | 'prestige' | 'settings';

export class Hud {
  private category: BuildingCategory = 'logistics';
  private drawerOpen = false;
  private drawerTab: DrawerTab = 'recipes';
  private objectiveCollapsed = false;
  private hoverInfo: HoverInfo | null = null;
  private lastUiSync = 0;
  private previousTool: BuildingType = 'rail';
  private dockState = '';
  private dockScroll = new Map<BuildingCategory, number>();
  private renderedHtml = new WeakMap<Element, string>();

  private topBarEl!: HTMLElement;
  private objectiveEl!: HTMLElement;
  private eventBannerEl!: HTMLElement;
  private dockEl!: HTMLElement;
  private drawerEl!: HTMLElement;
  private tooltipEl!: HTMLElement;
  private toastContainer!: HTMLElement;
  private modalRoot!: HTMLElement;

  onFocusIsland?: (x: number, z: number, dist: number) => void;
  onQualityChange?: (high: boolean) => void;
  onModelsChange?: (kit: boolean) => void;
  onResetSave?: () => void;
  onSaveNow?: () => boolean;
  onApplyImportedSave?: (data: ReturnType<Simulation['serialize']>) => void;

  private root: HTMLElement;
  private popupsLayer: HTMLElement;
  private sim: Simulation;
  private builder: Builder;
  private audio: SoundEngine;
  private tutorial: Tutorial;

  constructor(
    root: HTMLElement,
    popupsLayer: HTMLElement,
    sim: Simulation,
    builder: Builder,
    audio: SoundEngine,
    camera: PerspectiveCamera,
  ) {
    this.root = root;
    this.popupsLayer = popupsLayer;
    this.sim = sim;
    this.builder = builder;
    this.audio = audio;
    this.mount();
    this.tutorial = new Tutorial(root, sim, builder, camera);
    this.tutorial.onFocus = (x, z, distance) => this.onFocusIsland?.(x, z, distance);
    this.tutorial.onChange = () => {
      this.renderAll();
      this.onSaveNow?.();
    };
    const compact = window.matchMedia('(max-width: 700px), (max-height: 520px)');
    this.objectiveCollapsed = compact.matches;
    compact.addEventListener('change', () => {
      this.objectiveCollapsed = compact.matches;
      this.renderObjective();
      this.syncGuide();
    });
  }

  private mount(): void {
    this.root.innerHTML = `
      <header id="top-bar" class="top-bar hidden"></header>
      <div id="event-banner" class="event-banner hidden"></div>
      <aside id="objective-card" class="objective-card hidden"></aside>
      <section id="build-dock" class="build-dock hidden"></section>
      <aside id="side-drawer" class="side-drawer hidden"></aside>
      <div id="guide-marker" aria-hidden="true" hidden><span></span></div>
      <aside id="guide-bubble" aria-label="Guía de la fase" hidden></aside>
      <div id="hover-tooltip" class="hover-tooltip hidden"></div>
      <div id="toast-container" class="toast-container"></div>
      <div id="modal-root" class="modal-root hidden"></div>
    `;

    this.topBarEl = this.root.querySelector('#top-bar')!;
    this.objectiveEl = this.root.querySelector('#objective-card')!;
    this.eventBannerEl = this.root.querySelector('#event-banner')!;
    this.dockEl = this.root.querySelector('#build-dock')!;
    this.drawerEl = this.root.querySelector('#side-drawer')!;
    this.tooltipEl = this.root.querySelector('#hover-tooltip')!;
    this.toastContainer = this.root.querySelector('#toast-container')!;
    this.modalRoot = this.root.querySelector('#modal-root')!;
  }

  start(): void {
    this.topBarEl.classList.remove('hidden');
    this.objectiveEl.classList.remove('hidden');
    this.dockEl.classList.remove('hidden');
    this.audio.playTierComplete();
    this.renderAll();

    if (this.sim.offlineReport) {
      this.showOfflineModal(this.sim.offlineReport);
      this.sim.offlineReport = null;
    }
  }

  /**
   * Replaces an element's content only when it changed and nothing inside it is being
   * pressed; swapping a button between mousedown and mouseup swallows the click.
   * Returns true when new nodes were created and need listeners.
   */
  private setHtml(el: Element, html: string): boolean {
    if (this.renderedHtml.get(el) === html || el.matches(':active')) return false;
    this.renderedHtml.set(el, html);
    el.innerHTML = html;
    return true;
  }

  presentOfflineReport(report: OfflineReport): void {
    this.showOfflineModal(report);
  }

  setHoverInfo(info: HoverInfo | null): void {
    this.hoverInfo = info;
    this.renderTooltip();
  }

  spawnFloatingPopup(screenX: number, screenY: number, text: string, color: string): void {
    const el = document.createElement('div');
    el.className = 'floating-popup';
    el.style.left = `${screenX}px`;
    el.style.top = `${screenY}px`;
    el.style.color = color;
    el.textContent = text;
    this.popupsLayer.appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }

  notify(ev: NotificationEvent): void {
    const el = document.createElement('div');
    el.className = `toast toast-${ev.kind}`;
    el.innerHTML = `<div class="toast-title">${ev.title}</div><div class="toast-msg">${ev.message}</div>`;
    this.toastContainer.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 260);
    }, 4200);
  }

  showOfflineModal(report: OfflineReport): void {
    const mins = Math.round(report.cappedSeconds / 60);
    const itemsHtml = Object.entries(report.gained)
      .filter(([, n]) => (n ?? 0) > 0)
      .map(
        ([res, n]) =>
          `<div class="offline-row"><span class="dot" style="background:${RESOURCES[res as ResourceId].color}"></span><span>${RESOURCES[res as ResourceId].name}</span><strong>+${n}</strong></div>`,
      )
      .join('');
    this.showModal(
      'Producción Offline',
      `Tu planta estuvo operando durante <strong>${mins} min</strong> (eficiencia ${report.efficiencyPct}%).`,
      `<div class="offline-list">${itemsHtml}</div><div class="offline-total">Créditos ganados: <strong>+${report.creditsGained.toLocaleString('es-ES')} cr</strong></div>`,
      `<button class="btn-primary" id="modal-ok">Recoger</button>`,
    );
    this.modalRoot.querySelector('#modal-ok')?.addEventListener('click', () => this.closeModal());
  }

  showBeaconVictoryModal(): void {
    const pending = this.sim.getPendingAetherCores();
    this.showModal(
      '¡Faro Orbital Encendido!',
      'Completaste el sector completo y encendiste el haz interestelar sobre el asteroide.',
      `<div class="victory-stats">
        <div><span>Tiempo total</span><strong>${Math.round(this.sim.totalPlayTime / 60)} min</strong></div>
        <div><span>Estructuras construidas</span><strong>${this.sim.totalBuilt}</strong></div>
        <div><span>Núcleos de Éter disponibles</span><strong>+${pending}</strong></div>
      </div>`,
      `<button class="btn-ghost" id="modal-keep">Seguir construyendo</button>
       <button class="btn-primary" id="modal-ascend">Ascender ahora</button>`,
    );
    this.modalRoot.querySelector('#modal-keep')?.addEventListener('click', () => this.closeModal());
    this.modalRoot.querySelector('#modal-ascend')?.addEventListener('click', () => {
      this.closeModal();
      this.drawerOpen = true;
      this.drawerTab = 'prestige';
      this.renderDrawer();
    });
  }

  showBlueprintCapturedModal(code: string, count: number): void {
    this.showModal(
      'Blueprint Capturado',
      `Se copiaron <strong>${count} estructuras</strong> con coordenadas relativas.`,
      `<label class="field-label">Nombre del módulo
         <input id="bp-name-input" class="text-input" value="Módulo ${this.sim.blueprints.length}" maxlength="32" />
       </label>
       <label class="field-label">Código compartible (AF2)
         <textarea id="bp-code-output" class="code-box" readonly>${code}</textarea>
       </label>`,
      `<button class="btn-ghost" id="bp-copy-only">Copiar código</button>
       <button class="btn-primary" id="bp-save-btn">Guardar y copiar</button>`,
    );
    this.modalRoot.querySelector('#bp-copy-only')?.addEventListener('click', () => {
      void navigator.clipboard?.writeText(code);
      this.notify({ kind: 'success', title: 'Copiado', message: 'Código AF2 copiado al portapapeles.' });
    });
    this.modalRoot.querySelector('#bp-save-btn')?.addEventListener('click', () => {
      const nameInput = this.modalRoot.querySelector('#bp-name-input') as HTMLInputElement;
      this.sim.saveBlueprint(nameInput.value, code, count);
      void navigator.clipboard?.writeText(code);
      this.closeModal();
      this.notify({ kind: 'success', title: 'Blueprint guardado', message: `"${escapeHtml(nameInput.value)}" listo para pegar.` });
      this.renderDrawer();
      this.onSaveNow?.();
    });
  }

  private showModal(title: string, subtitle: string, bodyHtml: string, actionsHtml: string): void {
    this.modalRoot.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>${title}</h2>
          <p class="modal-sub">${subtitle}</p>
          <div class="modal-body">${bodyHtml}</div>
          <div class="modal-actions">${actionsHtml}</div>
        </div>
      </div>
    `;
    this.modalRoot.classList.remove('hidden');
    this.tutorial.sync(true);
    this.builder.setEnabled(false);
  }

  private closeModal(): void {
    this.modalRoot.classList.add('hidden');
    this.modalRoot.innerHTML = '';
    this.builder.setEnabled(true);
    this.syncGuide();
  }

  private syncGuide(): void {
    const inspecting = window.innerWidth <= 570 && !this.objectiveCollapsed;
    this.tutorial.sync(this.drawerOpen || inspecting || !this.modalRoot.classList.contains('hidden'));
    const toggle = this.topBarEl.querySelector('#btn-guide');
    toggle?.classList.toggle('active', this.tutorial.visible && !this.drawerOpen && !inspecting);
    const pressed = String(this.tutorial.visible && !this.drawerOpen && !inspecting);
    if (toggle && toggle.getAttribute('aria-pressed') !== pressed) toggle.setAttribute('aria-pressed', pressed);
  }

  tickSync(nowMs: number): void {
    this.tutorial.track();
    if (nowMs - this.lastUiSync < 220) return;
    this.lastUiSync = nowMs;
    this.renderTopBar();
    this.renderObjective();
    this.renderEventBanner();
    this.renderDock();
    this.renderTooltip();
    this.syncGuide();
    if (this.drawerOpen && (this.drawerTab === 'stats' || this.drawerTab === 'prestige')) {
      this.renderDrawerContent();
    }
  }

  renderAll(): void {
    this.renderTopBar();
    this.renderObjective();
    this.renderEventBanner();
    this.renderDock();
    this.renderDrawer();
    this.renderTooltip();
  }

  private renderTopBar(): void {
    const p = this.sim.powerSummary;
    const damaged = this.sim.getDamagedCount();
    const isEcl = p.isEclipse;
    const mwClass = p.deficit ? 'stat-danger' : p.net >= 0 ? 'stat-ok' : 'stat-warn';
    const sunLabel = isEcl ? 'Eclipse' : this.sim.events.isSolarFlare ? 'Ráfaga ×2' : 'Sol';

    const html = `
      <div class="bar-group">
        <button id="btn-home" class="brand-chip" title="Guardar y volver al inicio" aria-label="Guardar y volver al inicio">${ICONS.emblem}<span>ASTRAFORGE</span></button>
        <div class="metric">
          <span class="metric-label">Créditos</span>
          <span class="metric-val amber">${Math.floor(this.sim.credits).toLocaleString('es-ES')}</span>
        </div>
        <div class="metric">
          <span class="metric-label">Fase</span>
          <span class="metric-val">${this.sim.tier} / ${TIERS.length - 1}</span>
        </div>
        <div class="metric">
          <span class="metric-label">Faro</span>
          <span class="metric-val cyan">${this.sim.beaconStage} / 4</span>
        </div>
      </div>

      <div class="bar-group power-group">
        <div class="power-chip ${isEcl ? 'eclipse' : this.sim.events.isSolarFlare ? 'flare' : ''}" title="Ciclo solar / eclipse">
          <span class="ico">${isEcl ? ICONS.moon : ICONS.sun}</span>
          <span>${sunLabel}</span>
        </div>
        <div class="power-meter ${mwClass}">
          <span class="ico">${ICONS.bolt}</span>
          <strong>${Math.round(p.generation)}</strong><span>/ ${Math.round(p.consumption)} MW</span>
        </div>
        <div class="battery-meter" title="Carga de baterías">
          <span class="ico">${ICONS.battery}</span>
          <div class="mini-bar"><div style="width:${Math.round(p.batteryPct)}%"></div></div>
          <span>${p.batteryCapacity > 0 ? `${Math.round(p.batteryPct)}%` : '—'}</span>
        </div>
      </div>

      <div class="bar-group">
        ${damaged > 0 ? `<button id="btn-repair-all" class="btn-danger-sm">${ICONS.wrench} Reparar (${damaged})</button>` : ''}
        <button id="btn-speed" class="icon-btn ${this.sim.speedMultiplier === 2 ? 'active' : ''}" title="Velocidad (F)">${this.sim.speedMultiplier}×</button>
        <button id="btn-pause" class="icon-btn ${this.sim.paused ? 'active warn' : ''}" title="Pausa (Espacio)">${this.sim.paused ? ICONS.play : ICONS.pause}</button>
        <button id="btn-mute" class="icon-btn" title="Sonido">${this.sim.settings.muted ? ICONS.mute : ICONS.volume}</button>
        <button id="btn-guide" class="icon-btn" title="Guía paso a paso" aria-label="Guía paso a paso">${ICONS.book}</button>
        <button id="btn-drawer" class="icon-btn ${this.drawerOpen ? 'active' : ''}" title="Panel lateral">${ICONS.panel}</button>
      </div>
    `;
    if (!this.setHtml(this.topBarEl, html)) return;

    this.topBarEl.querySelector('#btn-home')?.addEventListener('click', () => {
      if (this.onSaveNow?.()) window.location.reload();
      else this.notify({ kind: 'warning', title: 'No se pudo guardar', message: 'Exporta tu partida desde Ajustes antes de salir.' });
    });
    this.topBarEl.querySelector('#btn-guide')?.addEventListener('click', () => {
      if (this.drawerOpen || (window.innerWidth <= 570 && !this.objectiveCollapsed)) {
        this.drawerOpen = false;
        if (window.innerWidth <= 570) this.objectiveCollapsed = true;
        this.renderAll();
        if (this.tutorial.visible) return;
      }
      if (this.sim.beaconComplete) this.showBeaconVictoryModal();
      else this.tutorial.toggle();
    });
    this.topBarEl.querySelector('#btn-repair-all')?.addEventListener('click', () => {
      const n = this.sim.repairAll();
      if (n > 0) {
        this.audio.playUpgrade();
        this.notify({ kind: 'success', title: 'Reparado', message: `${n} estructura(s) reactivadas.` });
      }
      this.renderTopBar();
      this.syncGuide();
    });
    this.topBarEl.querySelector('#btn-speed')?.addEventListener('click', () => {
      this.sim.speedMultiplier = this.sim.speedMultiplier === 1 ? 2 : 1;
      this.audio.playClick();
      this.renderTopBar();
      this.syncGuide();
    });
    this.topBarEl.querySelector('#btn-pause')?.addEventListener('click', () => {
      this.sim.paused = !this.sim.paused;
      this.audio.playClick();
      this.renderTopBar();
      this.syncGuide();
    });
    this.topBarEl.querySelector('#btn-mute')?.addEventListener('click', () => {
      this.sim.settings.muted = !this.sim.settings.muted;
      this.audio.setConfig(this.sim.settings.muted, this.sim.settings.volume);
      this.renderTopBar();
      this.syncGuide();
    });
    this.topBarEl.querySelector('#btn-drawer')?.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      this.audio.playClick();
      this.renderDrawer();
      this.renderTopBar();
      this.syncGuide();
    });
  }

  private renderEventBanner(): void {
    const ev = this.sim.events.state;
    if (ev.type === 'none') {
      this.eventBannerEl.classList.add('hidden');
      return;
    }
    const className = `event-banner ev-${ev.type}`;
    if (this.eventBannerEl.className !== className) this.eventBannerEl.className = className;
    this.setHtml(this.eventBannerEl, `<strong>${ev.label}</strong><span>${Math.ceil(ev.timeLeft)} s</span>`);
  }

  private renderObjective(): void {
    const def = this.sim.currentTierDef;
    const totalRate = Math.round(this.statsSafeTotalRate());

    if (this.objectiveCollapsed) {
      const collapsed = `
        <button id="btn-toggle-obj" class="obj-collapsed-btn">
          <span>Fase ${def.tier} · ${def.name}</span>
          <span class="mono">${totalRate}/m</span>
        </button>`;
      if (!this.setHtml(this.objectiveEl, collapsed)) return;
      this.objectiveEl.querySelector('#btn-toggle-obj')?.addEventListener('click', () => {
        this.objectiveCollapsed = false;
        this.renderObjective();
        this.syncGuide();
      });
      return;
    }

    const goalsHtml = def.goals
      .map((g, i) => {
        const prog = this.sim.getGoalProgress(i);
        const pct = g.kind === 'rate'
          ? Math.min(100, (((g.sustainSeconds ?? 10) - prog.sustainLeft) / (g.sustainSeconds ?? 10)) * 100)
          : Math.min(100, (prog.current / prog.target) * 100);
        const valText =
          g.kind === 'rate'
            ? `${Math.round(prog.current)}/${prog.target}/m${prog.done ? '' : ` · ${Math.ceil(prog.sustainLeft)}s`}`
            : `${Math.floor(prog.current)} / ${prog.target}`;
        return `
          <div class="goal-row ${prog.done ? 'done' : ''}">
            <div class="goal-top">
              <span>${g.label}</span>
              <span class="mono">${valText}</span>
            </div>
            <div class="goal-bar"><div style="width:${pct}%"></div></div>
          </div>
        `;
      })
      .join('');

    const html = `
      <div class="obj-head">
        <div>
          <div class="phase-label">${ICONS.target} Fase ${def.tier} de ${TIERS.length - 1}</div>
          <div class="obj-tier">${def.name}</div>
          <div class="obj-sub">${def.subtitle}</div>
        </div>
        <button id="btn-toggle-obj" class="mini-close" title="Contraer">−</button>
      </div>
      <div class="obj-goals">${goalsHtml}</div>
      <div class="obj-foot">
        <span>Flujo <strong class="mono">${totalRate} ítems/min</strong></span>
        ${this.sim.beaconComplete ? '<span class="beacon-tag">Faro Completo</span>' : `<span class="reward-tag">Premio +${def.rewardCredits} cr</span>`}
      </div>
    `;
    if (!this.setHtml(this.objectiveEl, html)) return;
    this.objectiveEl.querySelector('#btn-toggle-obj')?.addEventListener('click', () => {
      this.objectiveCollapsed = true;
      this.renderObjective();
      this.syncGuide();
    });
  }

  private statsSafeTotalRate(): number {
    return this.sim.stats.getTotalRatePerMin(this.sim.simTime);
  }

  private renderDock(): void {
    const toolChanged = this.previousTool !== this.builder.selectedType;
    if (toolChanged) {
      this.previousTool = this.builder.selectedType;
      this.category = BUILDINGS[this.previousTool].category;
    }
    const state = [this.category, this.sim.tier, this.sim.credits, this.builder.mode, this.builder.direction,
      this.builder.selectedType, this.sim.history.canUndo].join('|');
    if (this.dockState === state || this.dockEl.matches(':active')) return;
    this.dockState = state;
    const categories: Array<{ id: BuildingCategory; label: string }> = [
      { id: 'logistics', label: 'Logística' },
      { id: 'production', label: 'Producción' },
      { id: 'power', label: 'Energía' },
      { id: 'advanced', label: 'Avanzado' },
    ];

    const items = BUILDABLE_ORDER.map((t) => BUILDINGS[t])
      .filter((b) => b.category === this.category)
      .sort((a, b) => a.unlockTier - b.unlockTier);

    const tabIcons = { logistics: ICONS.rails, production: ICONS.factory, power: ICONS.bolt, advanced: ICONS.star };
    const tabsHtml = categories
      .map((c) => {
        const hasNew = BUILDABLE_ORDER.some((t) => BUILDINGS[t].category === c.id && BUILDINGS[t].unlockTier === this.sim.tier);
        return `<button class="dock-tab ${this.category === c.id ? 'active' : ''}" data-cat="${c.id}" aria-pressed="${this.category === c.id}">${tabIcons[c.id]}${c.label}${hasNew ? '<span class="new-pip"></span>' : ''}</button>`;
      })
      .join('');

    const cardsHtml = items
      .map((b) => {
        const unlocked = this.sim.isBuildingUnlocked(b.type);
        const active = this.builder.mode === 'build' && this.builder.selectedType === b.type;
        const canAfford = this.sim.credits >= b.cost;
        return `
          <button class="build-btn ${active ? 'active' : ''} ${!unlocked ? 'locked' : ''} ${!canAfford && unlocked ? 'cant-afford' : ''}" data-b="${b.type}" title="${b.name}: ${b.description}">
            <span class="b-icon" style="color:${b.color}">${buildingIcon(b.type)}</span>
            <span class="b-name">${b.shortName}</span>
            <span class="b-cost">${unlocked ? `${b.cost} cr` : `${ICONS.lock} Fase ${b.unlockTier}`}</span>
            ${b.hotkey && unlocked ? `<span class="b-key">${b.hotkey}</span>` : ''}
            ${b.upgradesFrom && unlocked ? `<span class="b-upg">↑</span>` : ''}
          </button>
        `;
      })
      .join('');

    const mode = this.builder.mode;
    const hint = mode === 'build'
      ? `${BUILDINGS[this.builder.selectedType].shortName} · ${headings[this.builder.direction]}`
      : mode === 'demolish' ? 'Demolición' : mode === 'blueprint_select' ? 'Capturar plano' : 'Pegar plano';
    const html = `
      <div class="dock-tabs">${tabsHtml}<span class="dock-mode">${hint}</span></div>
      <div class="dock-row">
        <div class="dock-items" data-category="${this.category}">${cardsHtml}</div>
        <div class="dock-tools">
          <button id="tool-rotate" class="tool-btn" title="Rotar (R)">${ICONS.rotate}<span>R</span></button>
          <button id="tool-demolish" class="tool-btn ${this.builder.mode === 'demolish' ? 'active danger' : ''}" title="Demoler (X)">${ICONS.trash}<span>X</span></button>
          <button id="tool-bp" class="tool-btn ${this.builder.mode === 'blueprint_select' ? 'active' : ''}" title="Capturar Blueprint (B)">${ICONS.blueprint}<span>B</span></button>
          <button id="tool-undo" class="tool-btn ${this.sim.history.canUndo ? '' : 'dim'}" title="Deshacer (Ctrl+Z)">${ICONS.undo}</button>
        </div>
      </div>
    `;
    // The HUD replaces these buttons on selection, rotation and affordability changes.
    const previous = this.dockEl.querySelector<HTMLElement>('.dock-items');
    if (previous) this.dockScroll.set(previous.dataset.category as BuildingCategory, previous.scrollLeft);
    if (!this.setHtml(this.dockEl, html)) return;
    const strip = this.dockEl.querySelector<HTMLElement>('.dock-items')!;
    const offset = this.dockScroll.get(this.category);
    if (offset) strip.scrollLeft = offset;
    if (toolChanged) strip.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    strip.addEventListener('wheel', (event) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY || strip.scrollWidth <= strip.clientWidth) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth : 1;
      event.preventDefault();
      strip.scrollLeft += event.deltaY * unit;
    }, { passive: false });

    this.dockEl.querySelectorAll<HTMLButtonElement>('.dock-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.category = btn.dataset.cat as BuildingCategory;
        this.audio.playClick();
        this.renderDock();
        this.syncGuide();
      });
    });

    this.dockEl.querySelectorAll<HTMLButtonElement>('.build-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.b as BuildingType;
        if (!this.sim.isBuildingUnlocked(type)) {
          this.audio.playError();
          this.notify({
            kind: 'info',
            title: BUILDINGS[type].name,
            message: `Se desbloquea al alcanzar la fase ${BUILDINGS[type].unlockTier}.`,
          });
          return;
        }
        this.builder.selectBuilding(type);
        this.renderDock();
      });
    });

    this.dockEl.querySelector('#tool-rotate')?.addEventListener('click', () => this.builder.rotate());
    this.dockEl.querySelector('#tool-demolish')?.addEventListener('click', () => {
      this.builder.setMode(this.builder.mode === 'demolish' ? 'build' : 'demolish');
      this.renderDock();
    });
    this.dockEl.querySelector('#tool-bp')?.addEventListener('click', () => {
      this.builder.setMode(this.builder.mode === 'blueprint_select' ? 'build' : 'blueprint_select');
      this.renderDock();
    });
    this.dockEl.querySelector('#tool-undo')?.addEventListener('click', () => {
      if (this.sim.undo() > 0) this.audio.playRotate();
      this.renderDock();
    });
  }

  private renderDrawer(): void {
    this.syncGuide();
    if (!this.drawerOpen) {
      this.drawerEl.classList.add('hidden');
      return;
    }
    this.drawerEl.classList.remove('hidden');
    const tabs: Array<{ id: DrawerTab; label: string }> = [
      { id: 'recipes', label: 'Recetas' },
      { id: 'stats', label: 'Estadísticas' },
      { id: 'blueprints', label: 'Blueprints' },
      { id: 'achievements', label: 'Logros' },
      { id: 'prestige', label: 'Ascensión' },
      { id: 'settings', label: 'Ajustes' },
    ];
    this.drawerEl.innerHTML = `
      <div class="drawer-head">
        <div class="drawer-tabs">
          ${tabs.map((t) => `<button class="dr-tab ${this.drawerTab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`).join('')}
        </div>
        <button id="drawer-close" aria-label="Cerrar panel" class="mini-close">${ICONS.close}</button>
      </div>
      <div id="drawer-content" class="drawer-content"></div>
    `;
    this.drawerEl.querySelector('#drawer-close')?.addEventListener('click', () => {
      this.drawerOpen = false;
      this.renderDrawer();
      this.renderTopBar();
      this.syncGuide();
    });
    this.drawerEl.querySelectorAll<HTMLButtonElement>('.dr-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.drawerTab = btn.dataset.tab as DrawerTab;
        this.audio.playClick();
        this.renderDrawer();
      });
    });
    this.renderDrawerContent();
  }

  private renderDrawerContent(): void {
    const content = this.drawerEl.querySelector('#drawer-content');
    if (!content) return;

    if (this.drawerTab === 'recipes') {
      const machines = BUILDABLE_ORDER.map((t) => BUILDINGS[t]).filter((b) => b.recipe && !b.drillSpeed);
      const card = (type: BuildingType, flow: string) => {
        const m = BUILDINGS[type];
        const power = m.reactorMW ? `+${m.reactorMW}` : `${m.powerMW}`;
        return `<div class="recipe-card ${this.sim.isBuildingUnlocked(type) ? '' : 'dim'}">
          <div class="rc-head"><strong>${m.name}</strong><span class="mono">${power} MW</span></div>
          <div class="rc-flow">${flow}</div>
        </div>`;
      };
      const pill = (id: ResourceId, perMin: number) => `<span class="res-pill" style="--c:${RESOURCES[id].color}">${RESOURCES[id].shortName} ${perMin}/m</span>`;
      const drills = (['extractor', 'extractor_mk2'] as const).map((type) => {
        const m = BUILDINGS[type];
        const perMin = Math.round((60 / m.recipe!.craftSeconds) * (m.drillSpeed ?? 1) * 10) / 10;
        return card(type, `Nodo → <span class="res-pill">Mineral ${perMin}/m</span>`);
      });
      const reactor = card('reactor', `${pill('coolant', 60 / REACTOR_FUEL_SECONDS.coolant)} o ${pill('plasma', 60 / REACTOR_FUEL_SECONDS.plasma)}`);
      content.innerHTML = `
        <div class="dr-section-title">Ratios de Máquinas (por minuto al 100%)</div>
        <div class="recipe-list">
          ${drills.join('')}
          ${machines
            .map((m) => {
              const r = getRecipeItemsPerMin(m.type);
              const inStr = r.inputs.map((x) => pill(x.id, x.perMin)).join(' ');
              const outStr = r.outputs.map((x) => pill(x.id, x.perMin)).join(' ');
              return card(m.type, `${inStr} → ${outStr}`);
            })
            .join('')}
          ${reactor}
        </div>
        <div class="dr-section-title" style="margin-top:14px">Recursos</div>
        <div class="res-grid">
          ${ALL_RESOURCES.map((id) => {
            const r = RESOURCES[id];
            return `<div class="res-item"><span class="dot" style="background:${r.color}"></span><div><strong>${r.shortName}</strong><small>${r.creditValue} cr</small></div></div>`;
          }).join('')}
        </div>
      `;
      return;
    }

    if (this.drawerTab === 'stats') {
      const rates = this.sim.stats.getAllRatesPerMin(this.sim.simTime);
      const hist = this.sim.stats.getPowerHistory();
      const maxMW = Math.max(40, ...hist.generation, ...hist.consumption);
      const toPath = (arr: number[]) =>
        arr.length < 2
          ? ''
          : arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (arr.length - 1)) * 280},${60 - (v / maxMW) * 54}`).join(' ');

      const html = `
        <div class="dr-section-title">Ir a Isla</div>
        <div class="island-jumps">
          ${ISLANDS.map((isl) => {
            const unlocked = this.sim.grid.isIslandUnlocked(isl.id);
            const cx = (isl.minX + isl.maxX) / 2;
            const cz = (isl.minZ + isl.maxZ) / 2;
            return `<button class="jump-btn ${unlocked ? '' : 'dim'}" data-x="${cx}" data-z="${cz}">${isl.name}${unlocked ? '' : ` (T${isl.unlockTier})`}</button>`;
          }).join('')}
        </div>

        <div class="dr-section-title" style="margin-top:12px">Red Eléctrica (MW)</div>
        <svg class="sparkline" viewBox="0 0 280 64" preserveAspectRatio="none">
          <path d="${toPath(hist.consumption)}" fill="none" stroke="#f59e0b" stroke-width="2" opacity="0.85"/>
          <path d="${toPath(hist.generation)}" fill="none" stroke="#38bdf8" stroke-width="2"/>
        </svg>
        <div class="spark-legend"><span><i style="background:#38bdf8"></i>Generación</span><span><i style="background:#f59e0b"></i>Consumo</span></div>

        <div class="dr-section-title" style="margin-top:12px">Entregas y Ritmo</div>
        <div class="stat-rows">
          ${ALL_RESOURCES.map((id) => {
            const deliv = this.sim.lifetimeDelivered[id];
            const rate = rates[id];
            return `<div class="stat-row">
              <span><i class="dot" style="background:${RESOURCES[id].color}"></i>${RESOURCES[id].shortName}</span>
              <span class="mono">${deliv.toLocaleString('es-ES')}</span>
              <span class="mono dim">${rate.toFixed(1)}/m</span>
            </div>`;
          }).join('')}
        </div>
      `;
      if (!this.setHtml(content, html)) return;
      content.querySelectorAll<HTMLButtonElement>('.jump-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.onFocusIsland?.(Number(btn.dataset.x), Number(btn.dataset.z), 16);
          this.audio.playClick();
        });
      });
      return;
    }

    if (this.drawerTab === 'blueprints') {
      content.innerHTML = `
        <div class="bp-actions-top">
          <button id="bp-capture-btn" class="btn-primary">${ICONS.blueprint} Capturar área (B)</button>
        </div>
        <div class="dr-section-title">Librería (${this.sim.blueprints.length})</div>
        <div class="bp-list">
          ${this.sim.blueprints
            .map(
              (bp) => `<div class="bp-card">
                <div><strong>${escapeHtml(bp.name)}</strong><small>${bp.count} piezas${bp.builtin ? ' · Preset' : ''}</small></div>
                <div class="bp-btns">
                  <button class="btn-xs" data-paste="${escapeHtml(bp.id)}">Pegar</button>
                  <button class="btn-xs" data-copy="${escapeHtml(bp.id)}" title="Copiar AF2">${ICONS.copy}</button>
                  ${bp.builtin ? '' : `<button class="btn-xs danger" data-del="${escapeHtml(bp.id)}">×</button>`}
                </div>
              </div>`,
            )
            .join('')}
        </div>
        <div class="dr-section-title" style="margin-top:14px">Importar Blueprint (AF2:...)</div>
        <input id="bp-import-name" class="text-input" placeholder="Nombre del módulo" />
        <textarea id="bp-import-code" class="code-box" placeholder="Pega código AF2:..."></textarea>
        <button id="bp-import-btn" class="btn-ghost" style="width:100%;margin-top:6px">Importar</button>
      `;
      content.querySelector('#bp-capture-btn')?.addEventListener('click', () => {
        this.builder.setMode('blueprint_select');
        this.drawerOpen = false;
        this.renderDrawer();
        this.renderDock();
        this.notify({ kind: 'info', title: 'Modo Blueprint', message: 'Arrastra sobre el asteroide para copiar un área.' });
      });
      content.querySelectorAll<HTMLButtonElement>('[data-paste]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const bp = this.sim.blueprints.find((b) => b.id === btn.dataset.paste);
          if (!bp) return;
          const entries = decodeBlueprint(bp.code);
          if (!entries) return;
          this.builder.startPasteBlueprint(entries);
          this.drawerOpen = false;
          this.renderDrawer();
          this.notify({ kind: 'info', title: 'Pegar Blueprint', message: 'Haz clic en la grilla para colocarlo (R rota, Esc cancela).' });
        });
      });
      content.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const bp = this.sim.blueprints.find((b) => b.id === btn.dataset.copy);
          if (!bp) return;
          void navigator.clipboard?.writeText(bp.code);
          this.notify({ kind: 'success', title: 'Copiado', message: `Código de "${escapeHtml(bp.name)}" copiado.` });
        });
      });
      content.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sim.deleteBlueprint(btn.dataset.del!);
          this.renderDrawerContent();
          this.onSaveNow?.();
        });
      });
      content.querySelector('#bp-import-btn')?.addEventListener('click', () => {
        const name = (content.querySelector('#bp-import-name') as HTMLInputElement).value;
        const code = (content.querySelector('#bp-import-code') as HTMLTextAreaElement).value;
        const added = this.sim.importBlueprint(name || 'Importado', code);
        if (added) {
          this.audio.playUpgrade();
          this.notify({ kind: 'success', title: 'Blueprint importado', message: `"${escapeHtml(added.name)}" añadido.` });
          this.renderDrawerContent();
          this.onSaveNow?.();
        } else {
          this.audio.playError();
          this.notify({ kind: 'danger', title: 'Código inválido', message: 'Debe empezar por AF2: y ser válido.' });
        }
      });
      return;
    }

    if (this.drawerTab === 'achievements') {
      content.innerHTML = `
        <div class="dr-section-title">Logros (${this.sim.achievements.size} / ${ACHIEVEMENTS.length})</div>
        <div class="ach-list">
          ${ACHIEVEMENTS.map((a) => {
            const done = this.sim.achievements.has(a.id);
            return `<div class="ach-card ${done ? 'done' : ''}">
              <span class="ach-icon">${done ? ICONS.star : ICONS.lock}</span>
              <div><strong>${a.name}</strong><small>${a.description}</small></div>
            </div>`;
          }).join('')}
        </div>
      `;
      return;
    }

    if (this.drawerTab === 'prestige') {
      const pending = this.sim.getPendingAetherCores();
      const html = `
        <div class="prestige-box">
          <div class="pr-stat"><span>Núcleos de Éter</span><strong class="amber">${this.sim.prestige.aetherCores}</strong></div>
          <div class="pr-stat"><span>Ascensiones</span><strong>${this.sim.prestige.ascensions}</strong></div>
          <p class="pr-desc">Reinicia el sector conservando todos tus <strong>Blueprints</strong>, <strong>Logros</strong> y mejoras permanentes.</p>
          <button id="btn-ascend" class="btn-primary" ${pending < 1 ? 'disabled' : ''}>${this.sim.beaconComplete ? `Ascender (+${pending} Éter)` : 'Se abre al encender el Faro'}</button>
        </div>
        <div class="dr-section-title" style="margin-top:14px">Mejoras Permanentes</div>
        <div class="upg-list">
          ${PRESTIGE_UPGRADES.map((u) => {
            const lv = this.sim.prestige.upgrades[u.id];
            const cost = u.baseCost + lv;
            const maxed = lv >= u.maxLevel;
            const canBuy = !maxed && this.sim.prestige.aetherCores >= cost;
            return `<div class="upg-card">
              <div><strong>${u.name} <span class="mono">Nv.${lv}/${u.maxLevel}</span></strong><small>${u.description}</small></div>
              <button class="btn-xs ${canBuy ? 'accent' : ''}" data-upg="${u.id}" ${canBuy ? '' : 'disabled'}>${maxed ? 'MAX' : `${cost} Éter`}</button>
            </div>`;
          }).join('')}
        </div>
      `;
      if (!this.setHtml(content, html)) return;
      content.querySelector('#btn-ascend')?.addEventListener('click', () => {
        if (pending < 1) return;
        if (confirm(`¿Ascender ahora y ganar +${pending} Núcleo(s) de Éter? Se reiniciarán los edificios pero conservarás tus Blueprints.`)) {
          const gained = this.sim.ascend();
          this.drawerOpen = false;
          this.builder.selectBuilding('rail');
          this.audio.playTierComplete();
          this.notify({ kind: 'tier', title: '¡Ascensión completada!', message: `+${gained} Núcleos de Éter recibidos.` });
          this.renderAll();
          this.onSaveNow?.();
        }
      });
      content.querySelectorAll<HTMLButtonElement>('[data-upg]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.upg as Parameters<Simulation['buyPrestigeUpgrade']>[0];
          if (this.sim.buyPrestigeUpgrade(id)) {
            this.audio.playUpgrade();
            this.renderDrawerContent();
            this.onSaveNow?.();
          }
        });
      });
      return;
    }

    if (this.drawerTab === 'settings') {
      content.innerHTML = `
        <div class="settings-list">
          <label class="toggle-row">
            <span>Gráficos altos (bloom, sombras, reflejos, luz volumétrica)</span>
            <input type="checkbox" id="set-hq" ${this.sim.settings.highQuality ? 'checked' : ''} />
          </label>
          <label class="toggle-row">
            <span>Modelos 3D nuevos</span>
            <input type="checkbox" id="set-kit" ${this.sim.settings.lowPolyModels ? 'checked' : ''} />
          </label>
          <label class="toggle-row">
            <span>Eventos de micrometeoritos</span>
            <input type="checkbox" id="set-meteors" ${this.sim.settings.meteorEvents ? 'checked' : ''} />
          </label>
          <label class="range-row">
            <span>Volumen SFX</span>
            <input type="range" id="set-vol" min="0" max="1" step="0.05" value="${this.sim.settings.volume}" />
          </label>
        </div>
        <button id="replay-guide" class="btn-ghost">Repasar la guía de esta fase</button>
        <div class="dr-section-title" style="margin-top:16px">Guardado local</div>
        <div class="save-btns">
          <button id="set-save" class="btn-ghost">Guardar ahora</button>
          <button id="set-export" class="btn-ghost">Exportar JSON</button>
        </div>
        <label class="field-label" style="margin-top:10px">Importar JSON
          <textarea id="set-import-box" class="code-box" placeholder="Pega tu archivo JSON exportado..."></textarea>
        </label>
        <button id="set-import" class="btn-ghost" style="width:100%;margin-top:6px">Cargar JSON</button>
        <button id="set-reset" class="btn-danger-sm" style="width:100%;margin-top:18px;justify-content:center">Reiniciar partida completa</button>
      `;

      content.querySelector('#replay-guide')?.addEventListener('click', () => {
        this.sim.settings.guideEnabled = true;
        this.sim.settings.guideStep = 0;
        this.drawerOpen = false;
        if (window.innerWidth <= 570) this.objectiveCollapsed = true;
        this.renderAll();
        if (this.sim.beaconComplete) this.showBeaconVictoryModal();
        this.onSaveNow?.();
      });
      content.querySelector('#set-hq')?.addEventListener('change', (e) => {
        const val = (e.target as HTMLInputElement).checked;
        this.sim.settings.highQuality = val;
        this.onQualityChange?.(val);
        this.onSaveNow?.();
      });
      content.querySelector('#set-kit')?.addEventListener('change', (e) => {
        this.sim.settings.lowPolyModels = (e.target as HTMLInputElement).checked;
        this.onModelsChange?.(this.sim.settings.lowPolyModels);
        this.onSaveNow?.();
      });
      content.querySelector('#set-meteors')?.addEventListener('change', (e) => {
        this.sim.settings.meteorEvents = (e.target as HTMLInputElement).checked;
        this.onSaveNow?.();
      });
      content.querySelector('#set-vol')?.addEventListener('input', (e) => {
        const val = Number((e.target as HTMLInputElement).value);
        this.sim.settings.volume = val;
        this.audio.setConfig(this.sim.settings.muted, val);
      });
      content.querySelector('#set-save')?.addEventListener('click', () => {
        if (this.onSaveNow?.()) this.notify({ kind: 'success', title: 'Guardado', message: 'Partida guardada en este navegador.' });
        else this.notify({ kind: 'danger', title: 'No se pudo guardar', message: 'Usa Exportar JSON para conservar tu partida.' });
      });
      content.querySelector('#set-export')?.addEventListener('click', () => {
        const json = exportSaveJson(this.sim.serialize());
        void navigator.clipboard?.writeText(json);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `astraforge-tier${this.sim.tier}.json`;
        a.click();
        URL.revokeObjectURL(url);
        this.notify({ kind: 'success', title: 'Exportado', message: 'JSON descargado y copiado al portapapeles.' });
      });
      content.querySelector('#set-import')?.addEventListener('click', () => {
        const raw = (content.querySelector('#set-import-box') as HTMLTextAreaElement).value;
        const parsed = parseSaveJson(raw);
        if (!parsed) {
          this.audio.playError();
          this.notify({ kind: 'danger', title: 'JSON inválido', message: 'No se pudo leer el guardado.' });
          return;
        }
        this.onApplyImportedSave?.(parsed);
        this.drawerOpen = false;
        this.notify({ kind: 'success', title: 'Partida cargada', message: `Fase ${this.sim.tier} restaurada.` });
        this.renderAll();
      });
      content.querySelector('#set-reset')?.addEventListener('click', () => {
        if (confirm('¿Borrar todo el progreso, logros y upgrades permanentes?')) {
          this.drawerOpen = false;
          this.onResetSave?.();
          this.renderAll();
        }
      });
    }
  }

  private statusLine(b: Building): string {
    const line = (kind: string, text: string) => `<span class="tt-${kind}">${text}</span>`;
    const missing = () => this.sim.getMissingInputs(b).map((r) => RESOURCES[r].shortName).join(' + ');
    if (b.damaged) return line('danger', 'Dañada: clic para reparar');
    switch (b.status) {
      case 'low_power':
        return line('warn', `Sin energía suficiente (${Math.round(b.efficiency * 100)}%): añade Paneles, Baterías o un Reactor`);
      case 'no_fuel':
        return line('cyan', b.type === 'reactor' ? 'Sin combustible: tráele Refrigerante o Plasma' : `Falta ${missing()}`);
      case 'blocked':
        return line('danger', b.type === 'bridge'
          ? 'Sin destino: pon un riel o máquina al frente (máx. 4 celdas)'
          : 'Salida bloqueada: conecta o libera la celda del frente');
      case 'no_edge':
        return line('danger', 'Requiere borde exterior');
      case 'no_deposit':
        return line('danger', 'Sin depósito debajo');
      case 'idle':
        return BUILDINGS[b.type].recipe ? line('dim', `Esperando ${missing()}`) : '';
      default:
        return '';
    }
  }

  private renderTooltip(): void {
    const info = this.hoverInfo;
    if (!info || !info.cell) {
      this.tooltipEl.classList.add('hidden');
      return;
    }

    const lines: string[] = [];
    const isl = ISLANDS.find((i) => i.id === info.cell!.island);
    const dep = info.cell.tempDeposit ?? info.cell.deposit;

    // Read the cell live: the status changes while the pointer rests on it
    const b = info.cell.building;
    if (b) {
      const meta = BUILDINGS[b.type];
      lines.push(`<strong>${meta.name}</strong>`);
      const status = this.statusLine(b);
      if (status) lines.push(status);
      if (b.edgeBonus) lines.push(`<span class="tt-ok">Bono de borde +25% MW</span>`);
      if (b.overclockBoost) lines.push(`<span class="tt-warn">Overclock +50% vel.</span>`);
      if (b.relayBoost) lines.push(`<span class="tt-cyan">Relé activo −20% MW</span>`);
      if (b.type === 'filter' && b.filterResource) {
        lines.push(`Filtra: <span style="color:${RESOURCES[b.filterResource].color}">${RESOURCES[b.filterResource].name}</span> (clic / E)`);
      }
      if (b.type === 'silo' && b.siloResource) {
        lines.push(`Stock: ${b.siloCount}/100 ${RESOURCES[b.siloResource].shortName}`);
      }
      if (b.type === 'reactor') {
        lines.push(`Combustible: ${Math.round(b.fuelTicks / 12)} s`);
      }
      if (info.isUpgrade) {
        lines.push(`<span class="tt-cyan">Clic para mejorar a ${BUILDINGS[this.builder.selectedType].shortName}</span>`);
      }
    } else if (dep) {
      lines.push(`<strong>Nodo: ${RESOURCES[dep].name}</strong>`);
      if (info.cell.tempDeposit) lines.push(`<span class="tt-ok">Asteroide temporal ×${TEMP_DEPOSIT_SPEED} (${Math.ceil(info.cell.tempDepositTicks / 12)} s)</span>`);
    } else if (isl) {
      lines.push(`<strong>${isl.name}</strong>`);
      if (info.cell.isEdge) lines.push(`<span class="tt-dim">Borde · Solar +25% / Eyector OK</span>`);
    }

    if (info.reason && !info.canPlace && this.builder.mode === 'build' && !b) {
      lines.push(`<span class="tt-danger">${info.reason}</span>`);
    }

    if (lines.length === 0) {
      this.tooltipEl.classList.add('hidden');
      return;
    }

    this.setHtml(this.tooltipEl, lines.join('<br>'));
    this.tooltipEl.classList.remove('hidden');
    const pad = 16;
    const x = Math.min(window.innerWidth - 220, info.clientX + pad);
    const y = Math.max(64, Math.min(window.innerHeight - 130, info.clientY - 12));
    this.tooltipEl.style.left = `${x}px`;
    this.tooltipEl.style.top = `${y}px`;
  }
}

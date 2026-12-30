import { Vector3, type PerspectiveCamera } from 'three';
import { BUILDINGS } from '../core/Recipes.ts';
import type { Simulation } from '../core/Simulation.ts';
import type { Builder } from '../input/Builder.ts';
import { currentStep, headings } from './GuideSteps.ts';
import { ICONS } from './Icons.ts';

const categories = { logistics: 'Logística', production: 'Producción', power: 'Energía', advanced: 'Avanzado' };

export class Tutorial {
  private root: HTMLElement;
  private sim: Simulation;
  private builder: Builder;
  private camera: PerspectiveCamera;
  private bubble: HTMLElement;
  private marker: HTMLElement;
  private target?: HTMLElement;
  private point = new Vector3();
  private cell?: [number, number];
  private markerX = -1;
  private markerY = -1;
  private previous = '';
  private current: ReturnType<typeof currentStep> = null;
  onChange?: () => void;
  onFocus?: (x: number, z: number, distance: number) => void;

  constructor(root: HTMLElement, sim: Simulation, builder: Builder, camera: PerspectiveCamera) {
    this.root = root;
    this.sim = sim;
    this.builder = builder;
    this.camera = camera;
    this.marker = root.querySelector('#guide-marker')!;
    this.bubble = root.querySelector('#guide-bubble')!;
    window.addEventListener('resize', () => this.positionBubble());
    root.querySelector('.build-dock')?.addEventListener('scroll', () => this.positionBubble(), true);
    this.bubble.addEventListener('click', e => {
      const action = (e.target as Element).closest('button')?.dataset.action;
      if (!action || !this.current) return;
      const { step, index } = this.current;
      switch (action) {
        case 'hide':
          sim.settings.guideEnabled = false;
          break;
        case 'advance':
          sim.settings.guideStep = index + 1;
          break;
        case 'select':
          if (step.direction !== undefined) builder.direction = step.direction;
          if (step.tool) builder.selectBuilding(step.tool);
          break;
        case 'center':
          if (step.cell) this.onFocus?.(...step.cell, 14);
          return;
        case 'rotate':
          if (step.cell) sim.rotateBuilding(...step.cell);
          break;
        case 'clear':
          builder.setMode('demolish');
          return;
        case 'repair':
          builder.setMode('build');
          return;
        case 'resume':
          sim.paused = false;
          break;
      }
      this.onChange?.();
    });
  }

  get visible(): boolean { return this.current !== null; }

  toggle(): void {
    const settings = this.sim.settings;
    if (this.visible) settings.guideEnabled = false;
    else {
      settings.guideEnabled = true;
      if (!currentStep(this.sim)) settings.guideStep = 0;
    }
    this.onChange?.();
  }

  private highlight(next?: HTMLElement): void {
    if (this.target === next) return;
    const previousTool = this.target?.dataset.b;
    this.target?.classList.remove('guide-target');
    this.target = next;
    this.bubble.classList.toggle('near-dock', !!next?.closest('.build-dock'));
    if (!next) return;
    next.classList.add('guide-target');
    if (next.dataset.b && next.dataset.b !== previousTool) {
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    this.positionBubble();
  }

  private positionBubble(): void {
    if (!this.target || !this.bubble.classList.contains('near-dock') || innerWidth < 980 || innerHeight < 660) return;
    const rect = this.target.getBoundingClientRect();
    const strip = this.target.closest('.dock-items')?.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const anchor = strip ? Math.max(strip.left + 20, Math.min(center, strip.right - 20)) : center;
    const left = Math.max(18, Math.min(anchor - 50, innerWidth - this.bubble.offsetWidth - 18));
    this.bubble.style.setProperty('--guide-x', left + 'px');
    this.bubble.style.setProperty('--arrow-x', (anchor - left - 7) + 'px');
  }

  // Text and controls only change on HUD updates. The marker alone follows the camera.
  sync(covered: boolean): void {
    this.current = currentStep(this.sim);
    this.cell = undefined;
    const hidden = covered || !this.current;
    if (this.bubble.hidden !== hidden) this.bubble.hidden = hidden;
    if (this.bubble.hidden || !this.current) {
      if (!this.marker.hidden) this.marker.hidden = true;
      this.highlight();
      return;
    }
    const { index, total, step } = this.current;
    let text = step.text;
    let selector = '';
    let control = '';
    const button = (action: string, label: string) => `<button class="guide-cta" data-action="${action}">${label}</button>`;
    const selected = this.builder.mode === 'build' && this.builder.selectedType === step.tool;
    if (step.tool && !selected) {
      const meta = BUILDINGS[step.tool];
      const tool = `[data-b="${step.tool}"]`;
      if (this.root.querySelector(tool)) {
        selector = tool;
        text = `Selecciona <b>${meta.name}</b>${meta.hotkey ? ' con la tecla ' + meta.hotkey + ' o en la barra inferior' : ' en la barra inferior'}. ${step.text}`;
      } else {
        selector = `[data-cat="${meta.category}"]`;
        text = `Abre <b>${categories[meta.category]}</b> y elige <b>${meta.shortName}</b>${meta.hotkey ? ' o pulsa ' + meta.hotkey : ''}. ${step.text}`;
      }
      control = button('select', 'Seleccionar ' + meta.shortName);
    } else if (step.tool && step.direction !== undefined && this.builder.direction !== step.direction) {
      selector = '#tool-rotate';
      text = `La salida debe mirar al <b>${headings[step.direction]}</b>. Gira la vista previa con R antes de colocarla.`;
      control = button('select', 'Orientar al ' + headings[step.direction]);
    } else {
      this.cell = step.cell;
      if (step.target === 'objective') selector = '#objective-card';
      if (step.target === 'pause') {
        selector = '#btn-pause';
        control = button('resume', 'Reanudar');
      }
      if (step.action === 'next') control = button('advance', 'Siguiente ' + ICONS.arrow);
      if (step.action === 'finish') control = button('advance', 'Entendido ' + ICONS.check);
      if (step.action === 'rotate') control = button('rotate', 'Girar pieza ' + ICONS.rotate);
      if (step.action === 'clear') control = button('clear', 'Activar demolición');
      if (step.action === 'repair') control = button('repair', 'Modo construcción');
      if (step.tool && this.sim.credits < BUILDINGS[step.tool].cost) {
        text = 'Faltan créditos. Entrega materiales al Hub o recupera el coste de una pieza con X y un clic.';
        selector = '#tool-demolish';
      }
    }
    this.highlight(selector ? this.root.querySelector<HTMLElement>(selector) ?? undefined : undefined);
    const canSkip = step.action !== 'next' && step.action !== 'finish';
    const html = `
      <div class="guide-label">${ICONS.book} Guía · Fase ${this.sim.tier} <span>Paso ${index + 1}/${total}</span>
        <button data-action="hide" title="Ocultar guía" aria-label="Ocultar guía">${ICONS.close}</button>
      </div>
      <div aria-live="polite"><h3>${step.title}</h3><p>${text}</p></div>
      <div class="guide-actions">
        ${canSkip ? '<button data-action="advance">Omitir paso</button>' : ''}
        ${this.cell ? `<button data-action="center" title="Centrar la cámara">${ICONS.target} Centrar</button>` : ''}
        ${control}
      </div>`;
    if (html !== this.previous && !this.bubble.matches(':active')) {
      this.previous = html;
      this.bubble.innerHTML = html;
    }
    this.track();
  }

  track(): void {
    if (!this.cell) {
      if (!this.marker.hidden) this.marker.hidden = true;
      return;
    }
    const [x, z] = this.cell;
    const p = this.point.set(x, 0.12, z).project(this.camera);
    const hidden = Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || Math.abs(p.z) > 1;
    if (this.marker.hidden !== hidden) this.marker.hidden = hidden;
    if (hidden) return;
    const left = Math.round((p.x + 1) * innerWidth / 2);
    const top = Math.round((1 - p.y) * innerHeight / 2);
    if (this.markerX === left && this.markerY === top) return;
    this.markerX = left;
    this.markerY = top;
    this.marker.style.transform = `translate3d(${left}px,${top}px,0)`;
  }
}

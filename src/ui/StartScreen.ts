import { TIERS } from '../core/Recipes.ts';
import type { SaveDataV1 } from '../core/Types.ts';
import { ICONS } from './Icons.ts';
import './start.css';

export interface StartOptions {
  highQuality: boolean;
  muted: boolean;
  guideEnabled: boolean;
  volume: number;
}

// The two lines share the same angular, bevelled letterforms at any screen size.
const wordmark = `<svg viewBox="0 0 394 130" aria-hidden="true" fill="currentColor" fill-rule="evenodd">
  <defs>
    <linearGradient id="forge-ink" x2="0" y2="1">
      <stop stop-color="#ffca62"/><stop offset="1" stop-color="#ff812b"/>
    </linearGradient>
    <path id="letter-a" d="M0 60 29 0h21l28 60H59L39 15 28 40h16l6 12H23l-4 8Z"/>
  </defs>
  <g transform="translate(12 1) skewX(-9)">
    <use href="#letter-a" transform="scale(.92 1)"/>
    <path d="M80 48h49v-9l-40-5-9-9V10l10-10h57l-6 13H98v9l40 5 9 9v14l-10 10H74Z"/>
    <path d="M157 0h69v14h-26v46h-18V14h-31Z"/>
    <path d="M233 60V0h57l11 11v22l-12 10 15 17h-22l-19-23v-6h20V14h-32v46Z"/>
    <use href="#letter-a" transform="translate(309 0) scale(.92 1)"/>
  </g>
  <g fill="url(#forge-ink)" transform="translate(12 69) skewX(-9)">
    <path d="M0 60V0h69l-6 14H18v11h39l-6 14H18v21Z"/>
    <path d="M73 12 85 0h49l12 12v36l-12 12H85L73 48Zm18 2v32h37V14Z"/>
    <path d="M155 60V0h58l11 11v22l-12 10 15 17h-22l-19-23v-6h20V14h-33v46Z"/>
    <path d="M234 12 246 0h61l-6 14h-49v32h36v-9h-20l5-12h33v35h-60l-12-12Z"/>
    <path d="M315 0h65l-6 14h-41v10h39l-6 12h-33v10h47l-6 14h-59Z"/>
  </g>
</svg>`;

export function showStartScreen(
  root: HTMLElement,
  save: SaveDataV1 | null,
  play: (resume: boolean, options: StartOptions) => Promise<void>,
): void {
  const options: StartOptions = {
    highQuality: Boolean(save?.settings?.highQuality ?? true),
    guideEnabled: Boolean(save?.settings?.guideEnabled ?? true),
    muted: Boolean(save?.settings?.muted),
    volume: Math.min(1, Math.max(0, save?.settings?.volume ?? 0.45)),
  };
  const phase = TIERS.find(t => t.tier === save?.tier) ?? TIERS[0];
  root.innerHTML = `
    <main class="launch">
      <div class="launch-head">
        <div class="sector">${ICONS.emblem}<span>SECTOR 01</span><i></i> ASTEROIDE PRIMARIO</div>
        <button class="sound-toggle" aria-label="Silenciar sonido"></button>
      </div>
      <section class="launch-copy">
        <h1 aria-label="Astraforge">${wordmark}</h1>
        <p>${save ? `Fase ${phase.tier} &nbsp;·&nbsp; ${phase.name}` : 'Construye tu fábrica entre asteroides y enciende el Faro Orbital.'}</p>
        <nav aria-label="Menú principal">
          <button id="btn-start">${ICONS.play}${save ? 'Continuar partida' : 'Iniciar partida'}${ICONS.arrow}</button>
          ${save ? `<button id="btn-new-game">${ICONS.plus}Nueva partida</button>` : ''}
          <button id="btn-help">${ICONS.book}Cómo jugar</button>
          <button id="btn-options">${ICONS.settings}Ajustes</button>
        </nav>
        <p class="start-error" role="alert"></p>
      </section>
      <footer><span class="save-state">${save ? 'Partida guardada en este dispositivo' : 'Guardado automático local'}</span>
      <span class="launch-scale" aria-hidden="true"></span></footer>
      <dialog class="launch-dialog"></dialog>
    </main>`;
  const sound = root.querySelector<HTMLButtonElement>('.sound-toggle')!;
  const dialog = root.querySelector('dialog')!;
  const refreshSound = () => {
    sound.innerHTML = options.muted ? ICONS.mute : ICONS.volume;
    sound.title = options.muted ? 'Activar sonido' : 'Silenciar sonido';
    sound.setAttribute('aria-label', sound.title);
  };
  refreshSound();
  sound.onclick = () => { options.muted = !options.muted; refreshSound(); };

  let busy = false;
  async function launch(resume: boolean) {
    if (busy) return;
    busy = true;
    dialog.close();
    const primary = root.querySelector<HTMLButtonElement>('#btn-start')!;
    const label = primary.innerHTML;
    primary.innerHTML = '<i class="launch-spinner"></i>Preparando planta…';
    root.inert = true;
    try {
      await play(resume, options);
      root.remove();
    } catch (error) {
      console.error(error);
      root.querySelector('.start-error')!.textContent = 'No se pudo iniciar el juego. Comprueba la conexión y que WebGL 2 esté disponible.';
      root.inert = false;
      primary.innerHTML = label;
      busy = false;
    }
  }

  function openPanel(title: string, body: string, actions: string) {
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<div class="launch-panel">
      <div><h2>${title}</h2><button class="mini-close" aria-label="Cerrar">${ICONS.close}</button></div>
      ${body}<div class="modal-actions">${actions}</div></div>`;
    dialog.querySelector<HTMLButtonElement>('.mini-close')!.onclick = () => dialog.close();
    dialog.querySelector<HTMLButtonElement>('[data-back]')?.addEventListener('click', () => dialog.close());
    dialog.showModal();
  }

  root.querySelector('#btn-start')!.addEventListener('click', () => launch(Boolean(save)));
  root.querySelector('#btn-new-game')?.addEventListener('click', () => {
    openPanel('¿Empezar de nuevo?', '<p>La partida actual se reemplazará al iniciar la nueva. Perderás las estructuras, los planos y los logros guardados.</p>',
      '<button class="btn-ghost" data-back>Cancelar</button><button class="btn-danger-sm" id="confirm-new">Reemplazar partida</button>');
    dialog.querySelector('#confirm-new')!.addEventListener('click', () => launch(false));
  });
  root.querySelector('#btn-help')!.addEventListener('click', () => {
    openPanel('Cómo jugar', `
      <p>Transforma minerales en productos y envíalos al Hub central. Cumple los objetivos de cada fase para abrir nuevas islas y encender el Faro Orbital.</p>
      <div class="controls-list">
        <span>Construir y trazar rieles</span><kbd>Clic o arrastrar</kbd>
        <span>Girar pieza o plano</span><kbd>R</kbd>
        <span>Demoler y recuperar créditos</span><kbd>X + clic</kbd>
        <span>Deshacer</span><kbd>Ctrl + Z</kbd>
        <span>Mover la cámara</span><kbd>W A S D</kbd>
        <span>Orbitar y acercar</span><kbd>Botón derecho · Rueda</kbd>
        <span>Pausar y cambiar velocidad</span><kbd>Espacio · F</kbd>
      </div>
      <p>La guía señala el siguiente paso en tu fábrica. Puedes volver a abrirla con el libro de la barra superior.</p>`,
      '<button class="btn-ghost" data-back>Volver</button><button class="btn-primary" id="play-guide">Jugar con guía</button>');
    dialog.querySelector('#play-guide')!.addEventListener('click', () => {
      options.guideEnabled = true;
      if (save?.settings) save.settings.guideStep = 0;
      void launch(Boolean(save));
    });
  });
  root.querySelector('#btn-options')!.addEventListener('click', () => {
    openPanel('Ajustes', `
      <div class="settings-list">
        <label class="toggle-row">Guía paso a paso<input type="checkbox" name="guideEnabled"></label>
        <label class="toggle-row">Gráficos altos<input type="checkbox" name="highQuality"></label>
        <label class="toggle-row">Silenciar sonido<input type="checkbox" name="muted"></label>
        <label class="range-row">Volumen de efectos<input type="range" min="0" max="1" step="0.05" name="volume"></label>
      </div><p>Estos ajustes se guardan al entrar en la partida.</p>`,
      '<button class="btn-primary" data-back>Listo</button>');
    for (const input of dialog.querySelectorAll('input')) {
      const key = input.name as keyof StartOptions;
      if (key === 'volume') {
        input.value = String(options.volume);
        input.oninput = () => { options.volume = input.valueAsNumber; };
      } else {
        input.checked = options[key];
        input.onchange = () => { options[key] = input.checked; refreshSound(); };
      }
    }
  });
}

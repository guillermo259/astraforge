import * as THREE from 'three';
import { BUILDINGS, RESOURCES } from '../core/Recipes.ts';
import type { Simulation } from '../core/Simulation.ts';
import { encodeBlueprint } from '../core/Blueprints.ts';
import { dirToYaw, rotateDirCW } from '../core/Types.ts';
import type { BlueprintEntry, Building, BuildingType, Direction, GridCell } from '../core/Types.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import { createBuildingMesh } from '../render/MeshFactory.ts';
import { disposeObject } from '../render/geometryBatching.ts';
import { isKitActive } from '../render/KitModels.ts';

export type BuilderMode = 'build' | 'demolish' | 'blueprint_select' | 'blueprint_paste';

export interface HoverInfo {
  cell: GridCell | null;
  building: Building | null;
  clientX: number;
  clientY: number;
  canPlace?: boolean;
  reason?: string;
  isUpgrade?: boolean;
}

export class Builder {
  mode: BuilderMode = 'build';
  selectedType: BuildingType = 'rail';
  direction: Direction = 1; // Facing east by default toward Hub from starter iron
  pasteEntries: BlueprintEntry[] | null = null;
  hoveredCell: { x: number; z: number } | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private groundHit = new THREE.Vector3();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private ghostGroup = new THREE.Group();
  private previewMesh: THREE.Group | null = null;
  private previewType: BuildingType | null = null;
  private previewKit = false;
  private previewValid?: boolean;
  private pointerOverCanvas = false;
  private pasteGroup = new THREE.Group();
  private selectionBoxMesh: THREE.Mesh;
  private tileHighlight: THREE.Mesh;

  private isLeftDown = false;
  private downClient = { x: 0, y: 0 };
  private rightDownClient = { x: 0, y: 0 };
  private lastDragCell: { x: number; z: number } | null = null;
  private lastDragUpgraded = false;
  private selectStart: { x: number; z: number } | null = null;
  private keys = new Set<string>();
  private enabled = false;

  onStateChange?: () => void;
  onHover?: (info: HoverInfo | null) => void;
  onBlueprintCaptured?: (code: string, count: number) => void;
  onToast?: (kind: 'info' | 'warning' | 'success', title: string, message: string) => void;

  private camera: THREE.PerspectiveCamera;
  private dom: HTMLElement;
  private sim: Simulation;
  private audio: SoundEngine;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
    sim: Simulation,
    audio: SoundEngine,
  ) {
    this.camera = camera;
    this.dom = dom;
    this.sim = sim;
    this.audio = audio;
    this.tileHighlight = new THREE.Mesh(
      new THREE.PlaneGeometry(0.98, 0.98),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.tileHighlight.rotation.x = -Math.PI / 2;
    this.tileHighlight.position.y = 0.025;
    this.tileHighlight.visible = false;
    scene.add(this.tileHighlight);

    this.selectionBoxMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.selectionBoxMesh.rotation.x = -Math.PI / 2;
    this.selectionBoxMesh.position.y = 0.04;
    this.selectionBoxMesh.visible = false;
    scene.add(this.selectionBoxMesh);

    scene.add(this.ghostGroup);
    scene.add(this.pasteGroup);

    this.bindEvents();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.ghostGroup.visible = false;
      this.tileHighlight.visible = false;
      this.pasteGroup.visible = false;
      this.onHover?.(null);
    }
  }

  selectBuilding(type: BuildingType): void {
    this.selectedType = type;
    this.mode = 'build';
    this.pasteEntries = null;
    this.pasteGroup.visible = false;
    this.rebuildGhost();
    this.audio.playClick();
    this.onStateChange?.();
  }

  setMode(mode: BuilderMode): void {
    this.mode = mode;
    if (mode !== 'blueprint_paste') {
      this.pasteEntries = null;
      this.pasteGroup.visible = false;
    }
    this.selectionBoxMesh.visible = false;
    this.selectStart = null;
    this.updateGhostVisibility();
    this.audio.playClick();
    this.onStateChange?.();
  }

  startPasteBlueprint(entries: BlueprintEntry[]): void {
    this.pasteEntries = entries;
    this.mode = 'blueprint_paste';
    disposeObject(this.pasteGroup);
    this.pasteGroup.clear();
    for (const e of entries) {
      const refs = createBuildingMesh(e.type);
      refs.statusHalo.visible = false;
      refs.group.position.set(e.dx, 0, e.dz);
      refs.group.rotation.y = dirToYaw(e.dir);
      this.tintObject(refs.group, 0x38bdf8, 0.55);
      this.pasteGroup.add(refs.group);
    }
    this.pasteGroup.visible = true;
    this.ghostGroup.visible = false;
    this.onStateChange?.();
  }

  rotate(): void {
    if (this.mode === 'blueprint_paste' && this.pasteEntries) {
      this.direction = rotateDirCW(this.direction);
      this.pasteEntries = this.pasteEntries.map((e) => ({
        dx: -e.dz,
        dz: e.dx,
        type: e.type,
        dir: rotateDirCW(e.dir),
        filterResource: e.filterResource,
      }));
      // Rotation preserves entry order and models, only their transforms change.
      this.pasteEntries.forEach((entry, i) => {
        const group = this.pasteGroup.children[i];
        group.position.set(entry.dx, 0, entry.dz);
        group.rotation.y = dirToYaw(entry.dir);
      });
    } else {
      const placed = this.buildingUnderPointer();
      if (placed) {
        this.sim.rotateBuilding(placed.x, placed.z);
        this.direction = placed.dir;
      } else {
        this.direction = rotateDirCW(this.direction);
      }
    }
    this.refreshPreview();
    this.audio.playRotate();
    this.onStateChange?.();
  }

  /** The piece R should turn: the one the pointer rests on, while not dragging */
  private buildingUnderPointer(): Building | null {
    if (this.mode !== 'build' || this.isLeftDown || !this.pointerOverCanvas || !this.hoveredCell) return null;
    const b = this.sim.grid.getCell(this.hoveredCell.x, this.hoveredCell.z)?.building;
    return b && b.type !== 'hub' ? b : null;
  }

  /**
   * Redraws the build preview for the hovered cell. Runs every frame so that rotating,
   * placing, undoing or earning credits shows without having to move the mouse.
   */
  refreshPreview(): ReturnType<Simulation['canPlace']> | null {
    if (!this.enabled || this.mode !== 'build' || !this.hoveredCell) return null;
    if (this.previewType !== this.selectedType || this.previewKit !== isKitActive()) this.rebuildGhost();

    const { x, z } = this.hoveredCell;
    const cell = this.sim.grid.getCell(x, z);
    const check = this.sim.canPlace(x, z, this.selectedType);
    const highlightColor = check.upgrade
      ? 0xa78bfa
      : check.ok
        ? this.selectedType === 'solar' && cell?.isEdge
          ? 0xfbbf24
          : 0x38bdf8
        : 0xef4444;
    (this.tileHighlight.material as THREE.MeshBasicMaterial).color.setHex(highlightColor);

    // Drawn over an existing piece the preview would hide it, unless it upgrades it
    this.ghostGroup.visible = !cell?.building || Boolean(check.upgrade);
    this.ghostGroup.position.set(x, 0, z);
    this.ghostGroup.rotation.y = dirToYaw(this.direction);

    if (this.previewValid === check.ok) return check;
    this.previewValid = check.ok;
    this.previewMesh?.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (mat && 'transparent' in mat) {
          mat.transparent = true;
          mat.opacity = check.ok ? 0.58 : 0.28;
        }
      }
    });
    return check;
  }

  updatePan(dt: number, panFn: (dx: number, dz: number) => void): void {
    if (!this.enabled) return;
    const speed = 13 * dt;
    let right = 0;
    let forward = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += speed;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= speed;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= speed;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += speed;
    if (right !== 0 || forward !== 0) {
      panFn(right, forward);
    }
  }

  private bindEvents(): void {
    this.dom.addEventListener('pointermove', this.onPointerMove);
    this.dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    this.dom.addEventListener('contextmenu', this.onContextMenu);
    this.dom.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  /** Keys released while the window is unfocused never send keyup */
  private onBlur = (): void => {
    this.keys.clear();
  };

  private onPointerLeave = (): void => {
    this.pointerOverCanvas = false;
    if (!this.isLeftDown) this.hoveredCell = null;
    this.tileHighlight.visible = false;
    this.ghostGroup.visible = false;
    this.onHover?.(null);
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private raycastCell(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.dom.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.groundHit;
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    return { x: Math.round(hit.x), z: Math.round(hit.z) };
  }

  private rebuildGhost(): void {
    if (this.previewMesh) {
      this.ghostGroup.remove(this.previewMesh);
      disposeObject(this.previewMesh);
      this.previewMesh = null;
    }
    const refs = createBuildingMesh(this.selectedType);
    refs.statusHalo.visible = false;
    this.previewMesh = refs.group;
    this.previewValid = undefined;
    this.previewType = this.selectedType;
    this.previewKit = isKitActive();
    this.ghostGroup.add(refs.group);
    this.updateGhostVisibility();
  }

  private updateGhostVisibility(): void {
    this.ghostGroup.visible = this.enabled && this.mode === 'build' && this.hoveredCell !== null;
  }

  private tintObject(obj: THREE.Object3D, hex: number, opacity: number): void {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const base = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const cloned = base.clone() as THREE.MeshStandardMaterial;
        cloned.transparent = true;
        cloned.opacity = opacity;
        if (cloned.color) cloned.color.setHex(hex);
        if (cloned.emissive) {
          cloned.emissive.setHex(hex);
          cloned.emissiveIntensity = 0.65;
        }
        cloned.depthWrite = false;
        mesh.material = cloned;
      }
    });
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.pointerOverCanvas = true;
    const coord = this.raycastCell(e.clientX, e.clientY);
    this.hoveredCell = coord;

    if (!coord) {
      this.tileHighlight.visible = false;
      this.ghostGroup.visible = false;
      this.onHover?.(null);
      return;
    }

    const cell = this.sim.grid.getCell(coord.x, coord.z);
    const existing = cell?.building ?? null;

    // Position tile highlight
    this.tileHighlight.visible = cell !== null;
    this.tileHighlight.position.set(coord.x, 0.03, coord.z);

    if (this.mode === 'demolish') {
      (this.tileHighlight.material as THREE.MeshBasicMaterial).color.setHex(0xef4444);
      this.ghostGroup.visible = false;
    } else if (this.mode === 'blueprint_select') {
      (this.tileHighlight.material as THREE.MeshBasicMaterial).color.setHex(0xfacc15);
      this.ghostGroup.visible = false;
      if (this.isLeftDown && this.selectStart) {
        const minX = Math.min(this.selectStart.x, coord.x);
        const maxX = Math.max(this.selectStart.x, coord.x);
        const minZ = Math.min(this.selectStart.z, coord.z);
        const maxZ = Math.max(this.selectStart.z, coord.z);
        this.selectionBoxMesh.visible = true;
        this.selectionBoxMesh.scale.set(maxX - minX + 1, maxZ - minZ + 1, 1);
        this.selectionBoxMesh.position.set((minX + maxX) / 2, 0.04, (minZ + maxZ) / 2);
      }
    } else if (this.mode === 'blueprint_paste') {
      this.pasteGroup.visible = true;
      this.pasteGroup.position.set(coord.x, 0, coord.z);
      (this.tileHighlight.material as THREE.MeshBasicMaterial).color.setHex(0x38bdf8);
    } else {
      const check = this.refreshPreview()!;
      this.onHover?.({
        cell,
        building: existing,
        clientX: e.clientX,
        clientY: e.clientY,
        canPlace: check.ok,
        reason: check.reason,
        isUpgrade: check.upgrade,
      });

      // Handle drag-to-build
      if (this.isLeftDown && ['rail', 'rail_mk2', 'extractor_mk2', 'solar', 'battery'].includes(this.selectedType)) {
        this.walkDrag(coord, (x, z) => this.handleDragStep(x, z));
      }
      return;
    }

    if (this.isLeftDown && this.mode === 'demolish') {
      this.walkDrag(coord, (x, z) => {
        if (this.sim.removeBuilding(x, z)) this.audio.playDelete();
        this.lastDragCell = { x, z };
      });
    }

    this.onHover?.({
      cell,
      building: existing,
      clientX: e.clientX,
      clientY: e.clientY,
    });
  };

  /** Visits every cell between the last dragged one and `to`, since a fast pointer skips cells */
  private walkDrag(to: { x: number; z: number }, visit: (x: number, z: number) => void): void {
    if (!this.lastDragCell) {
      visit(to.x, to.z);
      return;
    }
    let { x, z } = this.lastDragCell;
    while (x !== to.x || z !== to.z) {
      if (Math.abs(to.x - x) >= Math.abs(to.z - z)) x += Math.sign(to.x - x);
      else z += Math.sign(to.z - z);
      visit(x, z);
    }
  }

  private handleDragStep(x: number, z: number): void {
    const isRail = this.selectedType === 'rail' || this.selectedType === 'rail_mk2';
    if (isRail && this.lastDragCell) {
      const dragDir = this.sim.getDragDirection(this.lastDragCell.x, this.lastDragCell.z, x, z);
      if (dragDir !== null) {
        this.direction = dragDir;
        // Upgrading in place keeps the line's original direction
        if (!this.lastDragUpgraded) this.sim.orientRailCurve(this.lastDragCell.x, this.lastDragCell.z, dragDir);
      }
    }
    // Dragging the Mk.II drill only upgrades: it never drops new drills along the path
    const upgradeOnly = this.selectedType === 'extractor_mk2';
    const res = upgradeOnly && this.sim.grid.getCell(x, z)?.building?.type !== 'extractor'
      ? { ok: false }
      : this.sim.placeBuilding(x, z, this.selectedType, this.direction);
    this.lastDragUpgraded = Boolean(res.ok && 'upgraded' in res && res.upgraded);
    if (res.ok) {
      if (this.lastDragUpgraded) this.audio.playUpgrade();
      else this.audio.playPlace(isRail);
    }
    this.lastDragCell = { x, z };
    this.onStateChange?.();
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.audio.unlock();

    if (e.button === 2) {
      this.rightDownClient = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0) return;

    this.isLeftDown = true;
    this.downClient = { x: e.clientX, y: e.clientY };
    const coord = this.raycastCell(e.clientX, e.clientY);
    if (!coord) return;

    const existing = this.sim.grid.getCell(coord.x, coord.z)?.building;

    if (this.mode === 'demolish') {
      this.sim.history.beginBatch();
      if (this.sim.removeBuilding(coord.x, coord.z)) this.audio.playDelete();
      this.lastDragCell = coord;
      this.onStateChange?.();
      return;
    }

    if (this.mode === 'blueprint_select') {
      this.selectStart = coord;
      this.selectionBoxMesh.visible = true;
      this.selectionBoxMesh.scale.set(1, 1, 1);
      this.selectionBoxMesh.position.set(coord.x, 0.04, coord.z);
      return;
    }

    if (this.mode === 'blueprint_paste' && this.pasteEntries) {
      const { placed, skipped } = this.sim.applyBlueprint(this.pasteEntries, coord.x, coord.z);
      if (placed > 0) {
        this.audio.playPlace(false);
        this.onToast?.('success', 'Blueprint aplicado', `${placed} colocadas${skipped ? ` (${skipped} omitidas)` : ''}.`);
      } else {
        this.audio.playError();
        this.onToast?.('warning', 'Sin cambios', 'Verifica créditos, desbloqueos o espacio libre.');
      }
      this.onStateChange?.();
      return;
    }

    // Build mode: clicking a damaged machine repairs it immediately!
    if (existing?.damaged) {
      this.sim.repairBuilding(coord.x, coord.z);
      this.audio.playUpgrade();
      this.onToast?.('success', 'Máquina reparada', `${BUILDINGS[existing.type].shortName} operativa de nuevo.`);
      this.onStateChange?.();
      return;
    }

    // Clicking an existing filter cycles its resource!
    if (existing?.type === 'filter' && this.selectedType !== 'filter') {
      const next = this.sim.cycleFilterResource(coord.x, coord.z);
      if (next) {
        this.audio.playClick();
        this.onToast?.('info', 'Filtro actualizado', `Desviando ${RESOURCES[next].name} a la derecha.`);
        this.onStateChange?.();
      }
      return;
    }

    this.sim.history.beginBatch();
    const res = this.sim.placeBuilding(coord.x, coord.z, this.selectedType, this.direction);
    if (res.ok) {
      if (res.upgraded) {
        this.audio.playUpgrade();
        this.onToast?.('success', '¡Mejorado!', `${BUILDINGS[this.selectedType].shortName} instalado en el sitio.`);
      } else {
        this.audio.playPlace(this.selectedType === 'rail' || this.selectedType === 'rail_mk2');
      }
      this.lastDragCell = coord;
      this.lastDragUpgraded = Boolean(res.upgraded);
    } else if (res.reason && res.reason !== 'Celda ocupada' && res.reason !== 'Ya construido') {
      this.audio.playError();
      this.onToast?.('warning', 'No se pudo construir', res.reason);
    }
    this.onStateChange?.();
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.enabled) return;

    // Quick right-click tap (no orbit drag) removes building under cursor
    if (e.button === 2) {
      const dist = Math.hypot(e.clientX - this.rightDownClient.x, e.clientY - this.rightDownClient.y);
      if (dist < 5) {
        const coord = this.raycastCell(e.clientX, e.clientY);
        if (coord && this.sim.removeBuilding(coord.x, coord.z)) {
          this.audio.playDelete();
          this.onStateChange?.();
        }
      }
      return;
    }

    if (e.button !== 0 || !this.isLeftDown) return;
    this.isLeftDown = false;
    this.sim.history.endBatch();

    if (this.mode === 'blueprint_select' && this.selectStart && this.hoveredCell) {
      const minX = Math.min(this.selectStart.x, this.hoveredCell.x);
      const maxX = Math.max(this.selectStart.x, this.hoveredCell.x);
      const minZ = Math.min(this.selectStart.z, this.hoveredCell.z);
      const maxZ = Math.max(this.selectStart.z, this.hoveredCell.z);
      const entries: BlueprintEntry[] = [];
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          const b = this.sim.grid.getCell(x, z)?.building;
          if (b && b.type !== 'hub') {
            entries.push({
              dx: x - minX,
              dz: z - minZ,
              type: b.type,
              dir: b.dir,
              filterResource: b.filterResource ?? undefined,
            });
          }
        }
      }
      this.selectionBoxMesh.visible = false;
      this.selectStart = null;
      if (entries.length > 0) {
        const code = encodeBlueprint(entries);
        this.onBlueprintCaptured?.(code, entries.length);
      } else {
        this.onToast?.('info', 'Selección vacía', 'No había estructuras construibles en esa área.');
      }
      this.mode = 'build';
      this.onStateChange?.();
    }

    void this.downClient;
    this.lastDragCell = null;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (!this.enabled) return;
    if (tag === 'BUTTON' && e.code === 'Space' && (e.target as HTMLElement).matches(':focus-visible')) return;
    this.keys.add(e.code);

    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault();
      if (this.sim.undo() > 0) {
        this.audio.playRotate();
        this.onStateChange?.();
      }
      return;
    }

    switch (e.code) {
      case 'KeyR':
        // Ctrl/Cmd+R reloads the page and must not turn anything
        if (!e.ctrlKey && !e.metaKey) this.rotate();
        break;
      case 'KeyX':
        this.setMode(this.mode === 'demolish' ? 'build' : 'demolish');
        break;
      case 'KeyB':
        this.setMode(this.mode === 'blueprint_select' ? 'build' : 'blueprint_select');
        break;
      case 'KeyQ': {
        if (this.hoveredCell) {
          const b = this.sim.grid.getCell(this.hoveredCell.x, this.hoveredCell.z)?.building;
          if (b && b.type !== 'hub') {
            this.direction = b.dir;
            this.selectBuilding(b.type);
          }
        }
        break;
      }
      case 'KeyE': {
        if (this.hoveredCell) {
          const next = this.sim.cycleFilterResource(this.hoveredCell.x, this.hoveredCell.z);
          if (next) {
            this.audio.playClick();
            this.onToast?.('info', 'Filtro actualizado', `Desviando ${RESOURCES[next].name} a la derecha.`);
            this.onStateChange?.();
          }
        }
        break;
      }
      case 'Escape':
        this.setMode('build');
        break;
      case 'Space':
        e.preventDefault();
        this.sim.paused = !this.sim.paused;
        this.audio.playClick();
        this.onStateChange?.();
        break;
      case 'KeyF':
        this.sim.speedMultiplier = this.sim.speedMultiplier === 1 ? 2 : 1;
        this.audio.playClick();
        this.onStateChange?.();
        break;
      default: {
        // Hotkeys 1..9, 0
        if (e.key >= '0' && e.key <= '9') {
          const match = Object.values(BUILDINGS).find((b) => b.hotkey === e.key);
          if (match && this.sim.isBuildingUnlocked(match.type)) {
            this.selectBuilding(match.type);
          }
        }
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  dispose(): void {
    this.dom.removeEventListener('pointermove', this.onPointerMove);
    this.dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.dom.removeEventListener('contextmenu', this.onContextMenu);
    this.dom.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}

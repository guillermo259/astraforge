import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { IslandDef } from '../core/Types.ts';

/** Objects the mirror skips: scenery under the deck and light shafts */
export const NO_MIRROR_LAYER = 1;

const SHADER = {
  name: 'DeckReflection',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    strength: { value: 0.3 },
  },
  vertexShader: `
    uniform mat4 textureMatrix;
    varying vec4 vProjected;
    varying vec3 vWorld;
    void main() {
      vProjected = textureMatrix * vec4(position, 1.0);
      vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float strength;
    varying vec4 vProjected;
    varying vec3 vWorld;
    void main() {
      vec2 uv = vProjected.xy / vProjected.w;
      // Brushed plating blurs what it reflects
      vec3 sum = vec3(0.0);
      for (int i = -1; i <= 1; i++) {
        for (int j = -1; j <= 1; j++) {
          sum += texture2D(tDiffuse, uv + vec2(float(i), float(j)) * 0.004).rgb;
        }
      }
      vec3 view = normalize(cameraPosition - vWorld);
      float fresnel = 0.45 + 0.55 * pow(1.0 - clamp(view.y, 0.0, 1.0), 2.0);
      // Seams between plates do not reflect
      vec2 cell = fract(vWorld.xz + 0.5);
      float seam = smoothstep(0.0, 0.045, min(min(cell.x, 1.0 - cell.x), min(cell.y, 1.0 - cell.y)));
      gl_FragColor = vec4(sum / 9.0 * strength * fresnel * seam, 1.0);
    }`,
};

/**
 * One planar mirror shared by every unlocked deck (they all lie at y = 0), added as
 * light on top of the plating so it reads as gloss rather than as glass.
 */
export class DeckReflection {
  private mirror: Reflector | null = null;
  private parent: THREE.Object3D;
  private enabled = true;

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  rebuild(islands: readonly IslandDef[]): void {
    this.dispose();
    const rects = islands.map((isl) => {
      const geo = new THREE.PlaneGeometry(isl.maxX - isl.minX + 1, isl.maxZ - isl.minZ + 1);
      // Local XY becomes world XZ once the mirror is laid flat, so Z is negated
      return geo.translate((isl.minX + isl.maxX) / 2, -(isl.minZ + isl.maxZ) / 2, 0);
    });
    const geometry = mergeGeometries(rects);
    this.mirror = new Reflector(geometry, { textureWidth: 512, textureHeight: 512, multisample: 0, clipBias: 0.003, shader: SHADER });
    this.mirror.rotation.x = -Math.PI / 2;
    this.mirror.position.y = 0.006;
    this.mirror.visible = this.enabled;
    // The reflection is blurred, so refreshing it every other frame is not visible
    const renderMirror = this.mirror.onBeforeRender.bind(this.mirror);
    let frame = 0;
    this.mirror.onBeforeRender = (...args: Parameters<typeof renderMirror>) => {
      if (frame++ % 2 === 0) renderMirror(...args);
    };
    const reflectionCamera = this.mirror.getReflectionCamera.bind(this.mirror);
    this.mirror.getReflectionCamera = (camera: THREE.Camera) => {
      const virtual = reflectionCamera(camera);
      virtual.layers.disable(NO_MIRROR_LAYER);
      return virtual;
    };
    const material = this.mirror.material as THREE.ShaderMaterial;
    material.transparent = true;
    material.depthWrite = false;
    material.blending = THREE.AdditiveBlending;
    this.parent.add(this.mirror);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.mirror) this.mirror.visible = enabled;
  }

  private dispose(): void {
    if (!this.mirror) return;
    this.parent.remove(this.mirror);
    this.mirror.geometry.dispose();
    this.mirror.dispose();
    this.mirror = null;
  }
}

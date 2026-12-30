import * as THREE from 'three';
import { NO_MIRROR_LAYER } from './DeckReflection.ts';
import { InstanceBatcher } from './InstanceBatcher.ts';
import type { BatchPart } from './InstanceBatcher.ts';

/**
 * Light shafts faked with additive cones: brightest where you look through the middle,
 * fading along their length, with slow dust drifting inside.
 */
function shaftMaterial(color: number, time: { value: number }, rising: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      color: { value: new THREE.Color(color) },
      intensity: { value: 0 },
      rising: { value: rising ? 1 : 0 },
      time,
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vWorld;
      varying float vHeight;
      void main() {
        vec4 local = vec4(position, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          local = instanceMatrix * local;
          n = mat3(instanceMatrix) * n;
        #endif
        vec4 view = modelViewMatrix * local;
        vNormal = normalize(normalMatrix * n);
        vView = -view.xyz;
        vWorld = (modelMatrix * local).xyz;
        vHeight = uv.y;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float intensity, rising, time;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vWorld;
      varying float vHeight;
      void main() {
        float core = pow(abs(dot(normalize(vNormal), normalize(vView))), 2.2);
        // Lamps are bright at the top and die out before the floor; beams start bright
        float lamp = pow(vHeight, 1.5) * smoothstep(0.0, 0.2, vHeight);
        float beam = pow(1.0 - vHeight, 1.5);
        float dust = 0.82 + 0.18 * sin(vWorld.y * 11.0 - time * 1.7 + sin(vWorld.x * 7.0 + vWorld.z * 5.0) * 2.0);
        gl_FragColor = vec4(color * intensity * core * mix(lamp, beam, rising) * dust, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
}

function cone(top: number, bottom: number, height: number, base: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(top, bottom, height, 20, 1, true).translate(0, base + height / 2, 0);
}

const part = (geometry: THREE.BufferGeometry, material: THREE.Material): BatchPart => ({
  geometry,
  material,
  castShadow: false,
  receiveShadow: false,
});

export class Volumetrics {
  private group = new THREE.Group();
  private batcher: InstanceBatcher;
  private time = { value: 0 };
  private lamp: BatchPart;
  private beamGeometry = cone(0.3, 0.09, 2.4, 0.2);
  private beams = new Map<number, BatchPart>();
  private hubShaft: THREE.Mesh;
  private matrix = new THREE.Matrix4();

  constructor(parent: THREE.Object3D) {
    parent.add(this.group);
    this.batcher = new InstanceBatcher(this.group, NO_MIRROR_LAYER);
    this.lamp = part(cone(0.07, 0.5, 1.45, 0.12), shaftMaterial(0xffd9a0, this.time, false));
    this.hubShaft = new THREE.Mesh(cone(0.75, 0.12, 9, 1.1), shaftMaterial(0xffc46b, this.time, true));
    this.hubShaft.layers.set(NO_MIRROR_LAYER);
    this.group.add(this.hubShaft);
  }

  setEnabled(enabled: boolean): void {
    this.group.visible = enabled;
  }

  /** Work lamps come on with the eclipse; the Hub column grows with the beacon */
  begin(elapsed: number, eclipse: number, beaconStage: number): void {
    this.time.value = elapsed;
    (this.lamp.material as THREE.ShaderMaterial).uniforms.intensity.value = eclipse * 0.55;
    const hub = (this.hubShaft.material as THREE.ShaderMaterial).uniforms;
    hub.intensity.value = beaconStage >= 4 ? 0.85 : 0.1 + beaconStage * 0.06 + eclipse * 0.14;
    this.batcher.begin();
  }

  addLamp(x: number, z: number): void {
    this.batcher.add(this.lamp, this.matrix.makeTranslation(x, 0, z));
  }

  addBeam(x: number, z: number, color: number, height = 1): void {
    let beam = this.beams.get(color);
    if (!beam) {
      beam = part(this.beamGeometry, shaftMaterial(color, this.time, true));
      (beam.material as THREE.ShaderMaterial).uniforms.intensity.value = 0.42;
      this.beams.set(color, beam);
    }
    this.batcher.add(beam, this.matrix.makeScale(1, height, 1).setPosition(x, 0, z));
  }

  end(): void {
    this.batcher.end();
  }
}

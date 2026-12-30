import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { PowerSummary } from '../core/Types.ts';
import { ColorGradingPass } from './colorGrading.ts';
import { NO_MIRROR_LAYER } from './DeckReflection.ts';
import { createSpaceEnvironment } from './environment.ts';
import { setSurfaceDetail } from './pbrTextures.ts';

/** Centre of the four asteroids, where the sun's shadow box is aimed */
const MAP_CENTRE = new THREE.Vector3(-0.5, 0, -5.5);

const ECLIPSE_SUN = new THREE.Color(0x2d4172);
const ECLIPSE_SKY = new THREE.Color(0x03050a);

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;

  private composer?: EffectComposer;
  private bloomPass?: UnrealBloomPass;
  private gradingPass?: ColorGradingPass;
  private environment?: THREE.WebGLRenderTarget;
  private shadowTime = 0;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private starField: THREE.Points;
  private planetGroup = new THREE.Group();
  private orbitingRocks: Array<{ pose: THREE.Object3D; radius: number; speed: number; angle: number }> = [];
  private rockMesh!: THREE.InstancedMesh;
  private highQuality = true;
  private shakeTime = 0;
  private shakeIntensity = 0;

  private container: HTMLElement;

  constructor(container: HTMLElement, highQuality = true) {
    this.container = container;
    this.scene.background = new THREE.Color(0x060a13);
    this.scene.fog = new THREE.FogExp2(0x060a13, 0.0082);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.2, 420);
    this.camera.position.set(14, 18, 20);
    this.camera.layers.enable(NO_MIRROR_LAYER);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    // Controls: RIGHT drag = orbit, MIDDLE drag = pan, scroll = zoom (LEFT reserved for building!)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minPolarAngle = 0.2;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 58;
    this.controls.target.set(0, 0, -0.5);
    this.controls.mouseButtons = {
      LEFT: null as unknown as THREE.MOUSE, // left drag builds
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };

    // Lighting
    this.hemiLight = new THREE.HemisphereLight(0x88b8ff, 0x1a2234, 0.72);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
    this.sunLight.target.position.copy(MAP_CENTRE);
    this.scene.add(this.sunLight.target);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 90;
    // Just wide enough for the four islands, which keeps the shadow texels small
    const d = 17;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;
    this.sunLight.shadow.radius = 3;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    this.rimLight.position.set(-22, 10, -24);
    this.scene.add(this.rimLight);

    // Subtle starfield with warm/cool color variation
    this.starField = this.buildStarfield();
    this.scene.add(this.starField);

    // Monumental distant ringed planet for awe & scale
    this.buildDistantPlanet();
    this.scene.add(this.planetGroup);

    // Floating background rock belt orbiting softly far below
    this.buildOrbitingRocks();

    this.setHighQuality(highQuality);
    window.addEventListener('resize', this.onResize);
  }

  setHighQuality(enabled: boolean): void {
    this.highQuality = enabled;
    document.documentElement.classList.toggle('low-quality', !enabled);
    this.renderer.shadowMap.enabled = enabled;
    this.renderer.shadowMap.needsUpdate = enabled;
    setSurfaceDetail(enabled);
    this.onResize();
    // A saved low preset should never bake an environment or allocate post-processing targets.
    if (enabled && !this.composer) {
      this.environment = createSpaceEnvironment(this.renderer);
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      const size = this.renderer.getSize(new THREE.Vector2());
      this.bloomPass = new UnrealBloomPass(size, 0.36, 0.42, 0.92);
      this.composer.addPass(this.bloomPass);
      this.bloomPass.setSize(size.x, size.y);
      this.gradingPass = new ColorGradingPass();
      this.composer.addPass(this.gradingPass);
    }
    this.scene.environment = enabled ? this.environment!.texture : null;
  }

  triggerShake(intensity = 0.25, duration = 0.3): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  focusPoint(x: number, z: number, distance = 16): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    this.controls.target.set(x, 0, z);
    offset.setLength(Math.max(10, Math.min(40, distance)));
    this.camera.position.copy(this.controls.target).add(offset);
  }

  panBy(dx: number, dz: number): void {
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const move = new THREE.Vector3().addScaledVector(right, dx).addScaledVector(forward, dz);
    this.controls.target.add(move);
    this.camera.position.add(move);
    this.controls.target.x = Math.max(-24, Math.min(24, this.controls.target.x));
    this.controls.target.z = Math.max(-24, Math.min(24, this.controls.target.z));
  }

  private buildStarfield(): THREE.Points {
    const count = 2000;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0xcbe0ff),
      new THREE.Color(0xffffff),
      new THREE.Color(0x9bd2ff),
      new THREE.Color(0xffe1b5),
      new THREE.Color(0xb8c6ff),
    ];

    for (let i = 0; i < count; i++) {
      const r = 85 + Math.random() * 140;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const c = palette[Math.floor(Math.random() * palette.length)];
      const dim = 0.55 + Math.random() * 0.45;
      colors[i * 3] = c.r * dim;
      colors[i * 3 + 1] = c.g * dim;
      colors[i * 3 + 2] = c.b * dim;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.72,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      sizeAttenuation: true,
      depthWrite: false,
    });
    return new THREE.Points(geo, mat);
  }

  private buildDistantPlanet(): void {
    const planetGeo = new THREE.IcosahedronGeometry(24, 3);
    const planetMat = new THREE.MeshStandardMaterial({
      color: 0x2c4470,
      emissive: 0x16294f,
      emissiveIntensity: 0.92,
      roughness: 0.82,
      metalness: 0.08,
      fog: false,
    });
    const planet = new THREE.Mesh(planetGeo, planetMat);
    this.planetGroup.add(planet);

    // Subtle atmosphere halo ring
    const ringGeo = new THREE.RingGeometry(31, 44, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7cb8ee,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI * 0.42;
    ring.rotation.y = 0.28;
    this.planetGroup.add(ring);

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(27.5, 30, 64),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      }),
    );
    innerRing.rotation.copy(ring.rotation);
    this.planetGroup.add(innerRing);

    this.planetGroup.position.set(-64, -4, -92);
  }

  private buildOrbitingRocks(): void {
    const geo = new THREE.DodecahedronGeometry(0.6, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x262d3d,
      roughness: 0.92,
      metalness: 0.1,
      flatShading: true,
    });
    this.rockMesh = new THREE.InstancedMesh(geo, mat, 24);
    this.rockMesh.frustumCulled = false;
    this.scene.add(this.rockMesh);
    for (let i = 0; i < 24; i++) {
      const pose = new THREE.Object3D();
      const scale = 0.4 + Math.random() * 1.4;
      pose.scale.set(scale, scale * 0.72, scale * 0.88);
      const radius = 22 + Math.random() * 24;
      const angle = Math.random() * Math.PI * 2;
      pose.position.set(Math.cos(angle) * radius, -7 - Math.random() * 12, Math.sin(angle) * radius);
      pose.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      this.orbitingRocks.push({ pose, radius, speed: 0.015 + Math.random() * 0.03, angle });
    }
  }

  updateAtmosphere(dt: number, elapsed: number, power: PowerSummary, solarFlare: boolean): void {
    // Rotate sun around sky subtly based on eclipse cycle
    const sunAngle = power.dayCycleProgress * Math.PI * 2 - 0.5;
    this.sunLight.position.set(
      Math.cos(sunAngle) * 28,
      14 + Math.sin(power.dayCycleProgress * Math.PI) * 18,
      Math.sin(sunAngle) * 20,
    ).add(MAP_CENTRE);

    const ecl = power.eclipseFactor;
    this.sunLight.color.setHex(solarFlare ? 0xffe49e : 0xfff1dc).lerp(ECLIPSE_SUN, ecl);
    this.sunLight.intensity = (solarFlare ? 2.8 : 2.15) * (1 - ecl * 0.76);
    this.hemiLight.intensity = (this.highQuality ? 0.74 : 1.15) - ecl * 0.34;
    this.rimLight.intensity = 0.68 + ecl * 0.35;
    this.scene.environmentIntensity = (solarFlare ? 0.75 : 0.6) * (1 - ecl * 0.6);
    if (this.highQuality) {
      this.gradingPass!.update(dt, ecl, solarFlare);
      // The sun moves at simulation speed (12 Hz). Keep animated shadows up to 30 Hz.
      this.shadowTime += dt;
      if (this.shadowTime >= 1 / 30) {
        this.renderer.shadowMap.needsUpdate = true;
        this.shadowTime %= 1 / 30;
      }
    }

    (this.scene.background as THREE.Color).setHex(solarFlare ? 0x2e2006 : 0x060b16).lerp(ECLIPSE_SKY, ecl);
    (this.scene.fog as THREE.FogExp2).color.copy(this.scene.background as THREE.Color);

    this.starField.rotation.y = elapsed * 0.004;
    this.planetGroup.rotation.y = elapsed * 0.008;

    this.orbitingRocks.forEach((r, i) => {
      r.angle += r.speed * dt;
      r.pose.position.x = Math.cos(r.angle) * r.radius;
      r.pose.position.z = Math.sin(r.angle) * r.radius;
      r.pose.rotation.x += dt * 0.12;
      r.pose.rotation.y += dt * 0.08;
      r.pose.updateMatrix();
      this.rockMesh.setMatrixAt(i, r.pose.matrix);
    });
    this.rockMesh.instanceMatrix.needsUpdate = true;

    this.controls.update(dt);

    if (this.shakeTime > 0) {
      this.shakeTime -= dt;
      const amt = this.shakeIntensity * (this.shakeTime / 0.3);
      this.camera.position.x += (Math.random() - 0.5) * amt;
      this.camera.position.y += (Math.random() - 0.5) * amt;
      if (this.shakeTime <= 0) this.shakeIntensity = 0;
    }
  }

  render(): void {
    if (this.highQuality) {
      this.composer!.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const ratio = this.highQuality ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    if (this.highQuality && this.composer) {
      this.composer.setPixelRatio(ratio);
      this.composer.setSize(w, h);
      // The blur needs only CSS resolution, even on HiDPI screens.
      this.bloomPass!.setSize(w, h);
    }
  };

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.controls.dispose();
    this.bloomPass?.dispose();
    this.gradingPass?.dispose();
    this.composer?.dispose();
    this.environment?.dispose();
    this.renderer.dispose();
  }
}

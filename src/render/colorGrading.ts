import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

interface Grade {
  lift: THREE.Vector3;
  gamma: THREE.Vector3;
  gain: THREE.Vector3;
  saturation: number;
  contrast: number;
  vignette: number;
}

const grade = (
  lift: [number, number, number],
  gamma: [number, number, number],
  gain: [number, number, number],
  saturation: number,
  contrast: number,
  vignette: number,
): Grade => ({
  lift: new THREE.Vector3(...lift),
  gamma: new THREE.Vector3(...gamma),
  gain: new THREE.Vector3(...gain),
  saturation,
  contrast,
  vignette,
});

/** One look per phase of the sky: teal shadows by day, cold in eclipse, gold in a flare */
const GRADES = {
  day: grade([0.004, 0.012, 0.022], [1, 1, 1.02], [1.05, 1.02, 0.99], 1.1, 1.07, 0.34),
  eclipse: grade([0.008, 0.014, 0.045], [0.96, 0.98, 1.08], [0.9, 0.97, 1.14], 0.86, 1.1, 0.5),
  flare: grade([0.03, 0.016, 0], [1.05, 1.01, 0.95], [1.14, 1.04, 0.88], 1.14, 1.05, 0.28),
};

export class ColorGradingPass extends ShaderPass {
  private eclipse = 0;
  private flare = 0;

  constructor() {
    super({
      uniforms: {
        tDiffuse: { value: null },
        lift: { value: GRADES.day.lift.clone() },
        gamma: { value: GRADES.day.gamma.clone() },
        gain: { value: GRADES.day.gain.clone() },
        saturation: { value: GRADES.day.saturation },
        contrast: { value: GRADES.day.contrast },
        vignette: { value: GRADES.day.vignette },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // Fold the output transform into the final pass before grading display colours.
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec3 lift, gamma, gain;
        uniform float saturation, contrast, vignette;
        varying vec2 vUv;
        void main() {
          gl_FragColor = texture2D(tDiffuse, vUv);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          vec4 source = gl_FragColor;
          vec3 col = source.rgb * gain + lift * (1.0 - source.rgb);
          col = pow(max(col, 0.0), 1.0 / gamma);
          col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, saturation);
          col = (col - 0.5) * contrast + 0.5;
          col *= 1.0 - vignette * smoothstep(0.32, 0.82, distance(vUv, vec2(0.5)));
          gl_FragColor = vec4(col, source.a);
        }`,
    });
  }

  /** Eases towards the grade for the current sky */
  update(dt: number, eclipse: number, flare: boolean): void {
    const ease = 1 - Math.exp(-dt * 3);
    this.eclipse += (eclipse - this.eclipse) * ease;
    this.flare += ((flare ? 1 : 0) - this.flare) * ease;
    const u = this.uniforms;
    for (const key of ['lift', 'gamma', 'gain'] as const) {
      (u[key].value as THREE.Vector3)
        .copy(GRADES.day[key])
        .lerp(GRADES.flare[key], this.flare)
        .lerp(GRADES.eclipse[key], this.eclipse);
    }
    for (const key of ['saturation', 'contrast', 'vignette'] as const) {
      const lit = THREE.MathUtils.lerp(GRADES.day[key], GRADES.flare[key], this.flare);
      u[key].value = THREE.MathUtils.lerp(lit, GRADES.eclipse[key], this.eclipse);
    }
  }
}

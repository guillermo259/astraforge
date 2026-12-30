import * as THREE from 'three';

/**
 * A small space "studio" baked into an environment map. PBR metals are black without
 * something to reflect, so this supplies sky, sun, planet and a few soft boxes.
 */
export function createSpaceEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = mix(vec3(0.015, 0.02, 0.035), vec3(0.13, 0.2, 0.36), smoothstep(-0.3, 0.9, d.y));
          col += vec3(1.0, 0.86, 0.62) * pow(max(dot(d, normalize(vec3(0.55, 0.7, 0.42))), 0.0), 40.0) * 6.0;
          col += vec3(0.18, 0.34, 0.75) * pow(max(dot(d, normalize(vec3(-0.55, 0.05, -0.83))), 0.0), 6.0);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  scene.add(sky);

  const softBox = (color: number, intensity: number, position: [number, number, number], size: number) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size * 0.5),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }),
    );
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  softBox(0xfff1dc, 4, [8, 9, 5], 6);
  softBox(0x5cc8ff, 1.8, [-9, 4, -6], 8);
  softBox(0xf59e0b, 1.1, [1, 3, 11], 5);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.035);
  pmrem.dispose();
  scene.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    (mesh.material as THREE.Material | undefined)?.dispose();
  });
  return target;
}

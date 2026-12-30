/**
 * A rigged manipulator: one SkinnedMesh bound to six bones. Built in code, so the rig
 * needs no model file. The hydraulic hose blends between bones and bends smoothly.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingType } from '../core/Types.ts';
import { withPanelDetail } from './pbrTextures.ts';

const BONE = { base: 0, shoulder: 1, elbow: 2, wrist: 3, clawLeft: 4, clawRight: 5 } as const;

export interface RobotArm {
  mesh: THREE.SkinnedMesh;
  bones: Record<keyof typeof BONE, THREE.Bone>;
}

export interface ArmSpot {
  x: number;
  y: number;
  z: number;
  scale: number;
  /** 'press' bends down onto the work bed, 'weld' reaches up to a floating core */
  style: 'press' | 'weld';
}

/** Where each machine mounts its arms, in the building's local space */
export function armSpots(type: BuildingType, kit: boolean): ArmSpot[] {
  if (type === 'assembler') return [{ x: -0.3, y: kit ? 0.44 : 0.4, z: -0.3, scale: 1.35, style: 'press' }];
  if (type === 'starforge') {
    return [
      { x: 0.34, y: 0.2, z: 0.24, scale: 1.45, style: 'weld' },
      { x: -0.34, y: 0.2, z: -0.24, scale: 1.45, style: 'weld' },
    ];
  }
  return [];
}

type Weights = (y: number) => [number, number, number];

/** Adds skinning and colour attributes; `weights` returns [boneA, boneB, shareOfB] */
function skin(geometry: THREE.BufferGeometry, color: number, weights: Weights): THREE.BufferGeometry {
  const pos = geometry.attributes.position;
  const indices = new Uint16Array(pos.count * 4);
  const shares = new Float32Array(pos.count * 4);
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < pos.count; i++) {
    const [a, b, t] = weights(pos.getY(i));
    indices.set([a, b, 0, 0], i * 4);
    shares.set([1 - t, t, 0, 0], i * 4);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(shares, 4));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const rigid = (bone: number): Weights => () => [bone, bone, 0];
const blend = (from: number, to: number, start: number, end: number, y: number): [number, number, number] => [
  from,
  to,
  THREE.MathUtils.smoothstep(y, start, end),
];

const geometries = new Map<number, THREE.BufferGeometry>();

export function armGeometry(accent: number): THREE.BufferGeometry {
  let geometry = geometries.get(accent);
  if (geometry) return geometry;
  const steel = 0xdbe4f2;
  const dark = 0x54627d;
  const box = (w: number, h: number, d: number, x: number, y: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, 0);
  const ball = (r: number, y: number) => new THREE.SphereGeometry(r, 10, 8).translate(0, y, 0);
  geometry = mergeGeometries([
    skin(new THREE.CylinderGeometry(0.075, 0.095, 0.08, 10).translate(0, 0.04, 0), dark, rigid(BONE.base)),
    skin(ball(0.056, 0.08), accent, rigid(BONE.shoulder)),
    skin(box(0.064, 0.24, 0.064, 0, 0.21), steel, rigid(BONE.shoulder)),
    skin(ball(0.05, 0.34), accent, rigid(BONE.elbow)),
    skin(box(0.05, 0.22, 0.05, 0, 0.46), steel, rigid(BONE.elbow)),
    skin(new THREE.CylinderGeometry(0.04, 0.04, 0.055, 10).translate(0, 0.58, 0), accent, rigid(BONE.wrist)),
    skin(box(0.02, 0.095, 0.036, -0.028, 0.65), steel, rigid(BONE.clawLeft)),
    skin(box(0.02, 0.095, 0.036, 0.028, 0.65), steel, rigid(BONE.clawRight)),
    skin(
      new THREE.CylinderGeometry(0.014, 0.014, 0.44, 6, 16).translate(0, 0.33, -0.056),
      0x111827,
      (y) => (y < 0.45 ? blend(BONE.shoulder, BONE.elbow, 0.26, 0.42, y) : blend(BONE.elbow, BONE.wrist, 0.5, 0.57, y)),
    ),
  ]);
  geometries.set(accent, geometry);
  return geometry;
}

let sharedMaterial: THREE.MeshStandardMaterial | null = null;

const createMaterial = () =>
  withPanelDetail(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.65 }));

/** `owned` gives the arm private GPU resources, for previews that get tinted and freed */
export function createRobotArm(accent: number, owned = false): RobotArm {
  const geometry = owned ? armGeometry(accent).clone() : armGeometry(accent);
  const material = owned ? createMaterial() : (sharedMaterial ??= createMaterial());

  const bones = {
    base: new THREE.Bone(),
    shoulder: new THREE.Bone(),
    elbow: new THREE.Bone(),
    wrist: new THREE.Bone(),
    clawLeft: new THREE.Bone(),
    clawRight: new THREE.Bone(),
  };
  bones.shoulder.position.y = 0.08;
  bones.elbow.position.y = 0.26;
  bones.wrist.position.y = 0.24;
  bones.clawLeft.position.set(-0.028, 0.025, 0);
  bones.clawRight.position.set(0.028, 0.025, 0);
  bones.base.add(bones.shoulder);
  bones.shoulder.add(bones.elbow);
  bones.elbow.add(bones.wrist);
  bones.wrist.add(bones.clawLeft, bones.clawRight);

  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.add(bones.base);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(Object.values(bones)));
  mesh.castShadow = true;
  // The bounding sphere comes from the straight bind pose, so never cull by it
  mesh.frustumCulled = false;
  return { mesh, bones };
}

export function placeArm(arm: RobotArm, spot: ArmSpot): void {
  arm.mesh.position.set(spot.x, spot.y, spot.z);
  arm.mesh.scale.setScalar(spot.scale);
  // Face the middle of the machine
  arm.mesh.rotation.y = Math.atan2(-spot.x, -spot.z);
}

export function poseArm(arm: RobotArm, time: number, working: boolean, style: ArmSpot['style']): void {
  const { base, shoulder, elbow, wrist, clawLeft, clawRight } = arm.bones;
  const beat = Math.sin(time * 2.4);
  const weld = style === 'weld';
  base.rotation.y = working ? Math.sin(time * 1.1) * (weld ? 0.35 : 0.75) : 0;
  shoulder.rotation.x = working ? (weld ? 0.42 : 0.66) + beat * 0.2 : 0.15;
  elbow.rotation.x = working ? (weld ? 0.75 : 1.25) + Math.sin(time * 2.4 + 1.1) * 0.35 : 2.1;
  wrist.rotation.x = working ? (weld ? 0.3 : 0.6) - beat * 0.2 : 0.5;
  const grip = working ? 0.05 + 0.4 * Math.max(0, Math.sin(time * 4.8)) : 0.05;
  clawLeft.rotation.z = grip;
  clawRight.rotation.z = -grip;
}

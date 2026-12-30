import * as THREE from 'three';
import { BUILDINGS, RESOURCES } from '../core/Recipes.ts';
import { createKitModel, isKitActive } from './KitModels.ts';
import { deckMaps, rockMaps, withPanelDetail, withSurfaceMaps } from './pbrTextures.ts';
import { armSpots, createRobotArm, placeArm, poseArm } from './RobotArm.ts';
import { NO_MIRROR_LAYER } from './DeckReflection.ts';
import type { BuildingType, IslandDef, ResourceId } from '../core/Types.ts';

function accentOf(type: BuildingType): number {
  return new THREE.Color(BUILDINGS[type].color).getHex();
}

function stdMat(color: number, roughness = 0.55, metalness = 0.35, flat = true): THREE.MeshStandardMaterial {
  return withPanelDetail(new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: flat }));
}

function emissiveMat(color: number, intensity = 1.45): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.25,
    metalness: 0.1,
    toneMapped: false,
  });
}

export function createResourceGeometry(type: ResourceId): THREE.BufferGeometry {
  switch (type) {
    case 'iron': return new THREE.DodecahedronGeometry(0.145, 0);
    case 'ice': return new THREE.OctahedronGeometry(0.14, 0);
    case 'silicon': return new THREE.CylinderGeometry(0.08, 0.14, 0.17, 5);
    case 'titanium': return new THREE.BoxGeometry(0.21, 0.16, 0.21);
    case 'ingot': return new THREE.BoxGeometry(0.26, 0.095, 0.15);
    case 'plate': return new THREE.BoxGeometry(0.26, 0.045, 0.26);
    case 'coolant': return new THREE.CylinderGeometry(0.085, 0.085, 0.22, 8);
    case 'circuit': return new THREE.BoxGeometry(0.24, 0.055, 0.2);
    case 'plasma': return new THREE.TorusGeometry(0.105, 0.045, 8, 12);
    case 'wafer': return new THREE.CylinderGeometry(0.14, 0.14, 0.05, 6);
    case 'starcore': return new THREE.IcosahedronGeometry(0.145, 0);
    case 'slag': return new THREE.IcosahedronGeometry(0.125, 0);
  }
}

export function createResourceMaterial(type: ResourceId): THREE.MeshStandardMaterial {
  const meta = RESOURCES[type];
  const isGlowing = type === 'plasma' || type === 'ice' || type === 'wafer' || type === 'starcore' || type === 'coolant' || type === 'circuit';
  return new THREE.MeshStandardMaterial({
    color: meta.hex,
    emissive: new THREE.Color(meta.emissive),
    emissiveIntensity: type === 'starcore' ? 1.8 : isGlowing ? 1.1 : 0.35,
    roughness: isGlowing ? 0.2 : 0.45,
    metalness: type === 'titanium' || type === 'ingot' || type === 'plate' ? 0.72 : 0.25,
    toneMapped: type !== 'starcore' && type !== 'plasma',
    flatShading: true,
  });
}

export function createIslandMesh(isl: IslandDef, unlocked: boolean): THREE.Group {
  const group = new THREE.Group();
  const w = isl.maxX - isl.minX + 1;
  const d = isl.maxZ - isl.minZ + 1;
  const cx = (isl.minX + isl.maxX) / 2;
  const cz = (isl.minZ + isl.maxZ) / 2;
  group.position.set(cx, 0, cz);

  // Top playable slab: PBR deck plating on top, painted hull on the sides
  const fade = { transparent: !unlocked, opacity: unlocked ? 1 : 0.24 };
  const top = withSurfaceMaps(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(isl.topColor).multiplyScalar(1.3),
      roughness: 1,
      metalness: 0.55,
      ...fade,
    }),
    deckMaps(),
  );
  const side = withPanelDetail(new THREE.MeshStandardMaterial({ color: new THREE.Color(isl.topColor), roughness: 0.6, metalness: 0.65, ...fade }));
  const slabGeo = new THREE.BoxGeometry(w, 0.42, d);
  // One texture tile covers 4 × 4 cells, so plate seams fall on the grid lines
  const uv = slabGeo.attributes.uv;
  for (let i = 8; i < 12; i++) uv.setXY(i, uv.getX(i) * (w / 4), uv.getY(i) * (d / 4));
  slabGeo.clearGroups();
  slabGeo.addGroup(0, 12, 0);
  slabGeo.addGroup(12, 6, 1); // the +Y face
  slabGeo.addGroup(18, 18, 0);
  const slab = new THREE.Mesh(slabGeo, [side, top]);
  slab.layers.set(NO_MIRROR_LAYER);
  slab.position.y = -0.21;
  slab.receiveShadow = unlocked;
  group.add(slab);

  // Sculpted faceted rocky underside
  const radius = Math.max(w, d) * 0.62;
  const height = Math.max(2.6, Math.min(5.2, radius * 0.56));
  const rockGeo = new THREE.ConeGeometry(radius, height, 7, 2);
  const pos = rockGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    // Keep top relatively flat and wide to tuck under slab
    const factor = vy > 0 ? 1.0 : 0.78 + Math.abs(Math.sin(vx * 1.7 + vz * 2.1)) * 0.28;
    pos.setXYZ(i, vx * factor * (w / Math.max(w, d) * 1.08), vy, vz * factor * (d / Math.max(w, d) * 1.08));
  }
  rockGeo.computeVertexNormals();
  const rockUv = rockGeo.attributes.uv;
  for (let i = 0; i < rockUv.count; i++) rockUv.setXY(i, rockUv.getX(i) * 6, rockUv.getY(i) * 2.5);
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(isl.rockColor).multiplyScalar(1.5),
    roughness: 1,
    metalness: 0.12,
    flatShading: true,
    transparent: !unlocked,
    opacity: unlocked ? 1 : 0.16,
  });
  const rock = new THREE.Mesh(rockGeo, withSurfaceMaps(rockMaterial, rockMaps()));
  rock.rotation.x = Math.PI;
  rock.layers.set(NO_MIRROR_LAYER);
  rock.position.y = -0.4 - height / 2;
  group.add(rock);

  // Subtle playable grid lines on top
  if (unlocked) {
    const linePts: number[] = [];
    for (let x = -w / 2; x <= w / 2; x += 1) {
      linePts.push(x, 0.008, -d / 2, x, 0.008, d / 2);
    }
    for (let z = -d / 2; z <= d / 2; z += 1) {
      linePts.push(-w / 2, 0.008, z, w / 2, 0.008, z);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
    const gridLines = new THREE.LineSegments(
      gridGeo,
      new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.24 }),
    );
    group.add(gridLines);
  }

  // Metallic glowing edge rim trim
  const trimPts = [
    -w / 2, 0.02, -d / 2, w / 2, 0.02, -d / 2,
    w / 2, 0.02, -d / 2, w / 2, 0.02, d / 2,
    w / 2, 0.02, d / 2, -w / 2, 0.02, d / 2,
    -w / 2, 0.02, d / 2, -w / 2, 0.02, -d / 2,
  ];
  const trimGeo = new THREE.BufferGeometry();
  trimGeo.setAttribute('position', new THREE.Float32BufferAttribute(trimPts, 3));
  const trim = new THREE.LineSegments(
    trimGeo,
    new THREE.LineBasicMaterial({
      color: new THREE.Color(isl.accentColor),
      transparent: true,
      opacity: unlocked ? 0.65 : 0.25,
    }),
  );
  group.add(trim);

  return group;
}

/** Procedural crystal cluster */
function addShards(g: THREE.Group, resource: ResourceId, mat: THREE.Material): void {
  const shardGeo = resource === 'titanium'
    ? new THREE.BoxGeometry(0.18, 0.34, 0.18)
    : resource === 'ice'
      ? new THREE.ConeGeometry(0.11, 0.36, 5)
      : new THREE.DodecahedronGeometry(0.16, 0);

  const offsets = [
    [0, 0.14, 0, 1.0, 0.1],
    [0.18, 0.09, 0.12, 0.72, -0.35],
    [-0.17, 0.08, -0.1, 0.68, 0.4],
  ];
  for (const [ox, oy, oz, sc, rot] of offsets) {
    const m = new THREE.Mesh(shardGeo, mat);
    m.position.set(ox, oy, oz);
    m.scale.setScalar(sc);
    m.rotation.set(rot * 0.5, rot * 2.2, rot);
    m.castShadow = true;
    g.add(m);
  }
}

export function createDepositMesh(resource: ResourceId, isTemp = false): THREE.Group {
  const g = new THREE.Group();
  const meta = RESOURCES[resource];
  const mat = new THREE.MeshStandardMaterial({
    color: meta.hex,
    emissive: new THREE.Color(meta.emissive),
    emissiveIntensity: isTemp ? 1.5 : 0.55,
    roughness: 0.35,
    metalness: 0.4,
    flatShading: true,
  });

  // Base pad ring
  const pad = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.42, 6),
    new THREE.MeshBasicMaterial({
      color: meta.hex,
      transparent: true,
      opacity: isTemp ? 0.72 : 0.28,
      side: THREE.DoubleSide,
    }),
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.015;
  g.add(pad);

  const rock = new THREE.Color(0x5a6478).lerp(new THREE.Color(meta.hex), 0.45).getHex();
  const cluster = createKitModel('rock_crystals', { accent: meta.hex, rock, glow: isTemp ? 1.8 : 1.1 }, [0.74, 0.8, 0.74]);
  if (cluster) {
    g.add(cluster);
  } else {
    addShards(g, resource, mat);
  }

  if (isTemp) {
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.32, 3.8, 8, 1, true),
      new THREE.MeshBasicMaterial({
        color: meta.hex,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    beam.position.y = 1.9;
    g.add(beam);
  }

  return g;
}

/** Flat annular sector centred on the origin of the XZ plane, sitting on y = 0 */
function arcSlab(inner: number, outer: number, height: number, start: number): THREE.ExtrudeGeometry {
  const end = start + Math.PI / 2;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, start, end, false);
  shape.absarc(0, 0, inner, end, start, true);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 8 });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, height, 0);
  return geo;
}

export interface BuildingMeshRefs {
  group: THREE.Group;
  spinner?: THREE.Object3D;
  spinner2?: THREE.Object3D;
  piston?: THREE.Object3D;
  fillBar?: THREE.Mesh;
  filterGem?: THREE.Mesh;
  statusHalo: THREE.Mesh;
  /** Skinned arms: drawn per building, not instanced with the body */
  rig?: THREE.Group;
  beaconParts?: THREE.Group[];
  beaconBeam?: THREE.Mesh;
}

export function createBuildingMesh(type: BuildingType, curve: -1 | 0 | 1 = 0): BuildingMeshRefs {
  const g = new THREE.Group();
  const darkMetal = stdMat(0x283244, 0.52, 0.6);
  const slateBody = stdMat(0x3b475c, 0.5, 0.45);
  const lightTrim = stdMat(0x94a3b8, 0.35, 0.7);
  const refs: BuildingMeshRefs = {
    group: g,
    statusHalo: new THREE.Mesh(
      // Wider than the machine bases so the warning colour stays visible around them
      new THREE.RingGeometry(0.47, 0.6, 24),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      }),
    ),
  };
  refs.statusHalo.rotation.x = -Math.PI / 2;
  refs.statusHalo.position.y = 0.03;
  g.add(refs.statusHalo);

  // Rest pose for previews; RigRenderer animates its own copies on placed machines
  const mountArms = (kit: boolean) => {
    const rig = new THREE.Group();
    for (const spot of armSpots(type, kit)) {
      const arm = createRobotArm(accentOf(type), true);
      placeArm(arm, spot);
      poseArm(arm, 0, false, spot.style);
      rig.add(arm.mesh);
    }
    g.add(rig);
    refs.rig = rig;
  };

  // Small forward direction arrow helper for directional blocks
  const addArrow = (color: number, y = 0.095, z = 0.32) => {
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.11, 0.22, 3),
      emissiveMat(color, 1.35),
    );
    arrow.rotation.x = Math.PI / 2;
    arrow.position.set(0, y, z);
    g.add(arrow);
  };

  switch (type) {
    case 'hub': {
      // Octagonal command base
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.54, 0.26, 8), darkMetal);
      base.position.y = 0.13;
      base.castShadow = true;
      base.receiveShadow = true;
      g.add(base);

      const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.055, 8, 8), emissiveMat(0xf59e0b, 1.4));
      coreRing.rotation.x = Math.PI / 2;
      coreRing.position.y = 0.32;
      g.add(coreRing);

      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.65, 8), slateBody);
      spire.position.y = 0.55;
      spire.castShadow = true;
      g.add(spire);

      const coreCrystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), emissiveMat(0x38bdf8, 1.6));
      coreCrystal.position.y = 1.05;
      g.add(coreCrystal);
      refs.spinner = coreCrystal;

      // 4 Beacon Monument Stages!
      const stage1 = new THREE.Group();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.4, 0.08), stdMat(0xd97706, 0.35, 0.8));
        pylon.position.set(Math.cos(a) * 0.44, 0.82, Math.sin(a) * 0.44);
        stage1.add(pylon);
      }
      stage1.visible = false;
      g.add(stage1);

      const stage2 = new THREE.Group();
      const opticalRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.045, 8, 24), emissiveMat(0x22c55e, 1.5));
      opticalRing.position.y = 1.55;
      opticalRing.rotation.x = Math.PI / 2;
      stage2.add(opticalRing);
      stage2.visible = false;
      g.add(stage2);

      const stage3 = new THREE.Group();
      const qRing = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 8, 16), emissiveMat(0x80ed99, 1.7));
      qRing.position.y = 2.05;
      qRing.rotation.x = 0.5;
      stage3.add(qRing);
      stage3.visible = false;
      g.add(stage3);
      refs.spinner2 = qRing;

      const stage4 = new THREE.Group();
      const starGem = new THREE.Mesh(new THREE.IcosahedronGeometry(0.28, 0), emissiveMat(0xfde047, 2.2));
      starGem.position.y = 2.45;
      stage4.add(starGem);
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.24, 34, 12, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          transparent: true,
          opacity: 0.22,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      beam.position.y = 19.2;
      stage4.add(beam);
      stage4.visible = false;
      g.add(stage4);
      refs.beaconBeam = beam;

      refs.beaconParts = [stage1, stage2, stage3, stage4];
      break;
    }

    case 'rail':
    case 'rail_mk2': {
      const isMk2 = type === 'rail_mk2';
      const railColor = isMk2 ? 0xa78bfa : 0x38bdf8;
      const railMat = emissiveMat(railColor, isMk2 ? 1.5 : 0.9);

      if (curve === 0) {
        const bed = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.075, 1.0), darkMetal);
        bed.position.y = 0.038;
        bed.receiveShadow = true;
        g.add(bed);
        for (const sx of [-0.28, 0.28]) {
          const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 1.0), railMat);
          railBar.position.set(sx, 0.075, 0);
          g.add(railBar);
        }
        if (isMk2) {
          const centerGlow = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.94), emissiveMat(0x22d3ee, 1.4));
          centerGlow.position.y = 0.08;
          g.add(centerGlow);
        }
        addArrow(railColor, 0.095, 0.28);
      } else {
        // Quarter turn around the front corner on the feeding side
        const start = curve === 1 ? Math.PI : -Math.PI / 2;
        const addArc = (inner: number, outer: number, height: number, y: number, mat: THREE.Material) => {
          const arc = new THREE.Mesh(arcSlab(inner, outer, height, start), mat);
          arc.position.set(curve * 0.5, y, 0.5);
          g.add(arc);
          return arc;
        };
        addArc(0.17, 0.83, 0.075, 0, darkMetal).receiveShadow = true;
        addArc(0.185, 0.255, 0.11, 0.02, railMat);
        addArc(0.745, 0.815, 0.11, 0.02, railMat);
        if (isMk2) addArc(0.44, 0.56, 0.02, 0.07, emissiveMat(0x22d3ee, 1.4));

        const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 3), emissiveMat(railColor, 1.35));
        arrow.rotation.x = Math.PI / 2;
        const holder = new THREE.Group();
        holder.add(arrow);
        holder.position.set(curve * 0.146, 0.095, 0.146);
        holder.rotation.y = -curve * (Math.PI / 4);
        g.add(holder);
      }
      break;
    }

    case 'splitter':
    case 'merger':
    case 'filter': {
      const accent = type === 'filter' ? 0xfacc15 : type === 'splitter' ? 0x67e8f9 : 0x7dd3fc;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.24, 0.82), slateBody);
      box.position.y = 0.12;
      box.castShadow = true;
      g.add(box);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.56), emissiveMat(accent, 1.1));
      cap.position.y = 0.25;
      g.add(cap);
      addArrow(accent, 0.2, 0.42);
      if (type === 'filter') {
        const sideArrow = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.2, 3), emissiveMat(0xfacc15, 1.5));
        sideArrow.rotation.z = Math.PI / 2; // points -X (right side when facing +Z!)
        sideArrow.position.set(-0.44, 0.2, 0);
        g.add(sideArrow);
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), emissiveMat(0x8c6350, 1.5));
        gem.position.y = 0.4;
        g.add(gem);
        refs.filterGem = gem;
      }
      break;
    }

    case 'bridge': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.76), darkMetal);
      base.position.y = 0.07;
      g.add(base);
      const arch = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.06, 6, 12, Math.PI), emissiveMat(0x22d3ee, 1.35));
      arch.position.set(0, 0.12, 0.26);
      g.add(arch);
      addArrow(0x22d3ee, 0.2, 0.34);
      break;
    }

    case 'silo': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.16, 12), darkMetal);
      base.position.y = 0.08;
      g.add(base);
      const glass = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.34, 0.76, 12),
        new THREE.MeshStandardMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.28, roughness: 0.1, metalness: 0.2 }),
      );
      glass.position.y = 0.54;
      g.add(glass);
      const fill = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.7, 10), emissiveMat(0x38bdf8, 1.0));
      fill.position.y = 0.2;
      fill.scale.y = 0.02;
      g.add(fill);
      refs.fillBar = fill;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.08, 12), slateBody);
      cap.position.y = 0.94;
      g.add(cap);
      addArrow(0x94a3b8, 0.14, 0.46);
      break;
    }

    case 'extractor':
    case 'extractor_mk2': {
      const isMk2 = type === 'extractor_mk2';
      const accent = isMk2 ? 0xfb923c : 0xff7b47;
      // Kit version: the drill works inside an open rig, so the node stays visible
      const rig = createKitModel('structure', { accent: accentOf(type) }, [0.76, 0.62, 0.76]);
      if (rig) {
        g.add(rig);
      } else {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.32, 0.76), isMk2 ? stdMat(0x47332e, 0.45, 0.6) : darkMetal);
        frame.position.y = 0.16;
        frame.castShadow = true;
        g.add(frame);

        const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 0.28, 6), slateBody);
        collar.position.y = 0.42;
        g.add(collar);
      }

      const drill = new THREE.Group();
      if (rig) drill.position.y = -0.1;
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.42, 4), emissiveMat(accent, isMk2 ? 1.5 : 1.05));
      head.rotation.x = Math.PI;
      head.position.y = 0.58;
      drill.add(head);
      if (isMk2) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.04, 6, 12), emissiveMat(0xfde047, 1.4));
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.52;
        drill.add(ring);
      }
      g.add(drill);
      refs.spinner = drill;
      addArrow(accent, 0.18, 0.44);
      break;
    }

    case 'smelter': {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.52, 0.84), slateBody);
      body.position.y = 0.26;
      body.castShadow = true;
      g.add(body);
      const furnace = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.26, 0.2), emissiveMat(0xff8c2b, 1.5));
      furnace.position.set(0, 0.24, 0.36);
      g.add(furnace);
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.44, 6), darkMetal);
      stack.position.set(-0.2, 0.68, -0.18);
      stack.castShadow = true;
      g.add(stack);
      addArrow(0xffd166, 0.1, 0.48);
      break;
    }

    case 'press': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.2, 0.84), darkMetal);
      base.position.y = 0.1;
      g.add(base);
      for (const sx of [-0.32, 0.32]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, 0.6), slateBody);
        pillar.position.set(sx, 0.44, 0);
        pillar.castShadow = true;
        g.add(pillar);
      }
      const arch = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.14, 0.64), stdMat(0xb45309, 0.4, 0.65));
      arch.position.y = 0.8;
      g.add(arch);
      const piston = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.46), emissiveMat(0xfbbf24, 1.2));
      piston.position.y = 0.52;
      g.add(piston);
      refs.piston = piston;
      addArrow(0xf59e0b, 0.12, 0.48);
      break;
    }

    case 'liquifier': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.18, 0.82), darkMetal);
      base.position.y = 0.09;
      g.add(base);
      for (const sx of [-0.2, 0.2]) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.58, 10), emissiveMat(0x06b6d4, 1.15));
        tank.position.set(sx, 0.44, 0);
        tank.castShadow = true;
        g.add(tank);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 6, 16), lightTrim);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.5;
      g.add(ring);
      addArrow(0x22d3ee, 0.12, 0.48);
      break;
    }

    case 'assembler': {
      const kit = createKitModel('machine_generator', { accent: accentOf(type) }, [1.6, 1.15, 1.85]);
      if (kit) {
        g.add(kit);
      } else {
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.42, 0.86), slateBody);
        body.position.y = 0.21;
        body.castShadow = true;
        g.add(body);
        const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.24, 6), emissiveMat(0x22c55e, 1.2));
        dome.position.y = 0.5;
        g.add(dome);
      }
      mountArms(Boolean(kit));
      addArrow(0x4ade80, 0.12, 0.48);
      break;
    }

    case 'synthesizer': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.48, 0.22, 8), darkMetal);
      base.position.y = 0.11;
      g.add(base);
      const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), emissiveMat(0xe879f9, 1.7));
      orb.position.y = 0.56;
      g.add(orb);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.04, 6, 18), lightTrim);
      ring.position.y = 0.56;
      g.add(ring);
      refs.spinner = ring;
      addArrow(0xe879f9, 0.12, 0.48);
      break;
    }

    case 'refinery': {
      const kit = createKitModel('machine_generatorLarge', { accent: accentOf(type) }, [0.86, 0.85, 0.68]);
      if (kit) {
        g.add(kit);
      } else {
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.28, 0.88), darkMetal);
        base.position.y = 0.14;
        g.add(base);
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.92, 6), slateBody);
        col.position.y = 0.66;
        col.castShadow = true;
        g.add(col);
      }
      const qRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 6, 16), emissiveMat(0x80ed99, 1.6));
      qRing.position.y = 0.72;
      qRing.rotation.x = Math.PI / 2;
      g.add(qRing);
      refs.spinner = qRing;
      addArrow(0x80ed99, 0.12, 0.48);
      break;
    }

    case 'recycler': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.22, 0.8), darkMetal);
      base.position.y = 0.11;
      g.add(base);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.58, 8), stdMat(0x7c4a32, 0.6, 0.35));
      drum.rotation.z = Math.PI / 2;
      drum.position.y = 0.44;
      drum.castShadow = true;
      g.add(drum);
      refs.spinner = drum;
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.03, 6, 12), emissiveMat(0xfb923c, 1.2));
      band.position.y = 0.44;
      band.rotation.y = Math.PI / 2;
      g.add(band);
      addArrow(0xfb923c, 0.12, 0.46);
      break;
    }

    case 'vent': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.24, 0.7), darkMetal);
      base.position.y = 0.12;
      g.add(base);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.15, 0.38, 6), slateBody);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(0, 0.26, 0.28);
      g.add(nozzle);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.16, 6), emissiveMat(0xef4444, 1.2));
      glow.position.set(0, 0.26, 0.48);
      g.add(glow);
      break;
    }

    case 'starforge': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.22, 8), darkMetal);
      base.position.y = 0.11;
      g.add(base);
      const star = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 0), emissiveMat(0xfde047, 1.6));
      star.position.y = 0.78;
      g.add(star);
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.04, 6, 20), emissiveMat(0xf97316, 1.0));
      r1.position.y = 0.78;
      g.add(r1);
      const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.03, 6, 20), emissiveMat(0xfef08a, 0.8));
      r2.position.y = 0.78;
      r2.rotation.y = Math.PI / 2;
      g.add(r2);
      refs.spinner = r1;
      refs.spinner2 = r2;
      mountArms(false);
      addArrow(0xfde047, 0.12, 0.48);
      break;
    }

    case 'solar': {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.34, 6), darkMetal);
      pole.position.y = 0.17;
      g.add(pole);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.06, 0.68), stdMat(0x1d4ed8, 0.2, 0.8));
      panel.position.y = 0.38;
      panel.rotation.x = 0.32;
      panel.castShadow = true;
      g.add(panel);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.035, 0.72), emissiveMat(0x60a5fa, 0.9));
      edge.position.y = 0.37;
      edge.rotation.x = 0.32;
      g.add(edge);
      refs.fillBar = edge;
      break;
    }

    case 'battery': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.76), darkMetal);
      base.position.y = 0.07;
      g.add(base);
      const shell = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.64, 0.56), slateBody);
      shell.position.y = 0.44;
      shell.castShadow = true;
      g.add(shell);
      const charge = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.56, 0.26), emissiveMat(0x34d399, 1.4));
      charge.position.y = 0.44;
      g.add(charge);
      refs.fillBar = charge;
      break;
    }

    case 'reactor': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.26, 8), darkMetal);
      base.position.y = 0.13;
      g.add(base);
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.82, 8), emissiveMat(0xf97316, 1.65));
      core.position.y = 0.62;
      g.add(core);
      refs.fillBar = core;
      for (const y of [0.36, 0.62, 0.88]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.05, 6, 12), slateBody);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = y;
        g.add(ring);
      }
      break;
    }

    case 'overclocker': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.4, 0.28, 6), darkMetal);
      base.position.y = 0.14;
      g.add(base);
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, 0.82, 6), slateBody);
      spire.position.y = 0.64;
      g.add(spire);
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), emissiveMat(0xf43f5e, 1.7));
      beacon.position.y = 1.1;
      g.add(beacon);
      refs.spinner = beacon;
      const rangeRing = new THREE.Mesh(
        new THREE.RingGeometry(2.35, 2.45, 32),
        new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.18, side: THREE.DoubleSide }),
      );
      rangeRing.rotation.x = -Math.PI / 2;
      rangeRing.position.y = 0.025;
      g.add(rangeRing);
      break;
    }

    case 'relay': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.22, 6), darkMetal);
      base.position.y = 0.11;
      g.add(base);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.1, 1.25, 6), lightTrim);
      mast.position.y = 0.78;
      g.add(mast);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), emissiveMat(0x38bdf8, 1.9));
      tip.position.y = 1.44;
      g.add(tip);
      break;
    }

    case 'shield': {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 0.24, 8), darkMetal);
      base.position.y = 0.12;
      g.add(base);
      const emitter = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), emissiveMat(0x2dd4bf, 1.65));
      emitter.position.y = 0.56;
      g.add(emitter);
      refs.spinner = emitter;
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(5.0, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
        new THREE.MeshBasicMaterial({
          color: 0x2dd4bf,
          wireframe: true,
          transparent: true,
          opacity: 0.09,
        }),
      );
      dome.position.y = 0;
      g.add(dome);
      break;
    }

    case 'drone_pad': {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.14, 12), darkMetal);
      pad.position.y = 0.07;
      g.add(pad);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.38, 12), emissiveMat(0xfbbf24, 1.4));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.15;
      g.add(ring);
      break;
    }
  }

  return refs;
}

let droneParts: { body: THREE.BufferGeometry; cargo: THREE.BufferGeometry; hull: THREE.Material } | null = null;
const droneCargoMaterials = new Map<number, THREE.Material>();
let kitDrone: THREE.Group | null = null;

/** Drones come and go constantly, so their GPU resources are shared and never freed */
export function createDroneMesh(colorHex: number): THREE.Group {
  droneParts ??= {
    body: new THREE.OctahedronGeometry(0.14, 0),
    cargo: new THREE.BoxGeometry(0.16, 0.12, 0.16),
    hull: stdMat(0xe2e8f0, 0.3, 0.7),
  };
  let cargoMaterial = droneCargoMaterials.get(colorHex);
  if (!cargoMaterial) {
    cargoMaterial = emissiveMat(colorHex, 1.55);
    droneCargoMaterials.set(colorHex, cargoMaterial);
  }
  const g = new THREE.Group();
  if (isKitActive()) {
    if (!kitDrone) {
      kitDrone = createKitModel('craft_speederA', { accent: 0xfbbf24 }, [0.24, 0.24, 0.24])!;
      kitDrone.rotation.y = Math.PI; // the pack's ships face -Z, drones fly towards +Z
      kitDrone.position.y = -0.07; // sit on top of the cargo box
    }
    // clone() shares geometry and materials, so launching drones allocates nothing on the GPU
    g.add(kitDrone.clone());
  } else {
    const body = new THREE.Mesh(droneParts.body, droneParts.hull);
    body.scale.set(1.2, 0.65, 1.2);
    g.add(body);
  }
  const cargo = new THREE.Mesh(droneParts.cargo, cargoMaterial);
  cargo.position.y = -0.14;
  g.add(cargo);
  return g;
}

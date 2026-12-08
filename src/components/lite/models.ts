import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Side, UnitKind } from "@/lib/lite/units";

/**
 * #470, the /lite machines in 3D, built in code (no files) to their real sizes (metres) from their real shapes:
 * - the M1A2's long low hull and its flat, angular turret with a big bustle, its 120 mm with its thermal sleeve;
 * - the T-90M's shorter hull with reactive armour on the glacis and the skirts, its low rounded turret behind the
 *   Relikt wedges, the bustle at the back, the 125 mm with its fume extractor;
 * - the Bradley's tall slab-sided hull with armour tiles, its turret off to the right with the TOW box on its left;
 * - the BMP-3's low wide boat hull, its turret well forward with the 100 mm and the 30 mm side by side;
 * - the Apache's slim fuselage with the stepped tandem cockpit, the nose sensors, the engines on the sides, the
 *   stub wings with Hellfires, the Longbow radar over the rotor, the tail rotor; the Ka-52's broad nose with two
 *   seats side by side, its two stacked rotors, the twin fins at the tail;
 * - the Paladin's and the Msta's big rear turrets and long guns with their muzzle brakes;
 * - a squad: soldiers (helmet, body, pack, rifle), one with a launcher on his shoulder.
 * They face −z (the scene's north). The parts are merged by material (the side's paint, dark steel, glass), so a
 * machine is three draw calls, plus its rotors (which turn). `paint` greys as the unit is hurt.
 */

export interface Model {
  group: THREE.Group;
  /** the material in the side's colour */
  paint: THREE.MeshStandardMaterial;
  /** rotors that spin (each with its turning direction) */
  rotors: { part: THREE.Object3D; spin: number }[];
}

type Finish = "paint" | "dark" | "glass";

/** A machine's parts, gathered by finish and merged at the end. */
class Parts {
  readonly pieces: Record<Finish, THREE.BufferGeometry[]> = { paint: [], dark: [], glass: [] };

  add(finish: Finish, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, rotation?: { x?: number; y?: number; z?: number }): this {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(piece.attributes)) if (name !== "position" && name !== "normal") piece.deleteAttribute(name);
    if (rotation) piece.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rotation.x ?? 0, rotation.y ?? 0, rotation.z ?? 0)));
    piece.translate(x, y, z);
    this.pieces[finish].push(piece);
    return this;
  }

  box(finish: Finish, w: number, h: number, l: number, x: number, y: number, z: number, rotation?: { x?: number; y?: number; z?: number }): this {
    return this.add(finish, new THREE.BoxGeometry(w, h, l), x, y, z, rotation);
  }

  /** A tube along −z from (x, y, z), `length` long, starting `start` ahead, raised `elevation` radians. */
  barrel(finish: Finish, radius: number, length: number, x: number, y: number, z: number, elevation = 0, start = 0): this {
    const tube = new THREE.CylinderGeometry(radius, radius, length, 10).rotateX(Math.PI / 2).translate(0, 0, -start - length / 2);
    tube.rotateX(elevation);
    return this.add(finish, tube, x, y, z);
  }

  /** A side profile (points: forward, up) pushed `width` wide, centred: a hull's or a turret's silhouette. */
  profile(finish: Finish, points: [number, number][], width: number, x = 0, y = 0, z = 0): this {
    const shape = new THREE.Shape(points.map(([forward, up]) => new THREE.Vector2(forward, up)));
    const solid = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    // the shape's x is forward (−z in the scene), its extrusion across (x)
    solid.rotateY(Math.PI / 2).translate(-width / 2, 0, 0);
    return this.add(finish, solid, x, y, z);
  }

  /** Road wheels (and the track round them) along each side of a tracked hull. */
  running(wheels: number, length: number, width: number, radius: number): this {
    for (const side of [-1, 1]) {
      const x = side * (width / 2 - 0.35);
      this.box("dark", 0.6, radius * 2 + 0.15, length, x, radius + 0.05, 0);
      for (let i = 0; i < wheels; i += 1) {
        const z = -length / 2 + radius + 0.2 + (i * (length - 2 * radius - 0.4)) / Math.max(1, wheels - 1);
        this.add("dark", new THREE.CylinderGeometry(radius, radius, 0.66, 12), x, radius + 0.05, z, { z: Math.PI / 2 });
      }
    }
    return this;
  }

  /** The merged meshes, one per finish. */
  build(materials: Record<Finish, THREE.Material>): THREE.Group {
    const group = new THREE.Group();
    for (const finish of ["paint", "dark", "glass"] as const) {
      const pieces = this.pieces[finish];
      if (pieces.length === 0) continue;
      const merged = mergeGeometries(pieces, false);
      if (!merged) continue;
      merged.computeVertexNormals();
      group.add(new THREE.Mesh(merged, materials[finish]));
      for (const piece of pieces) piece.dispose();
    }
    return group;
  }
}

/** Rotor blades round a hub: `blades` thin boards, `diameter` across, merged in one mesh that turns. */
function rotor(blades: number, diameter: number, chord: number, material: THREE.Material): THREE.Mesh {
  const pieces: THREE.BufferGeometry[] = [];
  for (let b = 0; b < blades; b += 1) {
    const blade = new THREE.BoxGeometry(chord, 0.07, diameter / 2)
      .translate(0, 0, -diameter / 4)
      .rotateY((b / blades) * Math.PI * 2)
      .toNonIndexed();
    blade.deleteAttribute("uv");
    pieces.push(blade);
  }
  const hub = new THREE.CylinderGeometry(0.35, 0.35, 0.3, 10).toNonIndexed();
  hub.deleteAttribute("uv");
  pieces.push(hub);
  return new THREE.Mesh(mergeGeometries(pieces, false)!, material);
}

function abrams(parts: Parts) {
  // M1A2 SEPv3: 7.9 m hull, 3.66 m wide with skirts, 2.44 m to the turret roof
  parts.running(7, 7.4, 3.66, 0.33);
  parts.profile("paint", [[-3.95, 0.5], [-3.95, 1.45], [2.4, 1.5], [3.95, 1.0], [3.75, 0.5]], 3.1);
  for (const side of [-1, 1]) parts.box("paint", 0.12, 0.8, 7.3, side * 1.78, 0.95, -0.15);
  // the turret: flat, angular, a long bustle; the front a wedge
  parts.profile("paint", [[-2.9, 1.5], [-2.9, 2.35], [1.3, 2.42], [2.3, 2.05], [2.1, 1.55]], 3.4);
  parts.box("paint", 2.1, 0.5, 0.9, 0, 1.85, -2.65);
  parts.box("dark", 0.5, 0.45, 0.6, 0.9, 2.65, 0.3);
  parts.box("dark", 0.35, 0.5, 0.35, -0.9, 2.65, -0.6);
  parts.box("dark", 0.7, 0.4, 0.4, 0, 2.0, -2.3);
  parts.barrel("dark", 0.13, 2.8, 0, 2.02, -2.4);
  parts.barrel("dark", 0.09, 5.3, 0, 2.02, -2.4);
}

function t90(parts: Parts) {
  // T-90M: 6.9 m hull, 3.78 m wide, low; reactive armour on the glacis and the skirts
  parts.running(6, 6.6, 3.78, 0.37);
  parts.profile("paint", [[-3.45, 0.45], [-3.45, 1.35], [2.2, 1.4], [3.45, 0.95], [3.3, 0.45]], 3.2);
  parts.profile("paint", [[2.25, 1.42], [3.5, 1.0], [3.5, 0.92], [2.25, 1.32]], 3.3, 0, 0.1, 0);
  for (const side of [-1, 1]) for (let i = 0; i < 6; i += 1) parts.box("paint", 0.14, 0.7, 0.95, side * 1.86, 0.95, 2.6 - i * 1.0);
  // the turret: low, rounded, the Relikt wedges in a V in front, the bustle behind
  parts.add("paint", new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.65, 0.8, 1.85), 0, 1.45, 0.2);
  for (const side of [-1, 1]) parts.box("paint", 1.2, 0.55, 1.1, side * 0.85, 1.75, -1.15, { y: side * -0.45 });
  parts.box("paint", 2.6, 0.7, 1.3, 0, 1.75, 1.85);
  parts.box("dark", 0.4, 0.4, 0.5, 0.7, 2.45, 0.5);
  parts.barrel("dark", 0.13, 2.3, 0, 1.85, -1.4);
  parts.barrel("dark", 0.17, 0.7, 0, 1.85, -1.4, 0, 2.4);
  parts.barrel("dark", 0.085, 6, 0, 1.85, -1.4);
}

function bradley(parts: Parts) {
  // M2A3 Bradley: tall slab-sided hull, armour tiles, the turret to the right, the TOW box on its left
  parts.running(6, 6.2, 3.6, 0.3);
  parts.profile("paint", [[-3.25, 0.5], [-3.25, 2.55], [1.9, 2.6], [3.25, 1.35], [3.1, 0.5]], 3.3);
  for (const side of [-1, 1]) for (let i = 0; i < 5; i += 1) parts.box("paint", 0.1, 1.0, 1.15, side * 1.7, 1.4, 2.3 - i * 1.2);
  parts.profile("paint", [[-1.2, 2.6], [-1.2, 3.35], [0.6, 3.4], [1.15, 2.9], [1.0, 2.6]], 1.9, 0.35, 0, 0.2);
  parts.box("dark", 0.65, 0.6, 1.5, -0.95, 3.1, 0.1);
  parts.box("dark", 0.4, 0.35, 0.5, 0.8, 3.6, 0.5);
  parts.barrel("dark", 0.05, 2.5, 0.35, 3.0, -0.9);
}

function bmp3(parts: Parts) {
  // BMP-3: low wide boat hull, a long sloped front, the engine at the back, the turret forward with two barrels
  parts.running(6, 6.6, 3.15, 0.32);
  parts.profile("paint", [[-3.55, 0.45], [-3.55, 1.85], [0.6, 1.9], [3.55, 1.05], [3.45, 0.45]], 3.15);
  parts.box("paint", 2.6, 0.25, 1.9, 0, 2.0, 2.3);
  parts.add("paint", new THREE.CylinderGeometry(0.95, 1.15, 0.75, 14), 0, 2.25, -0.4);
  parts.barrel("dark", 0.15, 1.2, -0.15, 2.3, -1.2);
  parts.barrel("dark", 0.085, 3.4, -0.15, 2.3, -1.2);
  parts.barrel("dark", 0.045, 2.9, 0.38, 2.3, -1.2);
  parts.box("dark", 0.35, 0.35, 0.5, 0.6, 2.75, 0);
}

function apache(parts: Parts, materials: Record<Finish, THREE.Material>, rotors: Model["rotors"], group: THREE.Group) {
  // AH-64E: 15.5 m fuselage (17.7 with the rotors), the stepped tandem cockpit, the engines on the sides
  parts.profile("paint", [[-2.6, -0.6], [-2.6, 1.0], [0.8, 1.1], [3.0, 0.4], [4.4, 0.1], [4.4, -0.5], [2.0, -0.9], [-1.0, -0.9]], 1.25);
  // the cockpit: the gunner in front and lower, the pilot behind and higher
  parts.profile("glass", [[3.7, 0.3], [2.7, 0.95], [1.9, 0.95], [1.9, 0.5]], 1.0);
  parts.profile("glass", [[1.95, 0.95], [1.0, 1.45], [0.2, 1.45], [0.2, 1.0]], 1.05);
  parts.add("dark", new THREE.SphereGeometry(0.45, 12, 8), 0, -0.5, -4.5);
  parts.barrel("dark", 0.06, 1.6, 0, -1.05, -2.0);
  for (const side of [-1, 1]) {
    parts.barrel("paint", 0.38, 2.6, side * 0.95, 0.95, 1.2);
    parts.box("paint", 2.1, 0.12, 1.0, side * 1.6, 0.05, 0.1);
    for (const pylon of [1.4, 2.3]) for (const dx of [-0.18, 0.18]) for (const dy of [-0.2, -0.55]) parts.barrel("dark", 0.09, 1.6, side * pylon + dx, dy, 0.9);
  }
  // the tail: boom, fin, stabilator; the landing gear
  parts.add("paint", new THREE.CylinderGeometry(0.25, 0.5, 7, 10).rotateX(Math.PI / 2), 0, 0.5, 5.9);
  parts.profile("paint", [[-8.7, 0.3], [-9.3, 2.6], [-8.9, 2.6], [-8.0, 0.4]], 0.18);
  parts.box("paint", 3.2, 0.1, 0.8, 0, 0.35, 8.7);
  for (const side of [-1, 1]) parts.add("dark", new THREE.CylinderGeometry(0.32, 0.32, 0.25, 10), side * 1.0, -1.75, -1.6, { z: Math.PI / 2 });
  parts.box("dark", 0.12, 1.3, 0.12, 0, 1.6, 0.0);
  // the Longbow radar over the rotor
  parts.add("dark", new THREE.SphereGeometry(0.55, 14, 8).scale(1, 0.55, 1), 0, 2.75, 0.0);
  const main = rotor(4, 14.6, 0.55, materials.dark);
  main.position.set(0, 2.3, 0);
  group.add(main);
  rotors.push({ part: main, spin: 1 });
  // the tail rotor turns on its own axis, across: on a mount tipped on its side
  const tail = rotor(4, 2.8, 0.25, materials.dark);
  const mount = new THREE.Group();
  mount.rotation.z = Math.PI / 2;
  mount.position.set(-0.25, 1.9, 9.0);
  mount.add(tail);
  group.add(mount);
  rotors.push({ part: tail, spin: 3 });
}

function ka52(parts: Parts, materials: Record<Finish, THREE.Material>, rotors: Model["rotors"], group: THREE.Group) {
  // Ka-52: a broad fuselage, two seats side by side behind a wide canopy, the radar in the nose, two stacked
  // three-blade rotors and no tail rotor, twin fins at the tail
  parts.profile("paint", [[-2.8, -0.8], [-2.8, 1.1], [1.0, 1.2], [2.8, 0.6], [4.2, 0.0], [4.2, -0.5], [2.2, -1.0], [-1.6, -1.0]], 1.9);
  parts.profile("glass", [[3.3, 0.35], [2.0, 1.15], [0.9, 1.2], [0.9, 0.6]], 1.7);
  parts.add("paint", new THREE.SphereGeometry(0.75, 14, 10).scale(1, 0.85, 1.2), 0, -0.15, -4.3);
  parts.barrel("dark", 0.07, 2.2, 0.95, -0.2, -0.5);
  for (const side of [-1, 1]) {
    parts.box("paint", 2.0, 0.14, 1.1, side * 1.9, 0.1, 0.3);
    for (const pylon of [1.5, 2.5]) parts.barrel("dark", 0.24, 2.0, side * pylon, -0.35, 1.2);
    parts.barrel("paint", 0.42, 2.4, side * 1.0, 1.0, 1.2);
  }
  parts.add("paint", new THREE.CylinderGeometry(0.3, 0.6, 6, 10).rotateX(Math.PI / 2), 0, 0.4, 5.6);
  parts.box("paint", 3.0, 0.12, 0.9, 0, 0.5, 8.0);
  for (const side of [-1, 1]) parts.profile("paint", [[-7.6, -0.3], [-8.3, 1.6], [-8.0, 1.6], [-7.2, 0.0]], 0.15, side * 1.5, 0.5, 0);
  for (const side of [-1, 1]) parts.add("dark", new THREE.CylinderGeometry(0.32, 0.32, 0.25, 10), side * 1.1, -1.75, -1.0, { z: Math.PI / 2 });
  parts.add("dark", new THREE.CylinderGeometry(0.2, 0.2, 1.6, 8), 0, 2.0, -0.3);
  const lower = rotor(3, 14.5, 0.6, materials.dark);
  lower.position.set(0, 1.7, -0.3);
  const upper = rotor(3, 14.5, 0.6, materials.dark);
  upper.position.set(0, 2.75, -0.3);
  group.add(lower, upper);
  rotors.push({ part: lower, spin: 1 }, { part: upper, spin: -1 });
}

function paladin(parts: Parts) {
  // M109A7: a big flat-sided turret at the back, the long 155 mm raised, its muzzle brake and bore evacuator
  parts.running(7, 6.5, 3.9, 0.32);
  parts.profile("paint", [[-3.4, 0.45], [-3.4, 1.75], [2.3, 1.8], [3.4, 1.15], [3.25, 0.45]], 3.5);
  parts.profile("paint", [[-3.3, 1.75], [-3.3, 3.25], [0.9, 3.3], [1.4, 2.6], [1.3, 1.75]], 3.15, 0, 0, 0.1);
  parts.box("dark", 0.45, 0.4, 0.45, 0.9, 3.5, 0.8);
  parts.barrel("dark", 0.13, 6.4, 0, 2.6, -1.3, 0.25);
  parts.barrel("dark", 0.2, 0.9, 0, 2.6, -1.3, 0.25, 2.4);
  parts.barrel("dark", 0.22, 0.5, 0, 2.6, -1.3, 0.25, 6.0);
}

function msta(parts: Parts) {
  // 2S19M2 Msta-S: a huge tall turret, a longer barrel with a big double muzzle brake
  parts.running(6, 6.7, 3.58, 0.37);
  parts.profile("paint", [[-3.6, 0.45], [-3.6, 1.6], [2.5, 1.65], [3.6, 1.0], [3.45, 0.45]], 3.3);
  parts.profile("paint", [[-3.2, 1.6], [-3.2, 3.45], [1.3, 3.5], [1.9, 2.5], [1.75, 1.6]], 3.35, 0, 0, 0.3);
  parts.box("dark", 0.5, 0.45, 0.5, -1.0, 3.7, 0.6);
  parts.barrel("dark", 0.13, 7.2, 0, 2.75, -1.6, 0.25);
  parts.barrel("dark", 0.2, 1.0, 0, 2.75, -1.6, 0.25, 3.0);
  parts.barrel("dark", 0.26, 0.7, 0, 2.75, -1.6, 0.25, 6.6);
}

function squad(side: Side, parts: Parts) {
  // five soldiers in a wedge: helmet, head, body, legs, pack, rifle; the second carries the launcher on his shoulder
  const spots: [number, number][] = [
    [0, -3],
    [-2.5, -1],
    [2.5, -1],
    [-5, 1.2],
    [5, 1.2],
  ];
  spots.forEach(([x, z], index) => {
    for (const leg of [-0.13, 0.13]) parts.box("paint", 0.18, 0.85, 0.22, x + leg, 0.43, z);
    parts.box("paint", 0.48, 0.65, 0.3, x, 1.2, z);
    parts.box("paint", 0.38, 0.45, 0.2, x, 1.25, z + 0.25);
    parts.add("paint", new THREE.SphereGeometry(0.13, 10, 8), x, 1.65, z);
    parts.add("dark", new THREE.SphereGeometry(0.16, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), x, 1.68, z);
    parts.box("dark", 0.06, 0.08, 0.9, x + 0.22, 1.15, z - 0.35);
    if (index === 1) parts.barrel("dark", side === "blue" ? 0.14 : 0.06, side === "blue" ? 1.2 : 1.0, x - 0.3, 1.55, z + 0.5, 0.05);
  });
}

/** A unit's model, in its side's colour. */
export function buildModel(side: Side, kind: UnitKind, colour: string): Model {
  const paint = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7, metalness: 0.1 });
  const materials: Record<Finish, THREE.Material> = {
    paint,
    dark: new THREE.MeshStandardMaterial({ color: "#2b2f2c", roughness: 0.8, metalness: 0.2 }),
    glass: new THREE.MeshStandardMaterial({ color: "#1b2a36", roughness: 0.15, metalness: 0.6 }),
  };
  const parts = new Parts();
  const rotors: Model["rotors"] = [];
  const holder = new THREE.Group();
  if (kind === "tank") (side === "blue" ? abrams : t90)(parts);
  else if (kind === "transport") (side === "blue" ? bradley : bmp3)(parts);
  else if (kind === "artillery") (side === "blue" ? paladin : msta)(parts);
  else if (kind === "helicopter") (side === "blue" ? apache : ka52)(parts, materials, rotors, holder);
  else squad(side, parts);
  holder.add(parts.build(materials));
  return { group: holder, paint, rotors };
}

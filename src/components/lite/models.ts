import * as THREE from "three";
import type { Side, UnitKind } from "@/lib/lite/units";

/**
 * #470, the /lite machines in 3D: low-poly models built in code (no files), each army's own, to scale (metres) and
 * recognisable from above: the Abrams' flat angular turret and the T-90M's rounded one, the Bradley's tall hull with
 * its TOW box and the BMP-3's low one with two barrels, the Apache's tandem cockpit and four blades and the Ka-52's
 * side-by-side cockpit and two stacked rotors, the Paladin's and the Msta's big rear turrets, a squad of five. They
 * face −z (the scene's north). `paint` is the side's colour (hurt units grey it), `dark` the tracks, barrels and glass.
 */

export interface Model {
  group: THREE.Group;
  /** the materials in the side's colour */
  paint: THREE.MeshStandardMaterial;
  /** rotors that spin (each with its turning direction) */
  rotors: { part: THREE.Object3D; spin: number }[];
}

const DARK = "#2b2f2c";

function box(w: number, h: number, l: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), material);
  mesh.position.set(x, y, z);
  return mesh;
}

/** A barrel along −z from (x, y, z), `length` long, raised `elevation` radians. */
function barrel(radius: number, length: number, x: number, y: number, z: number, material: THREE.Material, elevation = 0): THREE.Object3D {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  pivot.rotation.x = elevation;
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 8).rotateX(Math.PI / 2), material);
  tube.position.z = -length / 2;
  pivot.add(tube);
  return pivot;
}

/** A hull with a sloped glacis: a box whose front top edge is pulled back. */
function hull(w: number, h: number, l: number, slope: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(w, h, l);
  const position = geometry.attributes.position!;
  for (let i = 0; i < position.count; i += 1) if (position.getY(i) > 0 && position.getZ(i) < 0) position.setZ(i, position.getZ(i) + slope);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, y, z);
  return mesh;
}

function tracks(group: THREE.Group, width: number, length: number, dark: THREE.Material) {
  for (const side of [-1, 1]) group.add(box(0.65, 1, length, side * (width / 2 - 0.3), 0.5, 0, dark));
}

/** Rotor blades: `blades` thin boards round a hub, `diameter` across. */
function rotor(blades: number, diameter: number, y: number, z: number, dark: THREE.Material): THREE.Group {
  const hub = new THREE.Group();
  hub.position.set(0, y, z);
  for (let b = 0; b < blades; b += 1) {
    const blade = box(0.5, 0.08, diameter / 2, 0, 0, -diameter / 4, dark);
    const arm = new THREE.Group();
    arm.rotation.y = (b / blades) * Math.PI * 2;
    arm.add(blade);
    hub.add(arm);
  }
  return hub;
}

function tank(side: Side, paint: THREE.Material, dark: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  if (side === "blue") {
    // M1A2: long hull, a wide flat turret with straight slab sides, the long 120 mm
    tracks(group, 3.66, 7.9, dark);
    group.add(hull(3.66, 1.2, 7.9, 1.2, 1.3, 0, paint));
    group.add(box(3.4, 0.9, 4.4, 0, 2.35, 0.6, paint));
    group.add(box(2.6, 0.6, 1.2, 0, 2.2, -1.9, paint));
    group.add(box(0.6, 0.45, 0.6, 0.8, 3.0, 0.9, dark));
    group.add(barrel(0.1, 5.6, 0, 2.35, -2.4, dark));
  } else {
    // T-90M: shorter, a low rounded turret with reactive-armour wedges, the 125 mm
    tracks(group, 3.78, 6.9, dark);
    group.add(hull(3.78, 1.0, 6.9, 1.4, 1.2, 0, paint));
    const turret = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), paint);
    turret.scale.set(1.7, 0.85, 1.8);
    turret.position.set(0, 1.7, 0.3);
    group.add(turret);
    for (const x of [-0.8, 0.8]) {
      const wedge = box(1.1, 0.5, 0.9, x, 2.0, -1.2, paint);
      wedge.rotation.y = x > 0 ? -0.35 : 0.35;
      group.add(wedge);
    }
    group.add(barrel(0.1, 6, 0, 2.05, -1.4, dark));
  }
  return group;
}

function ifv(side: Side, paint: THREE.Material, dark: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  if (side === "blue") {
    // M2A3 Bradley: a tall slab-sided hull, a small turret off to the right, the TOW box on its left, the 25 mm
    tracks(group, 3.6, 6.5, dark);
    group.add(hull(3.6, 1.9, 6.5, 1.0, 1.5, 0, paint));
    group.add(box(1.9, 0.8, 2.3, 0.35, 2.85, -0.4, paint));
    group.add(box(0.6, 0.6, 1.5, -0.85, 3.0, -0.3, dark));
    group.add(barrel(0.05, 2.6, 0.35, 2.85, -1.5, dark));
  } else {
    // BMP-3: a long low hull, the turret well forward, the 100 mm and the 30 mm side by side
    tracks(group, 3.2, 7.1, dark);
    group.add(hull(3.2, 1.4, 7.1, 1.6, 1.25, 0, paint));
    group.add(box(2.1, 0.7, 2.2, 0, 2.3, -0.6, paint));
    group.add(barrel(0.09, 3.4, -0.15, 2.3, -1.6, dark));
    group.add(barrel(0.04, 2.8, 0.35, 2.3, -1.6, dark));
  }
  return group;
}

function helicopter(side: Side, paint: THREE.Material, dark: THREE.Material, rotors: Model["rotors"]): THREE.Group {
  const group = new THREE.Group();
  if (side === "blue") {
    // AH-64E: a slim fuselage, the tandem cockpit (two steps), stub wings, a four-blade rotor, a tail rotor
    group.add(box(1.3, 1.6, 6.5, 0, 0, -0.5, paint));
    group.add(box(0.9, 0.7, 1.4, 0, 0.9, -3.0, dark));
    group.add(box(0.9, 0.8, 1.4, 0, 1.0, -1.6, dark));
    group.add(box(0.45, 0.6, 6.5, 0, 0.2, 5.5, paint));
    group.add(box(0.15, 1.8, 1.2, 0, 1.0, 8.4, paint));
    group.add(box(4.8, 0.12, 1.0, 0, -0.1, 0.2, paint));
    group.add(box(0.35, 0.35, 0.8, 0, -1.0, -3.6, dark));
    const main = rotor(4, 14.6, 1.4, -0.4, dark);
    group.add(main);
    rotors.push({ part: main, spin: 1 });
    const tail = rotor(4, 2.8, 0, 0, dark);
    tail.rotation.z = Math.PI / 2;
    tail.position.set(0.4, 1.4, 8.4);
    group.add(tail);
  } else {
    // Ka-52: a wider nose (two seats side by side), two coaxial three-blade rotors, twin tail fins, no tail rotor
    group.add(box(1.8, 1.8, 7, 0, 0, -0.5, paint));
    group.add(box(1.7, 0.8, 1.6, 0, 1.0, -2.6, dark));
    group.add(box(0.6, 0.7, 5.5, 0, 0.3, 5.5, paint));
    for (const x of [-0.9, 0.9]) group.add(box(0.12, 1.6, 1.0, x, 0.6, 8.0, paint));
    group.add(box(1.9, 0.12, 0.6, 0, 0.5, 8.0, paint));
    group.add(box(4.6, 0.12, 1.0, 0, -0.1, 0.4, paint));
    const lower = rotor(3, 14.4, 1.5, -0.3, dark);
    const upper = rotor(3, 14.4, 2.4, -0.3, dark);
    group.add(lower, upper, box(0.2, 1.0, 0.2, 0, 1.9, -0.3, dark));
    rotors.push({ part: lower, spin: 1 }, { part: upper, spin: -1 });
  }
  return group;
}

function howitzer(side: Side, paint: THREE.Material, dark: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  if (side === "blue") {
    // M109A7 Paladin: a big flat-sided turret at the back, the long 155 mm raised
    tracks(group, 3.9, 6.8, dark);
    group.add(hull(3.9, 1.3, 6.8, 0.8, 1.3, 0, paint));
    group.add(box(3.2, 1.7, 4.3, 0, 2.6, 1.0, paint));
    group.add(barrel(0.13, 6.6, 0, 2.9, -1.1, dark, 0.3));
  } else {
    // 2S19M2 Msta-S: a bigger, taller turret, a longer barrel with a muzzle brake
    tracks(group, 3.6, 7.1, dark);
    group.add(hull(3.6, 1.2, 7.1, 1.0, 1.25, 0, paint));
    group.add(box(3.4, 1.9, 5.0, 0, 2.7, 0.8, paint));
    const gun = barrel(0.13, 7.2, 0, 3.0, -1.7, dark, 0.3);
    const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.6, 8).rotateX(Math.PI / 2), dark);
    brake.position.z = -7.1;
    gun.add(brake);
    group.add(gun);
  }
  return group;
}

function squad(side: Side, paint: THREE.Material, dark: THREE.Material): THREE.Group {
  // five soldiers in a wedge, the anti-tank gunner's tube on his shoulder (a Javelin's fat one, an RPG's thin one)
  const group = new THREE.Group();
  const spots: [number, number][] = [
    [0, -3],
    [-2.5, -1],
    [2.5, -1],
    [-5, 1],
    [5, 1],
  ];
  spots.forEach(([x, z], index) => {
    const soldier = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 2, 6), paint);
    soldier.position.set(x, 0.85, z);
    group.add(soldier);
    if (index === 1) group.add(barrel(side === "blue" ? 0.16 : 0.06, 1.2, x + 0.3, 1.5, z + 0.6, dark));
  });
  return group;
}

/** A unit's model, in its side's colour. */
export function buildModel(side: Side, kind: UnitKind, colour: string): Model {
  const paint = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.65, metalness: 0.1 });
  const dark = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.8 });
  const rotors: Model["rotors"] = [];
  const group =
    kind === "tank"
      ? tank(side, paint, dark)
      : kind === "transport"
        ? ifv(side, paint, dark)
        : kind === "helicopter"
          ? helicopter(side, paint, dark, rotors)
          : kind === "artillery"
            ? howitzer(side, paint, dark)
            : squad(side, paint, dark);
  return { group, paint, rotors };
}

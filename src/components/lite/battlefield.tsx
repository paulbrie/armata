"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { $lite } from "@/store/subjects";
import { advanceLiteWatch, liteWatchAlpha, liteWatchShots, liteWatchWorld, selectLiteUnit } from "@/store/actions/lite";
import { FIELD } from "@/lib/lite/map";
import { pathTo } from "@/lib/lite/nav";
import { goalOf, type Unit, type World } from "@/lib/lite/sim";
import { FLIGHT_HEIGHT, STATS, type Side, type UnitKind } from "@/lib/lite/units";

/**
 * #469, the lite battle in 3D (three.js): the field, its buildings as grey blocks, the three zones as discs tinted by
 * who holds them (and how far it has turned), and every unit, one shape per kind in its side's colour. Shots are
 * lines that fade; shells leave a ring their blast's size. Drag to turn round the field, scroll or pinch to zoom.
 * The blue unit whose network is shown has an amber ring, and an amber line along its way to where its order sends it
 * (the simulator's way round the buildings); clicking a blue unit shows its network. Under fog of war,
 * "what blue sees" darkens the ground but where blue's units see (a lit disc each, buildings don't cut it here) and
 * draws only the red units blue sees, and the shots of those.
 * The battle is stepped here, each frame, by `advanceLiteWatch`.
 */

export const SIDE_COLOR: Record<Side, string> = { blue: "#3987e5", red: "#e66767" };
const NEUTRAL = new THREE.Color("#9a9890");
const WRECK = new THREE.Color("#3b3b38");
const GROUND = "#27302a";
/** the ground blue doesn't see, under the fog view */
const FOG_GROUND = "#141a16";
const SKY = "#0d1418";

// the simulator's x, z (metres, blue in the south) → the scene's x, z, centred, the south nearer the camera
const sx = (x: number) => x - FIELD / 2;
const sz = (z: number) => FIELD / 2 - z;

function unitGeometry(kind: UnitKind): THREE.BufferGeometry {
  switch (kind) {
    case "infantry":
      return new THREE.SphereGeometry(1.3, 12, 8).translate(0, 1.3, 0);
    case "tank":
      return new THREE.BoxGeometry(4, 2, 6.5).translate(0, 1, 0);
    case "helicopter":
      return new THREE.ConeGeometry(2.2, 6, 4).rotateX(Math.PI / 2).translate(0, 0, 0);
    case "transport":
      return new THREE.BoxGeometry(3.2, 3, 7.5).translate(0, 1.5, 0);
    case "artillery":
      return new THREE.CylinderGeometry(1.6, 2.2, 1.8, 8).translate(0, 0.9, 0);
  }
}

interface UnitMark {
  unit: Unit;
  group: THREE.Group;
  body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** a helicopter's shadow on the ground */
  shadow: THREE.Mesh | null;
  /** a blue unit's sight on the ground, for the fog view */
  sight: THREE.Mesh | null;
}

const UNIT_SCALE = 1.6;
const MAX_SHOTS = 600;
const MAX_BLASTS = 48;

function disposeTree(object: THREE.Object3D) {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((each) => each.dispose());
    else material?.dispose();
  });
}

export function Battlefield({ label }: { label: string }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = holder.current;
    const surface = canvas.current;
    if (!box || !surface) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: surface, antialias: true });
    } catch {
      box.dataset.failed = "true";
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, 320, 620);
    const camera = new THREE.PerspectiveCamera(45, 16 / 10, 1, 2000);
    camera.position.set(0, 175, 200);
    const controls = new OrbitControls(camera, surface);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.minDistance = 40;
    controls.maxDistance = 520;

    scene.add(new THREE.HemisphereLight("#cfe3ff", "#28301f", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.8);
    sun.position.set(-120, 220, 90);
    scene.add(sun);

    const groundMaterial = new THREE.MeshStandardMaterial({ color: GROUND, roughness: 1 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(FIELD, FIELD), groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    const grid = new THREE.GridHelper(FIELD, 20, "#3b4a3f", "#323e35");
    grid.position.y = 0.02;
    scene.add(grid);

    // what changes with the map / the battle
    const mapGroup = new THREE.Group();
    const unitGroup = new THREE.Group();
    scene.add(mapGroup, unitGroup);
    let zoneDiscs: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>[] = [];
    let marks: UnitMark[] = [];
    let shownWorld: World | null = null;
    let shownMap = -1;

    // shots: one set of line segments, coloured by side and faded by age (towards the sky)
    const shotPositions = new Float32Array(MAX_SHOTS * 6);
    const shotColors = new Float32Array(MAX_SHOTS * 6);
    const shotGeometry = new THREE.BufferGeometry();
    shotGeometry.setAttribute("position", new THREE.BufferAttribute(shotPositions, 3));
    shotGeometry.setAttribute("color", new THREE.BufferAttribute(shotColors, 3));
    const shotLines = new THREE.LineSegments(shotGeometry, new THREE.LineBasicMaterial({ vertexColors: true }));
    shotLines.frustumCulled = false;
    scene.add(shotLines);
    const blasts = Array.from({ length: MAX_BLASTS }, () => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: "#ffb347", transparent: true, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.visible = false;
      scene.add(ring);
      return ring;
    });
    // the unit whose network is shown
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 5.2, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#f5c542", side: THREE.DoubleSide, depthWrite: false }),
    );
    marker.visible = false;
    scene.add(marker);
    // its way to where its order sends it, as the simulator finds it
    const PATH_POINTS = 128;
    const pathPositions = new Float32Array(PATH_POINTS * 3);
    const pathGeometry = new THREE.BufferGeometry();
    pathGeometry.setAttribute("position", new THREE.BufferAttribute(pathPositions, 3));
    const pathLine = new THREE.Line(pathGeometry, new THREE.LineBasicMaterial({ color: "#f5c542", transparent: true, opacity: 0.8 }));
    pathLine.frustumCulled = false;
    pathLine.visible = false;
    scene.add(pathLine);
    const sideColors: Record<Side, THREE.Color> = { blue: new THREE.Color(SIDE_COLOR.blue), red: new THREE.Color(SIDE_COLOR.red) };
    const sky = new THREE.Color(SKY);

    function buildMap(world: World) {
      disposeTree(mapGroup);
      mapGroup.clear();
      for (const building of world.map.buildings) {
        const width = building.x1 - building.x0;
        const depth = building.z1 - building.z0;
        const block = new THREE.Mesh(new THREE.BoxGeometry(width, building.height, depth), new THREE.MeshStandardMaterial({ color: "#8b9098", roughness: 0.9 }));
        block.position.set(sx(building.x0 + width / 2), building.height / 2, sz(building.z0 + depth / 2));
        mapGroup.add(block);
      }
      zoneDiscs = world.zones.map((zone) => {
        const disc = new THREE.Mesh(
          new THREE.CylinderGeometry(zone.r, zone.r, 0.3, 48),
          new THREE.MeshStandardMaterial({ color: NEUTRAL, transparent: true, opacity: 0.55, depthWrite: false }),
        );
        disc.position.set(sx(zone.x), 0.15, sz(zone.z));
        mapGroup.add(disc);
        const edge = new THREE.Mesh(new THREE.TorusGeometry(zone.r, 0.25, 6, 64).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#d9d7cc" }));
        edge.position.set(sx(zone.x), 0.3, sz(zone.z));
        mapGroup.add(edge);
        return disc;
      });
      shownMap = world.map.seed;
    }

    function buildUnits(world: World) {
      disposeTree(unitGroup);
      unitGroup.clear();
      marks = world.units.map((unit) => {
        const group = new THREE.Group();
        // bigger than life (a tank is 6.5 m on a 200 m field): legible from above
        group.scale.setScalar(UNIT_SCALE);
        const body = new THREE.Mesh(unitGeometry(unit.kind), new THREE.MeshStandardMaterial({ color: SIDE_COLOR[unit.side], roughness: 0.6 }));
        group.add(body);
        if (unit.kind === "artillery") {
          const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 5).translate(0, 1.6, 2), body.material);
          group.add(barrel);
        }
        let sight: THREE.Mesh | null = null;
        if (unit.side === "blue") {
          // what it sees, lit on the darkened ground (in the group's scale: undone)
          sight = new THREE.Mesh(
            new THREE.CircleGeometry(STATS[unit.kind].sight / UNIT_SCALE, 48).rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({ color: "#3e5a46", transparent: true, opacity: 0.28, depthWrite: false }),
          );
          sight.position.y = 0.03 / UNIT_SCALE;
          sight.visible = false;
          group.add(sight);
        }
        let shadow: THREE.Mesh | null = null;
        if (STATS[unit.kind].air) {
          body.position.y = FLIGHT_HEIGHT / UNIT_SCALE;
          shadow = new THREE.Mesh(new THREE.CircleGeometry(2.2, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.35, depthWrite: false }));
          shadow.position.y = 0.05;
          group.add(shadow);
        }
        unitGroup.add(group);
        return { unit, group, body, shadow, sight };
      });
      shownWorld = world;
    }

    function draw() {
      const world = liteWatchWorld();
      if (!world) return;
      if (world.map.seed !== shownMap || world !== shownWorld) buildMap(world);
      if (world !== shownWorld) buildUnits(world);
      const alpha = liteWatchAlpha();
      const fogged = world.fog && $lite.getValue().watch.blueView;
      groundMaterial.color.set(fogged ? FOG_GROUND : GROUND);

      world.zones.forEach((zone, index) => {
        const disc = zoneDiscs[index];
        if (!disc) return;
        const towards = zone.progress >= 0 ? sideColors.blue : sideColors.red;
        disc.material.color.copy(NEUTRAL).lerp(towards, Math.min(1, Math.abs(zone.progress)));
        disc.material.opacity = zone.owner ? 0.75 : 0.5;
      });

      for (const { unit, group, body, shadow, sight } of marks) {
        // under the fog view, a red unit blue doesn't see isn't drawn (its wreck is, once seen dead: wrecks stay)
        group.visible = unit.aboard < 0 && (!fogged || unit.side === "blue" || !unit.alive || world.seen.blue[unit.id] === 1);
        if (sight) sight.visible = fogged && unit.alive;
        const x = unit.alive ? unit.px + (unit.x - unit.px) * alpha : unit.x;
        const z = unit.alive ? unit.pz + (unit.z - unit.pz) * alpha : unit.z;
        group.position.set(sx(x), 0, sz(z));
        if (Math.hypot(unit.mx, unit.mz) > 0.05 && unit.alive) group.rotation.y = Math.atan2(unit.mx, -unit.mz);
        if (!unit.alive) {
          body.material.color.copy(WRECK);
          body.scale.set(1, 0.35, 1);
          if (STATS[unit.kind].air) body.position.y = 0.5;
          if (shadow) shadow.visible = false;
        } else {
          // fades towards the wreck's grey as it's hurt
          body.material.color.set(SIDE_COLOR[unit.side]).lerp(WRECK, 0.6 * (1 - unit.hp / STATS[unit.kind].hp));
        }
      }

      const selected = $lite.getValue().selected;
      const chosen = marks.find(({ unit }) => unit.side === "blue" && unit.slot === selected);
      marker.visible = Boolean(chosen?.unit.alive);
      if (chosen) marker.position.set(chosen.group.position.x, chosen.unit.aboard >= 0 ? 3.2 : 0.35, chosen.group.position.z);
      pathLine.visible = Boolean(chosen?.unit.alive && chosen.unit.aboard < 0);
      if (chosen && pathLine.visible) {
        const goal = goalOf(world, chosen.unit);
        const air = STATS[chosen.unit.kind].air;
        const points = air ? [[chosen.unit.x, chosen.unit.z], [goal.x, goal.z]] : pathTo(world.map, world.nav, chosen.unit.x, chosen.unit.z, goal.x, goal.z, PATH_POINTS - 2);
        const count = Math.min(points.length, PATH_POINTS);
        for (let i = 0; i < count; i += 1) pathPositions.set([sx(points[i]![0]!), air ? FLIGHT_HEIGHT : 0.6, sz(points[i]![1]!)], i * 3);
        pathGeometry.attributes.position!.needsUpdate = true;
        pathGeometry.setDrawRange(0, count);
      }

      let lines = 0;
      let rings = 0;
      for (const { shot, age } of liteWatchShots()) {
        // a red shot blue doesn't see the shooter of: only its blast shows
        const unseen = fogged && shot.side === "red" && world.seen.blue[shot.shooter] !== 1;
        const color = new THREE.Color().copy(sideColors[shot.side]).lerp(sky, age);
        if (lines < MAX_SHOTS && !unseen) {
          const o = lines * 6;
          shotPositions.set([sx(shot.fromX), shot.fromAir ? FLIGHT_HEIGHT : 1.5, sz(shot.fromZ), sx(shot.toX), shot.toAir ? FLIGHT_HEIGHT : 0.8, sz(shot.toZ)], o);
          shotColors.set([color.r, color.g, color.b, color.r, color.g, color.b], o);
          lines += 1;
        }
        if (shot.splash > 0 && rings < MAX_BLASTS) {
          const ring = blasts[rings]!;
          ring.visible = true;
          ring.position.set(sx(shot.toX), 0.4, sz(shot.toZ));
          ring.scale.setScalar(shot.splash * (0.3 + 0.7 * age));
          ring.material.opacity = 1 - age;
          rings += 1;
        }
      }
      shotGeometry.setDrawRange(0, lines * 2);
      shotGeometry.attributes.position!.needsUpdate = true;
      shotGeometry.attributes.color!.needsUpdate = true;
      for (let index = rings; index < MAX_BLASTS; index += 1) blasts[index]!.visible = false;
    }

    const resize = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    resize();

    // a click (not a drag) on one of blue's units shows its network
    const raycaster = new THREE.Raycaster();
    let downAt: [number, number] | null = null;
    const onDown = (event: PointerEvent) => {
      downAt = [event.clientX, event.clientY];
    };
    const onUp = (event: PointerEvent) => {
      if (!downAt || Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]) > 5) return;
      const rect = surface.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
      const blue = marks.filter(({ unit, group }) => unit.side === "blue" && unit.alive && group.visible);
      const hit = raycaster.intersectObjects(blue.map(({ group }) => group), true)[0];
      const mark = hit && blue.find(({ group }) => group === hit.object.parent || group === hit.object);
      if (mark) selectLiteUnit(mark.unit.slot);
    };
    surface.addEventListener("pointerdown", onDown);
    surface.addEventListener("pointerup", onUp);

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      advanceLiteWatch((now - last) / 1000);
      last = now;
      draw();
      controls.update();
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener("pointerdown", onDown);
      surface.removeEventListener("pointerup", onUp);
      observer.disconnect();
      controls.dispose();
      disposeTree(scene);
      renderer.dispose();
    };
  }, []);

  return (
    <div ref={holder} className="group relative aspect-[16/10] w-full overflow-hidden rounded-lg bg-[#0d1418]">
      <canvas ref={canvas} role="img" aria-label={label} className="block size-full touch-none" />
      <p className="absolute inset-0 hidden items-center justify-center p-4 text-center text-sm text-muted-foreground group-data-[failed=true]:flex">
        This browser can&apos;t draw 3D (WebGL is off): the training still runs.
      </p>
    </div>
  );
}

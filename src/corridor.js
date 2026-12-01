/**
 * The guest floor: one corridor, ten doors a side, and the room behind
 * whichever door you open.
 *
 * Looking down the corridor the city is on the left and the sea on the right,
 * which is also how the building sits on the coast.
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PALETTE } from './config.js';
import { walnut, plaster, chevronCarpet, travertine, numberPlate, seascapeArt } from './textures.js';
import { Room } from './room.js';
import { makeSkyView, syncSkyView } from './skyview.js';
import { Timeline, ease, damp, clamp, lerp, smoothstep } from './anim.js';

const PITCH = 3.6;            // door spacing
const DOORS = 10;             // per side
const HALF_W = 1.2;           // clear half width of the corridor
const NICHE_D = 0.22;         // how deep each door sits into the wall
const WALL_X = HALF_W + NICHE_D;
const NICHE_W = 1.16;
const NICHE_H = 2.32;
const CEIL = 2.8;
const FIRST_Z = -2.2;
const FAR_Z = FIRST_Z - (DOORS - 1) * PITCH - 3.6;   // -38.2
const NEAR_Z = 3.4;
const Z_START = 1.6;
const Z_END = FIRST_Z - (DOORS - 1) * PITCH + 1.4;   // just short of the last door
const EYE = 1.6;

/** Shared "filter" look: a translucent fill with a firmer edge. */
function filterMaterial(color, fill, border) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 1 },
      uAspect: { value: 0.5 },
      uTint: { value: new THREE.Color(color) },
      uFill: { value: fill },
      uBorder: { value: border },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv2;
      void main() { vUv2 = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity; uniform float uAspect; uniform vec3 uTint;
      uniform float uFill; uniform float uBorder;
      varying vec2 vUv2;
      void main() {
        vec2 d = min(vUv2, 1.0 - vUv2);
        float edge = min(d.x * uAspect, d.y);
        float border = 1.0 - smoothstep(0.016, 0.036, edge);
        float inner  = 1.0 - smoothstep(0.036, 0.1, edge);
        float a = (uFill + border * uBorder + inner * uBorder * 0.14) * uOpacity;
        gl_FragColor = vec4(uTint, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export class Corridor {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 1, 0.05, 400);
    this.timeline = new Timeline();

    this.cam = { x: 0, y: EYE, z: Z_START, yaw: 0, pitch: 0 };
    this.progress = 0;
    this.targetProgress = 0;
    this.hoveredRoom = null;
    this.currentRoom = null;
    this.floor = null;
    this.sky = null;
    this.raycaster = new THREE.Raycaster();
    this.busy = false;

    this._environment();
    this._materials();
    this._shell();
    this._doors();
    this._endWindow();
    this._lights();

    this.room = new Room();
    this.scene.add(this.room.group);
  }

  /* ---------------- setup ---------------- */

  _environment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = env.texture;
    this.scene.environmentIntensity = 0.3;
    pmrem.dispose();
  }

  _materials() {
    const carpet = chevronCarpet({ repeat: [2, 14] });
    const wal = walnut({ repeat: [1, 6] });
    const pl = plaster({ tint: [224, 214, 198], repeat: [1, 8], weave: 0.5 });
    const trav = travertine({ repeat: [2, 2] });

    this.mCarpet = new THREE.MeshStandardMaterial({
      map: carpet.map, normalMap: carpet.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.99, color: 0xffffff,
    });
    this.mWainscot = new THREE.MeshStandardMaterial({
      map: wal.map, normalMap: wal.normalMap, normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.4, metalness: 0, color: 0xffffff,
    });
    this.mWall = new THREE.MeshStandardMaterial({
      map: pl.map, normalMap: pl.normalMap, normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.94, color: 0xffffff,
    });
    this.mCeil = new THREE.MeshStandardMaterial({ color: 0xe8e1d5, roughness: 0.96 });
    this.mBrass = new THREE.MeshStandardMaterial({
      color: PALETTE.brass, roughness: 0.26, metalness: 0.95,
    });
    this.mDoor = new THREE.MeshStandardMaterial({
      map: walnut({ seed: 23, repeat: [1, 2] }).map, roughness: 0.34, metalness: 0.02, color: 0xffffff,
    });
    this.mDoorDim = this.mDoor.clone();
    this.mDoorDim.color = new THREE.Color(0x6a6a6e);
    this.mStone = new THREE.MeshStandardMaterial({ map: trav.map, roughness: 0.6, color: 0xffffff });
    this.mCove = new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.coveWarm), fog: false });
    this.mSconce = new THREE.MeshStandardMaterial({
      color: 0xf0e3cc, roughness: 0.8,
      emissive: new THREE.Color(PALETTE.lampWarm), emissiveIntensity: 1.4,
    });
    this.mSconceOff = new THREE.MeshStandardMaterial({ color: 0x55534e, roughness: 0.85 });
  }

  /** z of door i (0 = nearest the lift lobby). */
  static doorZ(i) { return FIRST_Z - i * PITCH; }

  _shell() {
    const L = NEAR_Z - FAR_Z;
    const midZ = (NEAR_Z + FAR_Z) / 2;

    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2, L), this.mCarpet);
    carpet.rotation.x = -Math.PI / 2;
    carpet.position.set(0, 0, midZ);
    carpet.receiveShadow = true;
    this.scene.add(carpet);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(WALL_X * 2, L), this.mCeil);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, CEIL, midZ);
    this.scene.add(ceiling);

    // Coffer: a dropped centre panel with a warm cove washing the ceiling.
    const coffer = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.1, L), this.mCeil);
    coffer.position.set(0, CEIL - 0.12, midZ);
    this.scene.add(coffer);
    for (const sx of [-1, 1]) {
      const cove = new THREE.Mesh(new THREE.PlaneGeometry(0.3, L - 0.4), this.mCove);
      cove.rotation.x = Math.PI / 2;
      cove.position.set(sx * 0.82, CEIL - 0.015, midZ);
      this.scene.add(cove);
    }

    // Wall runs: solid piers between the door openings, so each door sits in a
    // real recess instead of disappearing behind a continuous plane.
    const openings = [];
    for (let i = 0; i < DOORS; i++) {
      const z = Corridor.doorZ(i);
      openings.push([z - NICHE_W / 2 - 0.05, z + NICHE_W / 2 + 0.05]);
    }
    openings.sort((a, b) => a[0] - b[0]);

    const runs = [];
    let cursor = FAR_Z;
    for (const [a, b] of openings) {
      if (a > cursor) runs.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < NEAR_Z) runs.push([cursor, NEAR_Z]);

    for (const sx of [-1, 1]) {
      for (const [a, b] of runs) this._wallRun(sx, a, b, 0, CEIL);
      // Headers over each opening.
      for (const [a, b] of openings) this._wallRun(sx, a, b, NICHE_H, CEIL, true);
    }

    // Lift lobby behind the camera.
    const nearWall = new THREE.Mesh(new THREE.PlaneGeometry(WALL_X * 2, CEIL), this.mStone);
    nearWall.rotation.y = Math.PI;
    nearWall.position.set(0, CEIL / 2, NEAR_Z);
    this.scene.add(nearWall);

    const console_ = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.76, 0.38), this.mWainscot);
    console_.position.set(0, 0.38, NEAR_Z - 0.21);
    this.scene.add(console_);
    const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.07, 0.3, 12), this.mBrass);
    vase.position.set(0, 0.91, NEAR_Z - 0.21);
    this.scene.add(vase);
  }

  /** One stretch of wall: plaster above, walnut wainscot below, brass reveal. */
  _wallRun(sx, z0, z1, y0, y1, headerOnly = false) {
    const len = z1 - z0;
    if (len <= 0.001) return;
    const zc = (z0 + z1) / 2;
    const h = y1 - y0;

    const pier = new THREE.Mesh(new THREE.BoxGeometry(NICHE_D, h, len), this.mWall);
    pier.position.set(sx * (HALF_W + NICHE_D / 2), y0 + h / 2, zc);
    pier.receiveShadow = true;
    this.scene.add(pier);

    const face = new THREE.Mesh(new THREE.PlaneGeometry(len, h), this.mWall);
    face.rotation.y = sx * Math.PI / 2;
    face.position.set(sx * (HALF_W - 0.001), y0 + h / 2, zc);
    face.receiveShadow = true;
    this.scene.add(face);

    if (headerOnly) return;

    const wainscot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.0, len), this.mWainscot);
    wainscot.position.set(sx * (HALF_W - 0.025), 0.55, zc);
    wainscot.receiveShadow = true;
    this.scene.add(wainscot);

    const reveal = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.02, len), this.mBrass);
    reveal.position.set(sx * (HALF_W - 0.04), 1.06, zc);
    this.scene.add(reveal);

    const skirting = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.1, len), this.mWainscot);
    skirting.position.set(sx * (HALF_W - 0.032), 0.05, zc);
    this.scene.add(skirting);
  }

  _doors() {
    this.doorSlots = [];

    const leafGeo = new THREE.BoxGeometry(0.055, NICHE_H - 0.08, 1.0);
    const jambGeo = new THREE.BoxGeometry(NICHE_D, NICHE_H + 0.06, 0.06);
    const headGeo = new THREE.BoxGeometry(NICHE_D, 0.06, NICHE_W);
    const faceGeo = new THREE.PlaneGeometry(NICHE_W, NICHE_H);
    const plateGeo = new THREE.PlaneGeometry(0.16, 0.08);
    const sconceGeo = new THREE.BoxGeometry(0.045, 0.44, 0.07);
    const leverGeo = new THREE.BoxGeometry(0.1, 0.026, 0.026);
    const roseGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.018, 12);

    for (let side = 0; side < 2; side++) {
      const sx = side === 0 ? 1 : -1;          // +1 = ocean (screen right)
      for (let i = 0; i < DOORS; i++) {
        const z = Corridor.doorZ(i);
        const g = new THREE.Group();
        g.position.set(sx * HALF_W, 0, z);
        g.rotation.y = sx > 0 ? 0 : Math.PI;
        // Local +x now points into the wall on both sides.

        for (const dz of [-1, 1]) {
          const jamb = new THREE.Mesh(jambGeo, this.mWainscot);
          jamb.position.set(NICHE_D / 2, NICHE_H / 2, dz * (NICHE_W / 2 + 0.03));
          g.add(jamb);
        }
        const head = new THREE.Mesh(headGeo, this.mWainscot);
        head.position.set(NICHE_D / 2, NICHE_H + 0.03, 0);
        g.add(head);

        // What you see behind a closed door. Hidden while this room is open,
        // where the room's own wall takes over.
        const back = new THREE.Mesh(faceGeo, this.mStone);
        back.rotation.y = -Math.PI / 2;
        back.position.set(NICHE_D, NICHE_H / 2, 0);
        g.add(back);

        // Hinged leaf: hinge at -z, swinging into the room.
        const pivot = new THREE.Group();
        pivot.position.set(NICHE_D - 0.05, 0, -0.5);
        const leaf = new THREE.Mesh(leafGeo, this.mDoor);
        leaf.position.set(0, (NICHE_H - 0.08) / 2 + 0.03, 0.5);
        leaf.castShadow = true;
        pivot.add(leaf);

        const lever = new THREE.Mesh(leverGeo, this.mBrass);
        lever.position.set(-0.065, 1.02, 0.88);
        pivot.add(lever);
        const rose = new THREE.Mesh(roseGeo, this.mBrass);
        rose.rotation.z = Math.PI / 2;
        rose.position.set(-0.032, 1.02, 0.88);
        pivot.add(rose);
        g.add(pivot);

        // Sconce doubling as the room number, on the pier beside the opening.
        const sconce = new THREE.Mesh(sconceGeo, this.mSconce);
        sconce.position.set(-0.03, 1.56, NICHE_W / 2 + 0.22);
        g.add(sconce);

        const plate = new THREE.Mesh(plateGeo, new THREE.MeshStandardMaterial({
          map: numberPlate('000'), roughness: 0.3, metalness: 0.85,
        }));
        plate.rotation.y = -Math.PI / 2;
        plate.position.set(-0.012, 1.56, NICHE_W / 2 + 0.42);
        g.add(plate);

        // Filters, in the plane of the opening.
        const dim = new THREE.Mesh(faceGeo, filterMaterial(0x16181c, 0.66, 0.2));
        dim.material.uniforms.uAspect.value = NICHE_W / NICHE_H;
        dim.rotation.y = -Math.PI / 2;
        dim.position.set(0.004, NICHE_H / 2, 0);
        dim.renderOrder = 5;
        g.add(dim);

        const glow = new THREE.Mesh(faceGeo, filterMaterial(0xfff3e2, 0.11, 0.62));
        glow.material.uniforms.uAspect.value = NICHE_W / NICHE_H;
        glow.material.uniforms.uOpacity.value = 0;
        glow.rotation.y = -Math.PI / 2;
        glow.position.set(-0.008, NICHE_H / 2, 0);
        glow.renderOrder = 6;
        g.add(glow);

        const picker = new THREE.Mesh(faceGeo, new THREE.MeshBasicMaterial({
          transparent: true, opacity: 0, depthWrite: false, colorWrite: false,
        }));
        picker.rotation.y = -Math.PI / 2;
        picker.position.set(-0.02, NICHE_H / 2, 0);
        g.add(picker);

        this.scene.add(g);
        this.doorSlots.push({
          group: g, pivot, leaf, dim, glow, picker, plate, sconce, back,
          side, index: i, z, sx, room: null, open: 0, hover: 0,
        });
      }
    }

    // Art on the piers between every other pair of doors.
    const artMat = new THREE.MeshStandardMaterial({ map: seascapeArt(5), roughness: 0.86 });
    for (let i = 0; i < DOORS - 1; i += 2) {
      for (const sx of [-1, 1]) {
        const z = Corridor.doorZ(i) - PITCH / 2;
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.7, 0.5), this.mBrass);
        frame.position.set(sx * (HALF_W - 0.045), 1.62, z);
        this.scene.add(frame);
        const art = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.64), artMat);
        art.rotation.y = -sx * Math.PI / 2;
        art.position.set(sx * (HALF_W - 0.062), 1.62, z);
        this.scene.add(art);
      }
    }
  }

  _endWindow() {
    const view = makeSkyView();
    this.viewUniforms = view.uniforms;
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(34, 22), view.material);
    backdrop.position.set(0, 1.5, FAR_Z - 11);
    backdrop.renderOrder = -1;
    this.scene.add(backdrop);

    // Reveal: a full-height window closing the corridor.
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.4, metalness: 0.5 });
    const head = new THREE.Mesh(new THREE.BoxGeometry(WALL_X * 2, 0.4, 0.12), frameMat);
    head.position.set(0, CEIL - 0.2, FAR_Z);
    this.scene.add(head);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(WALL_X * 2, 0.3, 0.3), this.mStone);
    sill.position.set(0, 0.15, FAR_Z);
    this.scene.add(sill);
    const mul = new THREE.Mesh(new THREE.BoxGeometry(0.08, CEIL, 0.1), frameMat);
    mul.position.set(0, CEIL / 2, FAR_Z);
    this.scene.add(mul);
    for (const sx of [-1, 1]) {
      const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.14, CEIL, 0.14), frameMat);
      jamb.position.set(sx * (WALL_X - 0.07), CEIL / 2, FAR_Z);
      this.scene.add(jamb);
    }
  }

  _lights() {
    this.ambient = new THREE.AmbientLight(0xffe9cf, 0.22);
    this.scene.add(this.ambient);

    this.coveLights = [];
    const span = NEAR_Z - FAR_Z;
    for (let i = 0; i < 6; i++) {
      const z = FAR_Z + 1.5 + (span - 3) * (i / 5);
      const l = new THREE.PointLight(PALETTE.coveWarm, 5.5, 12, 2);
      l.position.set(0, CEIL - 0.2, z);
      this.scene.add(l);
      this.coveLights.push(l);
    }

    this.dayLight = new THREE.DirectionalLight(0xffffff, 0);
    this.dayLight.position.set(0, 2.2, FAR_Z - 8);
    this.dayTarget = new THREE.Object3D();
    this.dayTarget.position.set(0, 1.2, FAR_Z + 12);
    this.dayLight.target = this.dayTarget;
    this.scene.add(this.dayLight, this.dayTarget);
  }

  /* ---------------- stage control ---------------- */

  setSkyState(sky) { this.sky = sky; }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Dress the corridor for one floor's inventory. */
  enter(floor, rooms, nights) {
    this.floor = floor;
    this.nights = nights;
    this.timeline.clear();
    this.busy = false;
    this.currentRoom = null;
    this.room.hide();
    this.progress = 0;
    this.targetProgress = 0;
    this.cam = { x: 0, y: EYE, z: Z_START, yaw: 0, pitch: 0 };

    const ocean = rooms.filter((r) => r.ocean).sort((a, b) => a.number - b.number);
    const city = rooms.filter((r) => !r.ocean).sort((a, b) => a.number - b.number);

    for (const slot of this.doorSlots) {
      const room = (slot.side === 0 ? ocean : city)[slot.index] || null;
      slot.room = room;
      slot.open = 0;
      slot.hover = 0;
      slot.pivot.rotation.y = 0;
      slot.back.visible = true;

      const bookable = !!room?.available;
      slot.leaf.material = bookable ? this.mDoor : this.mDoorDim;
      slot.dim.visible = !bookable;
      slot.glow.material.uniforms.uOpacity.value = 0;
      slot.sconce.material = bookable ? this.mSconce : this.mSconceOff;
      slot.plate.material.map = numberPlate(room ? String(room.number) : '—');
      slot.plate.material.needsUpdate = true;
    }
  }

  leave() {
    this.timeline.clear();
    this.busy = false;
    this.hoveredRoom = null;
    this.currentRoom = null;
    this.room.hide();
    for (const slot of this.doorSlots) {
      slot.pivot.rotation.y = 0;
      slot.open = 0;
      slot.back.visible = true;
    }
  }

  scrollBy(delta) {
    if (this.busy) return;
    this.targetProgress = clamp(this.targetProgress + delta * 0.00038, 0, 1);
  }

  /* ---------------- entering a room ---------------- */

  enterRoom(room, done) {
    const slot = this.doorSlots.find((s) => s.room === room);
    if (!slot) return;
    this.busy = true;
    this.currentRoom = room;
    this.hoveredRoom = null;
    slot.glow.material.uniforms.uOpacity.value = 0;

    this.room.configure(room);
    slot.back.visible = false;
    const sx = slot.sx;
    this.room.group.position.set(sx * WALL_X, 0, slot.z);
    this.room.group.rotation.y = sx > 0 ? 0 : Math.PI;

    const pose = this.room.restingPose();
    // Rotating +yaw about Y turns the camera towards -X, so facing the ocean
    // side (+X) is a negative yaw.
    const approach = { x: sx * 0.34, y: EYE, z: slot.z, yaw: sx > 0 ? -Math.PI / 2 : Math.PI / 2, pitch: 0 };
    // pose.turn swings the view off the room's axis towards the bed; the sign
    // works out the same on both sides because the room itself is mirrored.
    const inside = {
      x: sx * (WALL_X + pose.x),
      y: pose.y,
      z: slot.z + (sx > 0 ? pose.z : -pose.z),
      yaw: approach.yaw + (pose.turn || 0),
      pitch: pose.pitch,
    };
    const from = { ...this.cam };

    this.timeline.clear();
    this.timeline
      .add(1.05, (t) => {
        this.cam.x = lerp(from.x, approach.x, t);
        this.cam.y = lerp(from.y, approach.y, t);
        this.cam.z = lerp(from.z, approach.z, t);
        this.cam.yaw = lerp(from.yaw, approach.yaw, t);
      }, ease.inOutCubic)
      .add(0.9, (t) => { slot.open = t; }, ease.outCubic)
      .add(1.75, (t) => {
        this.cam.x = lerp(approach.x, inside.x, t);
        this.cam.y = lerp(approach.y, inside.y, t);
        this.cam.z = lerp(approach.z, inside.z, t);
        this.cam.yaw = lerp(approach.yaw, inside.yaw, t);
        this.cam.pitch = lerp(0, inside.pitch, t);
      }, ease.inOutCubic, () => {
        this.busy = false;
        this.activeSlot = slot;
        done?.();
      });
  }

  exitRoom(done) {
    const slot = this.activeSlot;
    if (!slot) { done?.(); return; }
    this.busy = true;
    const from = { ...this.cam };
    const approach = { x: slot.sx * 0.34, y: EYE, z: slot.z, yaw: slot.sx > 0 ? -Math.PI / 2 : Math.PI / 2 };
    const corridorPose = { x: 0, y: EYE, z: this._zFor(this.progress), yaw: 0 };

    this.timeline.clear();
    this.timeline
      .add(1.5, (t) => {
        this.cam.x = lerp(from.x, approach.x, t);
        this.cam.y = lerp(from.y, approach.y, t);
        this.cam.z = lerp(from.z, approach.z, t);
        this.cam.yaw = lerp(from.yaw, approach.yaw, t);
        this.cam.pitch = lerp(from.pitch, 0, t);
      }, ease.inOutCubic)
      .add(0.75, (t) => { slot.open = 1 - t; }, ease.inOutCubic, () => {
        this.room.hide();
        slot.back.visible = true;
      })
      .add(0.95, (t) => {
        this.cam.x = lerp(approach.x, corridorPose.x, t);
        this.cam.z = lerp(approach.z, corridorPose.z, t);
        this.cam.yaw = lerp(approach.yaw, corridorPose.yaw, t);
      }, ease.inOutCubic, () => {
        this.busy = false;
        this.currentRoom = null;
        this.activeSlot = null;
        done?.();
      });
  }

  _zFor(p) { return lerp(Z_START, Z_END, p); }

  /* ---------------- frame ---------------- */

  update(dt, stage, pointer, pointerPx, ui) {
    const active = stage === 'corridor' || stage === 'entering' || stage === 'room' || stage === 'leaving';
    if (!active) return;

    this.timeline.update(dt);

    if (stage === 'corridor' && !this.busy) {
      this.progress = damp(this.progress, this.targetProgress, 5.5, dt);
      this.cam.z = this._zFor(this.progress);
      this.cam.x = damp(this.cam.x, 0, 6, dt);
      this.cam.y = damp(this.cam.y, EYE, 6, dt);
      this.cam.yaw = damp(this.cam.yaw, 0, 6, dt);
      this.cam.pitch = damp(this.cam.pitch, 0, 6, dt);
    }

    // A barely-there head sway so the corridor is never dead still.
    this._sway = (this._sway || 0) + dt;
    const swayY = this.busy ? 0 : Math.sin(this._sway * 0.7) * 0.008;
    this.camera.position.set(this.cam.x, this.cam.y + swayY, this.cam.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.cam.pitch, this.cam.yaw, 0);

    for (const slot of this.doorSlots) {
      slot.pivot.rotation.y = slot.open * 1.62;
      const target = slot.hover;
      const u = slot.glow.material.uniforms.uOpacity;
      u.value = damp(u.value, target, 9, dt);
    }

    if (stage === 'corridor' && !this.busy) {
      this._hover(pointer, pointerPx, ui);
    } else {
      ui?.showRoomTip(null);
      document.body.style.cursor = 'default';
    }

    if (this.sky) {
      syncSkyView(this.viewUniforms, this.sky, dt, { facingEast: true, horizonY: 0.5 });
      const day = this.sky.dayFactor;
      this.dayLight.color.copy(this.sky.sunColor);
      // An interior lit by its own fittings looks the same at noon and at
      // midnight. The exterior's compensation deliberately under-corrects so
      // lamps glow brighter after dark; borrowed here it made the corridor
      // more than twice as bright at night as at noon. Correct fully instead.
      const k = 0.5 / Math.max(this.sky.exposure ?? 0.5, 0.05);
      // Set directly: exposure is already smoothed, and easing from the
      // constructor values flashed the corridor bright for a second on entry.
      this.dayLight.intensity = (0.15 + day * 0.6) * k;
      for (const l of this.coveLights) l.intensity = 2.6 * k;
      this.ambient.intensity = 0.2 * k;
      this.scene.environmentIntensity = 0.22 * k;
      this.mSconce.emissiveIntensity = 0.7 * k;
      // The cove strip is unlit material and takes exposure directly.
      this.mCove.color.set(PALETTE.coveWarm).multiplyScalar(Math.min(1, k * 0.85));
      this.room.update(dt, this.sky);
    }
  }

  _hover(pointer, pointerPx, ui) {
    this.raycaster.setFromCamera(pointer, this.camera);
    const pickers = this.doorSlots.filter((s) => s.room?.available).map((s) => s.picker);
    const hits = this.raycaster.intersectObjects(pickers, false);
    let found = null;
    if (hits.length) {
      const slot = this.doorSlots.find((s) => s.picker === hits[0].object);
      if (slot && hits[0].distance < 26) found = slot;
    }
    for (const s of this.doorSlots) s.hover = s === found ? 1 : 0;
    this.hoveredRoom = found?.room ?? null;
    if (ui) {
      if (found) {
        ui.showRoomTip(found.room,
          clamp(pointerPx.x + 18, 8, window.innerWidth - 200),
          clamp(pointerPx.y - 56, 8, window.innerHeight - 110));
      } else {
        ui.showRoomTip(null);
      }
    }
    document.body.style.cursor = found ? 'pointer' : 'default';
  }
}

/**
 * A guest room, built behind whichever door the guest opens.
 *
 * Finishes follow the warm-neutral direction the research converged on:
 * cream plaster, walnut tambour, bouclé and linen, honed travertine, brass,
 * and 2700-3000K light from lamps and a concealed headboard cove.
 *
 * Local space: x = 0 at the door wall, running to +x at the window;
 * z = -width/2 .. +width/2; y = 0 at the floor.
 */

import * as THREE from 'three';
import { PALETTE } from './config.js';
import { walnut, plaster, travertine, boucle, roomRug, seascapeArt, cityBackdrop, cityLights } from './textures.js';
import { clamp, lerp, damp, smoothstep } from './anim.js';
import { makeSkyView, syncSkyView } from './skyview.js';

const CEIL = 2.95;

export class Room {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.lamps = [];
    this.current = null;
    this._build();
  }

  _build() {
    const g = this.group;

    /* --- materials --- */
    const wal = walnut({ repeat: [1, 1] });
    const walLight = walnut({ seed: 19, light: true, repeat: [1, 2] });
    const pl = plaster({ tint: [226, 217, 203], repeat: [2, 1] });
    const trav = travertine({ repeat: [2, 2] });
    const bou = boucle({ repeat: [2, 2] });
    const rug = roomRug({ repeat: [2, 2] });

    this.mWall = new THREE.MeshStandardMaterial({
      map: pl.map, normalMap: pl.normalMap, normalScale: new THREE.Vector2(0.4, 0.4),
      color: 0xffffff, roughness: 0.93,
    });
    this.mCeil = new THREE.MeshStandardMaterial({ color: 0xece6db, roughness: 0.96 });
    this.mCarpet = new THREE.MeshStandardMaterial({
      map: rug.map, color: 0xffffff, roughness: 0.99,
    });
    this.mStone = new THREE.MeshStandardMaterial({
      map: trav.map, color: 0xffffff, roughness: 0.55, metalness: 0,
    });
    this.mWalnut = new THREE.MeshStandardMaterial({
      map: wal.map, normalMap: wal.normalMap, normalScale: new THREE.Vector2(0.5, 0.5),
      color: 0xffffff, roughness: 0.42, metalness: 0.0,
    });
    this.mWalnutLight = new THREE.MeshStandardMaterial({
      map: walLight.map, normalMap: walLight.normalMap, color: 0xffffff, roughness: 0.48,
    });
    this.mBrass = new THREE.MeshStandardMaterial({
      color: PALETTE.brass, roughness: 0.27, metalness: 0.95,
    });
    this.mLinen = new THREE.MeshStandardMaterial({
      map: bou.map, normalMap: bou.normalMap, color: 0xf3efe6, roughness: 0.95,
    });
    this.mBoucle = new THREE.MeshStandardMaterial({
      map: bou.map, normalMap: bou.normalMap, color: 0xd9cfbd, roughness: 0.97,
    });
    this.mSheer = new THREE.MeshStandardMaterial({
      color: 0xf2ece1, roughness: 1, transparent: true, opacity: 0.1, side: THREE.DoubleSide,
    });
    this.mDrape = new THREE.MeshStandardMaterial({
      color: 0x8d8372, roughness: 0.98, side: THREE.DoubleSide,
    });
    this.mGlow = new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.coveWarm), transparent: true, opacity: 0.0, fog: false,
    });
    this.mShade = new THREE.MeshStandardMaterial({
      color: 0xf6ecd8, roughness: 0.9,
      emissive: new THREE.Color(PALETTE.lampWarm), emissiveIntensity: 0,
    });
    this.mGlass = new THREE.MeshPhysicalMaterial({
      color: 0xd9e4e6, roughness: 0.04, metalness: 0, transmission: 0.0,
      transparent: true, opacity: 0.06, side: THREE.DoubleSide,
    });
    this.mScreen = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.22, metalness: 0.4 });

    /* --- shell (sized per room in configure) --- */
    this.shell = new THREE.Group();
    g.add(this.shell);

    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mCarpet);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.shell.add(this.floor);

    this.entryStone = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mStone);
    this.entryStone.rotation.x = -Math.PI / 2;
    this.entryStone.position.y = 0.004;
    this.shell.add(this.entryStone);

    this.ceiling = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mCeil);
    this.ceiling.rotation.x = Math.PI / 2;
    this.ceiling.position.y = CEIL;
    this.shell.add(this.ceiling);

    // Back wall, in three pieces so the doorway is an actual opening.
    this.wallBackL = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mWall);
    this.wallBackR = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mWall);
    this.wallBackH = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mWall);
    for (const m of [this.wallBackL, this.wallBackR, this.wallBackH]) {
      m.rotation.y = Math.PI / 2;
      this.shell.add(m);
    }

    this.wallLeft = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mWall);
    this.shell.add(this.wallLeft);

    this.wallRight = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mWall);
    this.wallRight.rotation.y = Math.PI;
    this.shell.add(this.wallRight);

    // Perimeter cove: a shallow recess that washes the ceiling.
    this.coves = [];
    for (let i = 0; i < 2; i++) {
      const c = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mGlow);
      c.rotation.x = Math.PI / 2;
      c.position.y = CEIL - 0.015;
      this.coves.push(c);
      this.shell.add(c);
    }

    this._buildHeadboardWall();
    this._buildBed();
    this._buildCasegoods();
    this._buildLounge();
    this._buildWindow();
    this._buildLights();
  }

  _buildHeadboardWall() {
    this.headboard = new THREE.Group();

    // Tambour: vertical half-round reeds in walnut.
    const reed = new THREE.CylinderGeometry(0.035, 0.035, 2.5, 7, 1, false, 0, Math.PI);
    this.reeds = new THREE.InstancedMesh(reed, this.mWalnut, 56);
    this.reeds.castShadow = false;
    this.headboard.add(this.reeds);

    this.hbPanel = new THREE.Mesh(new THREE.BoxGeometry(1, 2.5, 0.09), this.mWalnutLight);
    this.headboard.add(this.hbPanel);

    // Concealed backlight above the tambour.
    this.hbGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.16), this.mGlow);
    this.headboard.add(this.hbGlow);

    this.hbReveal = new THREE.Mesh(new THREE.BoxGeometry(1, 0.03, 0.05), this.mBrass);
    this.headboard.add(this.hbReveal);

    this.group.add(this.headboard);
  }

  _buildBed() {
    this.bed = new THREE.Group();

    const base = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.3, 1.85), this.mWalnut);
    base.position.y = 0.15;
    base.castShadow = base.receiveShadow = true;
    this.bed.add(base);

    const mattress = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.34, 1.78), this.mLinen);
    mattress.position.y = 0.47;
    mattress.castShadow = mattress.receiveShadow = true;
    this.bed.add(mattress);

    // Duvet overhangs the mattress on both sides, with the sheet turned down
    // at the head — without the overhang the bed reads as stacked blocks.
    const duvet = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.15, 1.94), this.mLinen);
    duvet.position.set(0.14, 0.69, 0);
    duvet.castShadow = true;
    this.bed.add(duvet);

    const turndown = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 1.94), this.mLinen);
    turndown.position.set(-0.7, 0.75, 0);
    this.bed.add(turndown);

    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 1.98), this.mBoucle);
    runner.position.set(0.62, 0.77, 0);
    runner.castShadow = true;
    this.bed.add(runner);

    // Pillows as soft ellipsoids rather than boxes.
    const pillowGeo = new THREE.SphereGeometry(0.5, 16, 10);
    for (const z of [-0.42, 0.42]) {
      const p = new THREE.Mesh(pillowGeo, this.mLinen);
      p.scale.set(0.4, 0.15, 0.33);
      p.position.set(-0.78, 0.84, z);
      p.rotation.z = -0.26;
      p.castShadow = true;
      this.bed.add(p);

      const p2 = new THREE.Mesh(pillowGeo, this.mLinen);
      p2.scale.set(0.34, 0.13, 0.28);
      p2.position.set(-0.54, 0.82, z);
      p2.rotation.z = -0.12;
      p2.castShadow = true;
      this.bed.add(p2);
    }
    const cushion = new THREE.Mesh(pillowGeo, this.mBoucle);
    cushion.scale.set(0.26, 0.12, 0.26);
    cushion.position.set(-0.36, 0.8, 0);
    cushion.castShadow = true;
    this.bed.add(cushion);

    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 1.5), this.mBoucle);
    bench.position.set(1.28, 0.22, 0);
    bench.castShadow = bench.receiveShadow = true;
    this.bed.add(bench);

    // Nightstands with brass lamps.
    this.nightstands = [];
    for (const z of [-1.22, 1.22]) {
      const stand = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.46), this.mWalnut);
      body.position.y = 0.3;
      body.castShadow = body.receiveShadow = true;
      stand.add(body);
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.5), this.mStone);
      top.position.y = 0.57;
      stand.add(top);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.05, 0.3, 10), this.mBrass);
      stem.position.y = 0.73;
      stand.add(stem);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.19, 14, 1, true), this.mShade);
      shade.position.y = 0.95;
      stand.add(shade);
      stand.position.set(-0.85, 0, z);
      this.bed.add(stand);
      this.nightstands.push(stand);
    }

    this.group.add(this.bed);
  }

  _buildCasegoods() {
    this.casegoods = new THREE.Group();

    // Walnut media wall with a console beneath.
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.9, 2.3), this.mWalnut);
    this.casegoods.add(panel);
    this.cgPanel = panel;

    const console_ = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 2.1), this.mWalnutLight);
    console_.castShadow = console_.receiveShadow = true;
    this.casegoods.add(console_);
    this.cgConsole = console_;

    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 0.78), this.mScreen);
    screen.rotation.y = Math.PI / 2;
    this.casegoods.add(screen);
    this.cgScreen = screen;

    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.015, 0.34), this.mBrass);
    this.casegoods.add(tray);
    this.cgTray = tray;

    // Desk chair.
    const chair = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.46), this.mBoucle);
    seat.position.y = 0.45;
    chair.add(seat);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.48, 0.44), this.mBoucle);
    backrest.position.set(-0.2, 0.7, 0);
    chair.add(backrest);
    for (const [dx, dz] of [[-0.18, -0.18], [-0.18, 0.18], [0.18, -0.18], [0.18, 0.18]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.45, 6), this.mBrass);
      leg.position.set(dx, 0.22, dz);
      chair.add(leg);
    }
    chair.castShadow = true;
    this.cgChair = chair;
    this.casegoods.add(chair);

    this.group.add(this.casegoods);
  }

  _buildLounge() {
    this.lounge = new THREE.Group();

    const chair = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.36, 0.52, 18, 1, false, 0.5, 4.3), this.mBoucle);
    shell.position.y = 0.52;
    shell.castShadow = true;
    chair.add(shell);
    const cushion = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.34, 0.12, 18), this.mLinen);
    cushion.position.y = 0.45;
    chair.add(cushion);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.3, 12), this.mBrass);
    plinth.position.y = 0.15;
    chair.add(plinth);
    this.loungeChair = chair;
    this.lounge.add(chair);

    const table = new THREE.Group();
    const topT = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.045, 20), this.mStone);
    topT.position.y = 0.5;
    table.add(topT);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, 0.48, 12), this.mBrass);
    stem.position.y = 0.25;
    table.add(stem);
    this.loungeTable = table;
    this.lounge.add(table);

    // Framed seascape on the side wall.
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.88, 1.22), this.mBrass);
    this.artFrame = frame;
    this.lounge.add(frame);
    const art = new THREE.Mesh(
      new THREE.PlaneGeometry(1.14, 0.8),
      new THREE.MeshStandardMaterial({ map: seascapeArt(3), roughness: 0.85 })
    );
    this.artCanvas = art;
    this.lounge.add(art);

    this.group.add(this.lounge);
  }

  _buildWindow() {
    this.windowGroup = new THREE.Group();

    const view = makeSkyView();
    this.viewUniforms = view.uniforms;
    this.mView = view.material;
    this.viewPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mView);
    this.viewPlane.rotation.y = -Math.PI / 2;
    this.viewPlane.renderOrder = -1;
    this.windowGroup.add(this.viewPlane);

    this.mCityView = new THREE.MeshBasicMaterial({ map: cityBackdrop(), fog: false, transparent: true });
    this.cityPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mCityView);
    this.cityPlane.rotation.y = -Math.PI / 2;
    this.cityPlane.visible = false;
    this.windowGroup.add(this.cityPlane);

    // The town's windows come on with the dark, laid over the silhouette.
    this.mCityLights = new THREE.MeshBasicMaterial({
      map: cityLights(), fog: false, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.cityLightPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mCityLights);
    this.cityLightPlane.rotation.y = -Math.PI / 2;
    this.cityLightPlane.visible = false;
    this.windowGroup.add(this.cityLightPlane);

    // Glazing, frame, balcony rail.
    this.glazing = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mGlass);
    this.glazing.rotation.y = -Math.PI / 2;
    this.windowGroup.add(this.glazing);

    this.mullions = new THREE.Group();
    this.windowGroup.add(this.mullions);

    this.sheer = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mSheer);
    this.sheer.rotation.y = -Math.PI / 2;
    this.windowGroup.add(this.sheer);

    this.drapes = [];
    for (let i = 0; i < 2; i++) {
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1, 0.42), this.mDrape);
      this.drapes.push(d);
      this.windowGroup.add(d);
    }

    this.rail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.95, 1), this.mGlass);
    this.windowGroup.add(this.rail);

    this.railCap = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 1), this.mBrass);
    this.windowGroup.add(this.railCap);

    this.mBalcony = new THREE.MeshStandardMaterial({ color: 0x8e887d, roughness: 0.93 });
    this.balcony = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 1), this.mBalcony);
    this.windowGroup.add(this.balcony);

    this.group.add(this.windowGroup);
  }

  _buildLights() {
    this.lampA = new THREE.PointLight(PALETTE.lampWarm, 0, 7, 2);
    this.lampB = new THREE.PointLight(PALETTE.lampWarm, 0, 7, 2);
    this.coveLight = new THREE.PointLight(PALETTE.coveWarm, 0, 12, 2);
    this.windowLight = new THREE.DirectionalLight(0xffffff, 0);
    this.windowLight.castShadow = true;
    this.windowLight.shadow.mapSize.set(1024, 1024);
    const c = this.windowLight.shadow.camera;
    c.left = -6; c.right = 6; c.top = 4; c.bottom = -4; c.near = 0.5; c.far = 40;
    this.windowLight.shadow.bias = -0.0012;
    this.windowTarget = new THREE.Object3D();
    this.windowLight.target = this.windowTarget;
    this.skyFill = new THREE.HemisphereLight(0xcfe2f2, 0x6a6052, 0.2);
    this.group.add(this.lampA, this.lampB, this.coveLight, this.windowLight, this.windowTarget, this.skyFill);
    this.lamps = [this.lampA, this.lampB];
  }

  /** Lay the room out for a specific booking and place it behind its door. */
  configure(room) {
    this.current = room;
    const W = clamp(room.size / 8.6, 5.0, 11.0);   // across the facade
    const D = room.size / W;                        // towards the window
    this.W = W; this.D = D;

    const half = W / 2;

    this.floor.scale.set(D, W, 1);
    this.floor.position.set(D / 2, 0, 0);
    this.entryStone.scale.set(1.5, W, 1);
    this.entryStone.position.set(0.75, 0.004, 0);
    this.ceiling.scale.set(D, W, 1);
    this.ceiling.position.set(D / 2, CEIL, 0);
    for (let i = 0; i < 2; i++) {
      this.coves[i].scale.set(D - 1.0, 0.26, 1);
      this.coves[i].position.set(D / 2, CEIL - 0.015, (i ? 1 : -1) * (W / 2 - 0.22));
    }

    const openW = 1.18, openH = 2.33;
    const sideW = (W - openW) / 2;
    this.wallBackL.scale.set(sideW, CEIL, 1);
    this.wallBackL.position.set(0.02, CEIL / 2, -(openW / 2 + sideW / 2));
    this.wallBackR.scale.set(sideW, CEIL, 1);
    this.wallBackR.position.set(0.02, CEIL / 2, openW / 2 + sideW / 2);
    this.wallBackH.scale.set(openW, CEIL - openH, 1);
    this.wallBackH.position.set(0.02, openH + (CEIL - openH) / 2, 0);
    this.wallLeft.scale.set(D, CEIL, 1);
    this.wallLeft.position.set(D / 2, CEIL / 2, -half);
    this.wallRight.scale.set(D, CEIL, 1);
    this.wallRight.position.set(D / 2, CEIL / 2, half);

    // Headboard on the -z wall, bed against it.
    const hbZ = -half + 0.06;
    this.headboard.position.set(D * 0.52, 0, hbZ);
    this.hbPanel.scale.set(2.6, 1, 1);
    this.hbPanel.position.set(0, 1.3, 0.045);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 56; i++) {
      const x = -1.265 + i * 0.046;
      m.makeTranslation(x, 1.3, 0.1);
      m.multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
      this.reeds.setMatrixAt(i, m);
    }
    this.reeds.instanceMatrix.needsUpdate = true;
    this.hbGlow.scale.set(2.6, 1, 1);
    this.hbGlow.position.set(0, 2.62, 0.09);
    this.hbReveal.scale.set(2.62, 1, 1);
    this.hbReveal.position.set(0, 2.57, 0.08);

    this.bed.position.set(D * 0.52, 0, hbZ + 1.02);
    this.bed.rotation.y = -Math.PI / 2;

    // Casegoods on the +z wall, opposite the bed.
    const cgZ = half - 0.05;
    this.casegoods.position.set(D * 0.52, 0, cgZ);
    this.cgPanel.position.set(0, 1.5, 0);
    this.cgPanel.rotation.y = Math.PI / 2;
    this.cgConsole.position.set(0.0, 0.21, -0.22);
    this.cgConsole.rotation.y = Math.PI / 2;
    this.cgScreen.position.set(0.0, 1.45, -0.09);
    this.cgScreen.rotation.set(0, 0, 0);
    this.cgScreen.rotation.y = Math.PI;
    this.cgTray.position.set(-0.6, 0.43, -0.2);
    this.cgChair.position.set(-0.75, 0, -0.75);
    this.cgChair.rotation.y = -0.5;

    // Lounge in the window bay.
    this.lounge.position.set(0, 0, 0);
    this.loungeChair.position.set(D - 1.35, 0, half - 1.0);
    this.loungeChair.rotation.y = -2.2;
    this.loungeTable.position.set(D - 1.3, 0, half - 1.85);
    this.artFrame.position.set(D * 0.82, 1.62, -half + 0.025);
    this.artFrame.rotation.y = Math.PI / 2;
    this.artCanvas.position.set(D * 0.82, 1.62, -half + 0.05);
    this.artCanvas.rotation.y = 0;

    // Window wall.
    const winH = CEIL - 0.25;
    this.windowGroup.position.set(D, 0, 0);
    this.glazing.scale.set(W - 0.3, winH, 1);
    this.glazing.position.set(-0.02, winH / 2 + 0.05, 0);
    this.sheer.scale.set(W - 0.5, winH - 0.15, 1);
    this.sheer.position.set(-0.14, winH / 2 + 0.05, 0);
    this.viewPlane.scale.set(W * 5.2, CEIL * 4.4, 1);
    this.viewPlane.position.set(14, CEIL * 1.1, 0);
    this.cityPlane.scale.copy(this.viewPlane.scale);
    this.cityPlane.position.copy(this.viewPlane.position).setY(this.viewPlane.position.y - 2.6);
    this.cityPlane.visible = !room.ocean;
    this.cityLightPlane.scale.copy(this.cityPlane.scale);
    this.cityLightPlane.position.copy(this.cityPlane.position).setX(this.cityPlane.position.x - 0.1);
    this.cityLightPlane.visible = !room.ocean;
    this.rail.scale.set(1, 1, W - 0.2);
    this.rail.position.set(1.9, 0.56, 0);
    this.railCap.scale.set(1, 1, W - 0.2);
    this.railCap.position.set(1.9, 1.02, 0);
    this.railCap.visible = room.ocean;
    this.balcony.scale.set(1, 1, W - 0.2);
    this.balcony.position.set(1.0, -0.06, 0);
    this.balcony.visible = room.ocean;
    this.rail.visible = room.ocean;

    this.mullions.clear();
    const mulMat = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.4, metalness: 0.5 });
    for (let i = 0; i <= 2; i++) {
      const z = -W / 2 + 0.2 + ((W - 0.4) / 2) * i;
      const mul = new THREE.Mesh(new THREE.BoxGeometry(0.1, winH, 0.07), mulMat);
      mul.position.set(-0.04, winH / 2 + 0.05, z);
      this.mullions.add(mul);
    }
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, W), mulMat);
    head.position.set(-0.04, winH + 0.08, 0);
    this.mullions.add(head);

    // Close the gap above the head, or daylight leaks in over the ceiling line.
    const soffit = new THREE.Mesh(new THREE.BoxGeometry(0.34, CEIL - winH - 0.02, W), this.mCeil);
    soffit.position.set(-0.14, winH + (CEIL - winH) / 2 + 0.07, 0);
    this.mullions.add(soffit);

    for (let i = 0; i < 2; i++) {
      const z = (i === 0 ? -1 : 1) * (W / 2 - 0.28);
      this.drapes[i].scale.set(1, winH, 1);
      this.drapes[i].position.set(-0.3, winH / 2 + 0.05, z);
    }

    // Lights.
    this.lampA.position.set(D * 0.52 - 1.18, 1.22, hbZ + 0.25);
    this.lampB.position.set(D * 0.52 + 1.18, 1.22, hbZ + 0.25);
    this.coveLight.position.set(D * 0.5, CEIL - 0.25, 0);
    this.windowTarget.position.set(D * 0.45, 0.4, 0);
    this.windowLight.position.set(D + 7, 5.2, 2);

    this.group.visible = true;
  }

  /** Where the camera comes to rest once inside. */
  restingPose() {
    return { x: clamp(this.D * 0.19, 1.3, 1.9), y: 1.62, z: 0.1, turn: 0.36, pitch: -0.035 };
  }

  update(dt, sky) {
    if (!this.current) return;

    const night = sky.nightFactor;
    const day = sky.dayFactor;
    const comp = sky.exposureComp ?? 1;

    // Window view tracks the real sky.
    syncSkyView(this.viewUniforms, sky, dt, { facingEast: this.current.ocean, horizonY: 0.47 });

    // The hills take the sky's light; the lit windows fade up after dark.
    this.mCityView.color.copy(sky.horizonRadiance).multiplyScalar(1.5)
      .lerp(new THREE.Color(0x121722), night * 0.8);
    this.mCityView.opacity = 1;
    this.mCityLights.opacity = Math.pow(night, 0.7) * comp * 1.7;

    // Lamps come up as the daylight goes, held steady against exposure.
    const lampOn = lerp(0.12, 1, 1 - day * 0.86) * comp;
    this.lampA.intensity = damp(this.lampA.intensity, lampOn * 5.5, 2, dt);
    this.lampB.intensity = this.lampA.intensity;
    this.coveLight.intensity = damp(this.coveLight.intensity, lampOn * 5.0, 2, dt);
    this.mShade.emissiveIntensity = lampOn * 1.5;
    this.mGlow.opacity = Math.min(1, lampOn * 0.8 * 1.6);

    // Daylight through the glass, from the real sun.
    const facing = this.current.ocean ? 1 : -1;
    const towardsWindow = sky.sunDir.x * facing;
    const direct = clamp(towardsWindow, 0, 1) * day;
    this.windowLight.color.copy(sky.sunColor);
    this.windowLight.intensity = damp(this.windowLight.intensity, direct * 3.4 * comp, 2, dt);
    this.windowLight.position.set(
      this.D + 6 + sky.sunDir.x * facing * 3,
      2 + Math.max(sky.sunDir.y, 0.1) * 9,
      sky.sunDir.z * 5
    );
    this.skyFill.color.copy(sky.horizonColor).lerp(new THREE.Color(0xcfe2f2), 0.4);
    this.skyFill.intensity = lerp(0.04, 0.5, day) * comp;
  }

  hide() { this.group.visible = false; this.current = null; }
}

/**
 * The hotel: a 13-storey seafront slab with a banded balcony facade,
 * per-room window lights driven by the search, and the floor-selection
 * filter band that follows the cursor.
 */

import * as THREE from 'three';
import { HOTEL, SHORE, PALETTE, BRAND } from './config.js';
import { travertine } from './textures.js';
import { damp, clamp, lerp, smoothstep } from './anim.js';

const FRONT = 0;                 // facade plane, x = 0
const BAND_X = 3.5;              // the highlight filter sits just proud of the balconies
const HALF_W = HOTEL.facadeWidth / 2;
const CORE_HALF = HOTEL.coreWidth / 2;

/* ------------------------------------------------------------------ *
 * Window material — reflective glass with a warm interior when lit
 * ------------------------------------------------------------------ */

const windowVert = /* glsl */ `
attribute float aLit;
attribute float aSeed;
varying vec3 vWorld;
varying vec3 vNrm;
varying vec2 vUv2;
varying float vLit;
varying float vSeed;
void main() {
  vUv2 = uv;
  vLit = aLit;
  vSeed = aSeed;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const windowFrag = /* glsl */ `
uniform vec3  uCameraPos;
uniform vec3  uSkyColor;
uniform vec3  uSeaColor;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform vec3  uGlassTint;
uniform vec3  uWarm;
uniform float uNight;
uniform float uDay;
uniform float uTime;
uniform float uComp;
varying vec3 vWorld;
varying vec3 vNrm;
varying vec2 vUv2;
varying float vLit;
varying float vSeed;

void main() {
  vec3 N = normalize(vNrm);
  vec3 V = normalize(uCameraPos - vWorld);
  float f = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
  f = mix(0.045, 1.0, f);

  vec3 R = reflect(-V, N);
  float up = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 refl = mix(uSeaColor, uSkyColor, smoothstep(0.42, 0.72, up));

  // A hard sun glint across the glass.
  float spec = pow(clamp(dot(R, normalize(uSunDir)), 0.0, 1.0), 220.0);
  refl += uSunColor * spec * 2.4 * uDay;

  vec3 glass = mix(uGlassTint * (0.5 + 0.5 * uDay), refl, f);

  // Interior: a warm plane set back behind the glass, with a soft falloff
  // towards the head of the window and a touch of per-room variation.
  float flicker = 0.93 + 0.07 * sin(uTime * 0.6 + vSeed * 31.0);
  float depth = smoothstep(0.02, 0.5, vUv2.y) * (1.0 - smoothstep(0.72, 1.0, vUv2.y) * 0.45);
  float warmth = vLit * flicker * depth;
  float visibility = mix(0.55, 1.0, uNight);
  vec3 lit = uWarm * warmth * visibility * 1.6 * uComp;

  gl_FragColor = vec4(glass * (1.0 - vLit * uNight * 0.55) + lit, 1.0);
}
`;

/* ------------------------------------------------------------------ *
 * Floor highlight band
 * ------------------------------------------------------------------ */

const bandVert = /* glsl */ `
varying vec2 vUv2;
void main() {
  vUv2 = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const bandFrag = /* glsl */ `
uniform float uOpacity;
uniform float uCenter;   // band centre, in 0..1 up the facade
uniform float uHalf;     // half the band height, same units
uniform float uBorder;   // edge line thickness, same units
uniform float uGain;     // holds the white steady as exposure moves
varying vec2 vUv2;

void main() {
  float d = abs(vUv2.y - uCenter);
  float inside = 1.0 - smoothstep(uHalf - 0.0012, uHalf + 0.0012, d);
  float line = (1.0 - smoothstep(uHalf - uBorder, uHalf - uBorder * 0.25, d)) * inside;

  // The chosen row lifts; everything else settles back a little, which is what
  // makes a white band legible against a white facade.
  vec3 col = mix(vec3(0.0, 0.002, 0.006), vec3(1.5 * uGain), inside);
  float a = ((1.0 - inside) * 0.22 + inside * 0.055 + line * 0.8) * uOpacity;

  // soften the extreme ends so the overlay does not cut hard against the sky
  float dx = min(vUv2.x, 1.0 - vUv2.x);
  a *= smoothstep(0.0, 0.006, dx);
  gl_FragColor = vec4(col, a);
}
`;

function brandPlate(text, sub) {
  const W = 1024, H = 192;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '300 110px "Cormorant Garamond", Georgia, serif';
  g.letterSpacing = '26px';
  g.fillText(text, W / 2, H * 0.44);
  g.font = '400 30px Inter, system-ui, sans-serif';
  g.letterSpacing = '14px';
  g.globalAlpha = 0.72;
  g.fillText(sub, W / 2, H * 0.80);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Hotel {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.floorCount = HOTEL.floors;
    this.hoverFloor = null;
    this.selectedFloor = null;
    this.availableFloors = new Set();

    this._materials();
    this._buildPodium();
    this._buildTower();
    this._buildWindows();
    this._buildRoof();
    this._buildBand();
    this._buildPickers();
  }

  /* ---------------- materials ---------------- */

  _materials() {
    const trav = travertine({ repeat: [4, 4] });
    this.mWhite = new THREE.MeshStandardMaterial({
      color: PALETTE.facadeWhite, roughness: 0.62, metalness: 0,
    });
    this.mWhiteShade = new THREE.MeshStandardMaterial({
      color: PALETTE.facadeShade, roughness: 0.68, metalness: 0,
    });
    this.mStone = new THREE.MeshStandardMaterial({
      map: trav.map, color: 0xf0ece3, roughness: 0.72, metalness: 0,
    });
    this.mSoffit = new THREE.MeshStandardMaterial({
      color: 0xd6d1c7, roughness: 0.8, metalness: 0,
    });
    this.mLobbyGlass = new THREE.MeshStandardMaterial({
      color: 0x0c161e, roughness: 0.04, metalness: 0.1, envMapIntensity: 1.2,
      emissive: new THREE.Color(PALETTE.lampWarm), emissiveIntensity: 0.25,
    });
    this.mCove = new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.coveWarm), transparent: true, opacity: 0, fog: false,
    });
    this.mRail = new THREE.MeshStandardMaterial({
      color: 0x9fa6aa, roughness: 0.25, metalness: 0.85,
    });
  }

  /* ---------------- podium ---------------- */

  _buildPodium() {
    const y0 = HOTEL.plinthY;
    const h = HOTEL.podiumHeight;
    const depth = HOTEL.bodyDepth + 9;
    const width = HOTEL.facadeWidth + 24;

    const base = new THREE.Mesh(new THREE.BoxGeometry(depth, h, width), this.mStone);
    base.position.set(FRONT + 6 - depth / 2, y0 + h / 2, 0);
    base.castShadow = base.receiveShadow = true;
    this.group.add(base);

    // Glazed lobby band facing the sea. Mullions keep it from reading as one
    // solid slab across the base of the building.
    const glassH = h - 3.0;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.4, glassH, width - 6), this.mLobbyGlass);
    glass.position.set(FRONT + 6.05, y0 + h / 2 - 0.4, 0);
    this.group.add(glass);

    const mulMat = new THREE.MeshStandardMaterial({
      color: 0x6e6a62, roughness: 0.55, metalness: 0.25,
    });
    const bays = Math.round((width - 6) / 5.4);
    const mulGeo = new THREE.BoxGeometry(0.5, glassH, 0.2);
    const mullions = new THREE.InstancedMesh(mulMat ? mulGeo : mulGeo, mulMat, bays + 1);
    const mm = new THREE.Matrix4();
    for (let i = 0; i <= bays; i++) {
      const z = -(width - 6) / 2 + (i * (width - 6)) / bays;
      mm.makeTranslation(FRONT + 6.12, y0 + h / 2 - 0.4, z);
      mullions.setMatrixAt(i, mm);
    }
    mullions.instanceMatrix.needsUpdate = true;
    this.group.add(mullions);

    const transom = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, width - 6), mulMat);
    transom.position.set(FRONT + 6.12, y0 + h / 2 - 0.4 + glassH / 2 - 1.1, 0);
    this.group.add(transom);
    this.mPodiumTrim = mulMat;

    // Deep overhang above the lobby — the shadow line under the tower.
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(13, 0.65, width), this.mWhite);
    canopy.position.set(FRONT + 6.5 - 13 / 2 + 6.5, y0 + h + 0.3, 0);
    canopy.castShadow = canopy.receiveShadow = true;
    this.group.add(canopy);

    const soffit = new THREE.Mesh(new THREE.BoxGeometry(13, 0.06, width - 0.3), this.mSoffit);
    soffit.position.set(canopy.position.x, y0 + h - 0.04, 0);
    this.group.add(soffit);

    // Terrace balustrade at podium level.
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.05, width - 2), this.mRail);
    rail.position.set(FRONT + 12.6, y0 + h + 1.0, 0);
    this.group.add(rail);
  }

  /* ---------------- tower ---------------- */

  _buildTower() {
    const bodyDepth = HOTEL.bodyDepth;
    const top = HOTEL.floorY(HOTEL.floors + 1);
    const base = HOTEL.floorY(1);
    const height = top - base;

    // Main mass, set back from the balcony line.
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(bodyDepth, height, HOTEL.coreWidth),
      this.mWhiteShade
    );
    body.position.set(FRONT - bodyDepth / 2, base + height / 2, 0);
    body.castShadow = body.receiveShadow = true;
    this.group.add(body);

    // End wings, stepped forward and a storey shorter.
    for (const sign of [-1, 1]) {
      const wingH = height - HOTEL.floorHeight;
      const wing = new THREE.Mesh(
        new THREE.BoxGeometry(bodyDepth + 2.6, wingH, HOTEL.wingWidth),
        this.mWhite
      );
      wing.position.set(
        FRONT + 1.3 - (bodyDepth + 2.6) / 2,
        base + wingH / 2,
        sign * (CORE_HALF + HOTEL.wingWidth / 2)
      );
      wing.castShadow = wing.receiveShadow = true;
      this.group.add(wing);

      // Punched windows on the wings.
      const wg = new THREE.BoxGeometry(0.22, 1.95, 3.3);
      const wm = new THREE.MeshStandardMaterial({
        color: 0x111a22, roughness: 0.09, metalness: 0.1, envMapIntensity: 1.3,
      });
      const inst = new THREE.InstancedMesh(wg, wm, (HOTEL.floors - 1) * 3);
      const m = new THREE.Matrix4();
      let i = 0;
      for (let f = 1; f <= HOTEL.floors - 1; f++) {
        for (let k = -1; k <= 1; k++) {
          m.makeTranslation(
            FRONT + 1.38,
            HOTEL.floorY(f) + 1.55,
            sign * (CORE_HALF + HOTEL.wingWidth / 2) + k * 5.1
          );
          inst.setMatrixAt(i++, m);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      this.wingWindowMaterial = wm;
    }

    // Per-floor balcony slabs, parapets, fins and the cove strip beneath.
    const slabGeo = new THREE.BoxGeometry(HOTEL.balconyReach + 0.5, 0.3, HOTEL.coreWidth + 1.4);
    const parapetGeo = new THREE.BoxGeometry(0.24, 1.0, HOTEL.coreWidth + 1.4);
    const finGeo = new THREE.BoxGeometry(HOTEL.balconyReach + 0.3, HOTEL.floorHeight - 0.35, 0.17);
    const coveGeo = new THREE.BoxGeometry(HOTEL.balconyReach - 0.6, 0.07, HOTEL.coreWidth + 1.0);

    const revealGeo = new THREE.BoxGeometry(0.5, 2.45, HOTEL.coreWidth);
    const revealMat = new THREE.MeshStandardMaterial({ color: 0x1b2028, roughness: 0.85 });
    const reveals = new THREE.InstancedMesh(revealGeo, revealMat, HOTEL.floors);
    reveals.receiveShadow = true;
    this.revealMaterial = revealMat;

    const slabs = new THREE.InstancedMesh(slabGeo, this.mWhite, HOTEL.floors);
    const parapets = new THREE.InstancedMesh(parapetGeo, this.mWhite, HOTEL.floors);
    const fins = new THREE.InstancedMesh(finGeo, this.mWhite, HOTEL.floors * (HOTEL.roomsPerSide + 1));
    const coves = new THREE.InstancedMesh(coveGeo, this.mCove, HOTEL.floors);
    slabs.castShadow = parapets.castShadow = fins.castShadow = true;
    slabs.receiveShadow = parapets.receiveShadow = fins.receiveShadow = true;

    const m = new THREE.Matrix4();
    let fi = 0;
    for (let f = 1; f <= HOTEL.floors; f++) {
      const y = HOTEL.floorY(f);
      m.makeTranslation(FRONT - 0.35, y + 1.62, 0);
      reveals.setMatrixAt(f - 1, m);
      m.makeTranslation(FRONT + HOTEL.balconyReach / 2 - 0.25, y + 0.15, 0);
      slabs.setMatrixAt(f - 1, m);
      m.makeTranslation(FRONT + HOTEL.balconyReach - 0.12, y + 0.8, 0);
      parapets.setMatrixAt(f - 1, m);
      m.makeTranslation(FRONT + HOTEL.balconyReach / 2 - 0.1, y + 0.42, 0);
      coves.setMatrixAt(f - 1, m);
      for (let k = 0; k <= HOTEL.roomsPerSide; k++) {
        const z = -CORE_HALF + k * HOTEL.bayWidth;
        m.makeTranslation(FRONT + HOTEL.balconyReach / 2 - 0.15, y + HOTEL.floorHeight / 2, z);
        fins.setMatrixAt(fi++, m);
      }
    }
    slabs.instanceMatrix.needsUpdate = true;
    parapets.instanceMatrix.needsUpdate = true;
    fins.instanceMatrix.needsUpdate = true;
    coves.instanceMatrix.needsUpdate = true;
    reveals.instanceMatrix.needsUpdate = true;
    this.group.add(slabs, parapets, fins, coves, reveals);
    this.coves = coves;
  }

  /* ---------------- windows ---------------- */

  _buildWindows() {
    const bayGlassW = HOTEL.bayWidth - 1.0;
    const geo = new THREE.PlaneGeometry(bayGlassW, 2.25);
    geo.rotateY(Math.PI / 2); // face +X

    const count = HOTEL.floors * HOTEL.roomsPerSide;
    const lit = new Float32Array(count);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) seed[i] = Math.random();
    geo.setAttribute('aLit', new THREE.InstancedBufferAttribute(lit, 1));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));

    this.windowUniforms = {
      uCameraPos: { value: new THREE.Vector3() },
      uSkyColor: { value: new THREE.Color(0x8fb3cd) },
      uSeaColor: { value: new THREE.Color(0x16384a) },
      uSunColor: { value: new THREE.Color(0xffffff) },
      uSunDir: { value: new THREE.Vector3(1, 0.3, 0) },
      uGlassTint: { value: new THREE.Color(0x0a1118) },
      uWarm: { value: new THREE.Color(PALETTE.lampWarm) },
      uNight: { value: 0 },
      uDay: { value: 1 },
      uTime: { value: 0 },
      uComp: { value: 1 },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.windowUniforms,
      vertexShader: windowVert,
      fragmentShader: windowFrag,
      side: THREE.FrontSide,
    });

    this.windows = new THREE.InstancedMesh(geo, mat, count);
    this.windows.frustumCulled = false;
    const m = new THREE.Matrix4();
    this.windowIndex = new Map(); // roomNumber -> instance id
    let i = 0;
    for (let f = 1; f <= HOTEL.floors; f++) {
      for (let bay = 0; bay < HOTEL.roomsPerSide; bay++) {
        const z = -CORE_HALF + (bay + 0.5) * HOTEL.bayWidth;
        m.makeTranslation(FRONT + 0.1, HOTEL.floorY(f) + 1.62, z);
        this.windows.setMatrixAt(i, m);
        this.windowIndex.set(f * 100 + bay + 1, i);
        i++;
      }
    }
    this.windows.instanceMatrix.needsUpdate = true;
    this.litAttr = geo.attributes.aLit;
    this.litTargets = new Float32Array(count);
    this.group.add(this.windows);
  }

  /* ---------------- roof ---------------- */

  _buildRoof() {
    const y = HOTEL.floorY(HOTEL.floors + 1);

    const parapet = new THREE.Mesh(
      new THREE.BoxGeometry(HOTEL.bodyDepth + HOTEL.balconyReach, 2.4, HOTEL.coreWidth + 1.4),
      this.mWhite
    );
    parapet.position.set(
      FRONT + HOTEL.balconyReach - (HOTEL.bodyDepth + HOTEL.balconyReach) / 2,
      y + 1.2, 0
    );
    parapet.castShadow = true;
    this.group.add(parapet);

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(HOTEL.bodyDepth - 1, 0.4, HOTEL.coreWidth - 1),
      this.mStone
    );
    deck.position.set(FRONT - (HOTEL.bodyDepth - 1) / 2, y + 2.4, 0);
    this.group.add(deck);

    // Rooftop infinity pool.
    this.roofPoolMat = new THREE.MeshStandardMaterial({
      color: 0x2f8396, roughness: 0.05, metalness: 0, envMapIntensity: 1.2,
    });
    const pool = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.3, 34), this.roofPoolMat);
    pool.position.set(FRONT - 6.5, y + 2.62, 0);
    this.group.add(pool);

    // Plant room and masts.
    const plant = new THREE.Mesh(new THREE.BoxGeometry(7, 3.2, 20), this.mWhiteShade);
    plant.position.set(FRONT - 14, y + 4.2, -14);
    plant.castShadow = true;
    this.group.add(plant);

    // A low plant screen instead of masts: it keeps the roofline quiet.
    const screen = new THREE.Mesh(new THREE.BoxGeometry(5, 1.6, 26), this.mWhiteShade);
    screen.position.set(FRONT - 15, y + 3.4, 12);
    screen.castShadow = true;
    this.group.add(screen);

    // Brand lettering on the sea-facing parapet.
    this.signMat = new THREE.MeshBasicMaterial({
      map: brandPlate(BRAND.mark, BRAND.place),
      color: new THREE.Color(0x6b6256),
      transparent: true,
      opacity: 0.95,
      fog: false,
      depthWrite: false,
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(22, 4.1), this.signMat);
    sign.rotation.y = Math.PI / 2;
    sign.position.set(FRONT + HOTEL.balconyReach + 0.02, y + 1.35, 0);
    this.group.add(sign);
  }

  /* ---------------- selection band ---------------- */

  _buildBand() {
    const w = HOTEL.facadeWidth;
    const h = HOTEL.floors * HOTEL.floorHeight;
    const geo = new THREE.PlaneGeometry(w, h);
    geo.rotateY(Math.PI / 2);

    this.bandUniforms = {
      uOpacity: { value: 0 },
      uCenter: { value: 0.5 },
      uHalf: { value: 0.5 / HOTEL.floors },
      uBorder: { value: 0.0115 },
      uGain: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.bandUniforms,
      vertexShader: bandVert,
      fragmentShader: bandFrag,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.band = new THREE.Mesh(geo, mat);
    this.band.renderOrder = 20;
    this.band.position.set(BAND_X, HOTEL.floorY(1) + h / 2, 0);
    this.band.visible = false;
    this.group.add(this.band);

    this.bandSpan = h;
    this.bandBase = HOTEL.floorY(1);
    this.bandCenter = 0.5;
    this.bandOpacity = 0;
  }

  _buildPickers() {
    const w = HOTEL.facadeWidth;
    const geo = new THREE.PlaneGeometry(w, HOTEL.floorHeight);
    geo.rotateY(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, depthWrite: false, colorWrite: false,
    });
    this.pickers = [];
    this.pickerGroup = new THREE.Group();
    for (let f = 1; f <= HOTEL.floors; f++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(BAND_X - 0.2, HOTEL.floorY(f) + HOTEL.floorHeight / 2, 0);
      m.userData.floor = f;
      m.visible = false;
      this.pickers.push(m);
      this.pickerGroup.add(m);
    }
    this.group.add(this.pickerGroup);
  }

  /* ---------------- public API ---------------- */

  /** Light the rooms that match the search; enable only those floors for picking. */
  setInventory(inventory) {
    this.inventory = inventory;
    this.availableFloors = new Set(inventory.floorsWithAvailability);
    this.litTargets.fill(0);
    for (const room of inventory.rooms) {
      if (!room.ocean) continue;
      const idx = this.windowIndex.get(room.number);
      if (idx === undefined) continue;
      this.litTargets[idx] = room.available ? 1 : 0;
    }
    for (const p of this.pickers) p.visible = this.availableFloors.has(p.userData.floor);
  }

  clearInventory() {
    this.inventory = null;
    this.availableFloors.clear();
    this.litTargets.fill(0);
    for (const p of this.pickers) p.visible = false;
    this.setHoverFloor(null);
  }

  /** @returns {number|null} the floor under the pointer, or null. */
  pick(raycaster) {
    const hits = raycaster.intersectObjects(this.pickers, false);
    for (const h of hits) {
      if (h.object.visible) return h.object.userData.floor;
    }
    return null;
  }

  setHoverFloor(floor) {
    if (floor !== null && !this.availableFloors.has(floor)) floor = null;
    this.hoverFloor = floor;
  }

  /** World anchor for the price card: the screen-right edge of the band. */
  bandAnchor(out = new THREE.Vector3()) {
    return out.set(
      BAND_X,
      this.bandBase + this.bandCenter * this.bandSpan,
      -(HOTEL.facadeWidth / 2)
    );
  }

  update(dt, camera, sky) {
    const u = this.windowUniforms;
    u.uTime.value += dt;
    u.uCameraPos.value.copy(camera.position);
    u.uNight.value = sky.nightFactor;
    u.uDay.value = sky.dayFactor;
    u.uComp.value = sky.exposureComp;
    u.uSunDir.value.copy(sky.sunDir);
    u.uSunColor.value.copy(sky.sunColor);
    // Radiance, not the tone-mapped tint: this feeds a reflection.
    u.uSkyColor.value.copy(sky.horizonRadiance).lerp(sky.zenithRadiance, 0.4).multiplyScalar(1.1);
    u.uSeaColor.value.copy(sky.horizonRadiance).multiplyScalar(0.28);

    // Lights come up smoothly rather than snapping on.
    const arr = this.litAttr.array;
    let dirty = false;
    for (let i = 0; i < arr.length; i++) {
      const t = this.litTargets[i];
      if (Math.abs(arr[i] - t) > 0.001) {
        arr[i] = damp(arr[i], t, 3.2, dt);
        dirty = true;
      }
    }
    if (dirty) this.litAttr.needsUpdate = true;

    // Architectural lighting after dusk.
    const night = sky.nightFactor;
    const comp = sky.exposureComp;
    this.mCove.opacity = Math.min(1, night * 0.85 * comp * 4.2);
    this.mLobbyGlass.emissiveIntensity = (0.15 + night * 0.55) * comp;
    this.signMat.color.setHex(0x6b6256).lerp(new THREE.Color(0xffe6bd), night);
    this.signMat.opacity = lerp(0.9, 1.0, night);
    this.wingWindowMaterial.emissive = this.wingWindowMaterial.emissive || new THREE.Color();
    this.roofPoolMat.emissiveIntensity = 0;

    // The band slides between floors rather than cutting.
    const target = this.hoverFloor ?? this.selectedFloor;
    if (target) {
      this.bandCenter = damp(this.bandCenter, (target - 0.5) / HOTEL.floors, 12, dt);
      this.bandOpacity = damp(this.bandOpacity, 1, 9, dt);
    } else {
      this.bandOpacity = damp(this.bandOpacity, 0, 8, dt);
    }
    this.bandUniforms.uCenter.value = this.bandCenter;
    this.bandUniforms.uOpacity.value = this.bandOpacity;
    this.bandUniforms.uGain.value = Math.min(1, 0.5 / Math.max(sky.exposure, 0.01));
    this.band.visible = this.bandOpacity > 0.004;
  }

  setEnvironment() { /* materials read scene.environment */ }
}

export { BAND_X };

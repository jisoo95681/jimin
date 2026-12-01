/**
 * The land: beach profile, pool deck, the pine grove behind the sand,
 * headlands to the north and south, and the Taebaek ridge the sun sets behind.
 */

import * as THREE from 'three';
import { SHORE, PALETTE } from './config.js';
import { sand as sandTexture } from './textures.js';
import { mulberry32 } from './rng.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep01 = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };

const rnd = mulberry32(20261201);


/* ------------------------------------------------------------------ *
 * Terrain noise
 *
 * Cones read as cones however they are dressed. Ridged multifractal noise
 * gives the sharp crestlines and branching spurs that make a range look like
 * a range, and costs one displaced grid.
 * ------------------------------------------------------------------ */

function perlin2(seed) {
  const P = 256;
  const perm = new Uint8Array(P * 2);
  const rand = mulberry32(seed);
  for (let i = 0; i < P; i++) perm[i] = i;
  for (let i = P - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
  }
  for (let i = 0; i < P; i++) perm[i + P] = perm[i];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp2 = (a, b, t) => a + (b - a) * t;
  const grad = (h, x, y) => ((h & 1) ? x : -x) + ((h & 2) ? y : -y);
  return (x, y) => {
    const xi = Math.floor(x) & 255, yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x), yf = y - Math.floor(y);
    const u = fade(xf), v = fade(yf);
    const aa = perm[perm[xi] + yi], ab = perm[perm[xi] + yi + 1];
    const ba = perm[perm[xi + 1] + yi], bb = perm[perm[xi + 1] + yi + 1];
    return lerp2(
      lerp2(grad(aa, xf, yf), grad(ba, xf - 1, yf), u),
      lerp2(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u),
      v
    );
  };
}

/** Ridged multifractal in 0..1: creases where the noise crosses zero. */
function ridged(noise, x, y, octaves = 6, lacunarity = 2.09, gain = 0.52) {
  let sum = 0, amp = 0.5, freq = 1, prev = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(noise(x * freq, y * freq));
    n *= n;
    n *= prev;
    prev = 0.35 + n * 0.65;
    sum += n * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

/** Beach cross-section: world x -> ground height. */
function beachHeight(x) {
  if (x <= SHORE.deckEnd) return SHORE.deckY;
  const t = (x - SHORE.deckEnd) / (SHORE.waterline + 14 - SHORE.deckEnd);
  // berm, then a gentle slope into the water
  const berm = Math.sin(Math.min(t * 3.4, Math.PI)) * 0.55;
  return SHORE.sandCrestY + berm - Math.pow(t, 1.35) * 4.3;
}

export class Shore {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this._buildBeach();
    this._buildInland();
    this._buildDeck();
    this._buildPines();
    this._buildHeadlands();
    this._buildRidge();
  }

  _buildBeach() {
    const W = 2400; // along Z
    const D = 170;  // along X, from deck edge out past the waterline
    const segX = 110, segZ = 180;
    const geo = new THREE.PlaneGeometry(D, W, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const x0 = SHORE.deckEnd - 14;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i) + D / 2 + x0; // world x
      const lz = pos.getZ(i);
      let h = beachHeight(lx);
      // Soft undulation along the shore so the waterline is not a ruler edge.
      h += Math.sin(lz * 0.0075) * 0.34 + Math.sin(lz * 0.021 + 1.7) * 0.12;
      pos.setX(i, lx);
      pos.setY(i, h);
    }
    geo.computeVertexNormals();

    const tex = sandTexture({ repeat: [6, 70] });
    const mat = new THREE.MeshStandardMaterial({
      map: tex.map,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.96,
      metalness: 0,
      color: 0xffffff,
    });
    this.beach = new THREE.Mesh(geo, mat);
    this.beach.position.x = 0;
    this.beach.receiveShadow = true;
    this.group.add(this.beach);
    this.sandMaterial = mat;
  }

  _buildInland() {
    const geo = new THREE.PlaneGeometry(3200, 3400, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x56594a, roughness: 0.97 });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(-1620, SHORE.deckY - 0.3, 0);
    m.receiveShadow = true;
    this.group.add(m);
    this.inlandMaterial = mat;
  }

  _buildDeck() {
    // Stone terrace between the hotel and the sand, with a long lap pool.
    const deckGeo = new THREE.BoxGeometry(SHORE.deckEnd - 1, 0.5, 190);
    const deckMat = new THREE.MeshStandardMaterial({ color: PALETTE.limestone, roughness: 0.78 });
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.set((SHORE.deckEnd - 1) / 2 + 1, SHORE.deckY - 0.25, 0);
    deck.receiveShadow = true;
    this.group.add(deck);

    const poolW = 11, poolL = 74;
    const poolShell = new THREE.Mesh(
      new THREE.BoxGeometry(poolW, 1.6, poolL),
      new THREE.MeshStandardMaterial({ color: 0xdfe6e4, roughness: 0.3 })
    );
    poolShell.position.set(16, SHORE.deckY - 0.85, 0);
    this.group.add(poolShell);

    this.poolMat = new THREE.MeshStandardMaterial({
      color: 0x2e7f93,
      roughness: 0.05,
      metalness: 0,
      envMapIntensity: 1.1,
      transparent: true,
      opacity: 0.94,
    });
    const poolWater = new THREE.Mesh(new THREE.PlaneGeometry(poolW - 0.5, poolL - 0.5), this.poolMat);
    poolWater.rotation.x = -Math.PI / 2;
    poolWater.position.set(16, SHORE.deckY - 0.12, 0);
    this.group.add(poolWater);

    // Cabana row and loungers, read only as silhouettes from the sea.
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8d7a60, roughness: 0.85 });
    const canvasMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d2, roughness: 0.9 });
    for (let i = -4; i <= 4; i++) {
      const z = i * 15 + (rnd() - 0.5) * 2;
      const lounger = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.22, 0.75), woodMat);
      lounger.position.set(23.5, SHORE.deckY + 0.3, z);
      lounger.rotation.z = -0.1;
      lounger.castShadow = true;
      this.group.add(lounger);
      if (i % 2 === 0) {
        const umb = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.3, 6), canvasMat);
        umb.position.set(23.5, SHORE.deckY + 1.15, z + 1.7);
        umb.castShadow = true;
        this.group.add(umb);
      }
    }
  }

  _buildPines() {
    // Korean black pine grove behind the berm, as in the real Gangmun dunes.
    const COUNT = 150;
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.3, 7.2, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3b2e, roughness: 0.95 });
    const canopyGeo = new THREE.IcosahedronGeometry(1, 1);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2f4432, roughness: 0.92, flatShading: true });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, COUNT);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, COUNT * 3);
    trunks.castShadow = canopies.castShadow = true;
    trunks.receiveShadow = canopies.receiveShadow = true;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    let ci = 0;
    for (let i = 0; i < COUNT; i++) {
      // Two bands flanking the hotel, plus a thin strip behind the sand.
      const band = rnd();
      let z, x;
      // Two groves flanking the hotel, plus a thin line along the dune crest.
      if (band < 0.44) { z = -78 - rnd() * 520; x = 24 + rnd() * 12; }
      else if (band < 0.88) { z = 78 + rnd() * 520; x = 24 + rnd() * 12; }
      else { z = (rnd() < 0.5 ? -1 : 1) * (150 + rnd() * 900); x = 30 + rnd() * 8; }

      const h = 0.8 + rnd() * 0.55;
      const y = SHORE.sandCrestY;
      e.set((rnd() - 0.5) * 0.14, rnd() * 6.28, (rnd() - 0.5) * 0.18);
      q.setFromEuler(e);
      p.set(x, y + 3.6 * h, z);
      s.set(1, h, 1);
      m.compose(p, q, s);
      trunks.setMatrixAt(i, m);

      const tiers = 3;
      for (let t = 0; t < tiers; t++) {
        const r = (3.4 - t * 0.75) * (0.8 + rnd() * 0.4);
        const cy = y + 5.2 * h + t * 1.5 * h;
        e.set(rnd() * 3, rnd() * 6.28, rnd() * 3);
        q.setFromEuler(e);
        p.set(x + (rnd() - 0.5) * 1.1, cy, z + (rnd() - 0.5) * 1.1);
        s.set(r, r * 0.52, r);
        m.compose(p, q, s);
        canopies.setMatrixAt(ci++, m);
      }
    }
    for (; ci < COUNT * 3; ci++) {
      m.compose(new THREE.Vector3(0, -999, 0), q, new THREE.Vector3(0.001, 0.001, 0.001));
      canopies.setMatrixAt(ci, m);
    }
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    this.group.add(trunks, canopies);
    this.pineMaterial = canopyMat;
  }

  _buildHeadlands() {
    // Rocky points closing the bay at both ends of the beach.
    const mat = new THREE.MeshStandardMaterial({ color: 0x5a5b52, roughness: 0.95, flatShading: true });
    for (const sign of [-1, 1]) {
      const g = new THREE.Group();
      for (let i = 0; i < 16; i++) {
        const r = 10 + rnd() * 26;
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), mat);
        rock.position.set(
          40 + rnd() * 95,
          -6 + rnd() * 9,
          sign * (700 + rnd() * 240)
        );
        rock.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
        rock.scale.y = 0.42 + rnd() * 0.4;
        rock.castShadow = true;
        g.add(rock);
      }
      this.group.add(g);
    }
    this.headlandMaterial = mat;
  }

  _buildRidge() {
    // Two ranges of real terrain inland. The sun sets behind them.
    this.ridgeMaterials = [];
    const ranges = [
      { x0: -420, depth: 4200, width: 11000, sx: 150, sz: 240, maxH: 520, seed: 1201, scale: 0.00052, rise: 1500 },
      { x0: -4200, depth: 7000, width: 20000, sx: 110, sz: 170, maxH: 1050, seed: 7742, scale: 0.00027, rise: 2600 },
    ];

    for (const cfg of ranges) {
      const noise = perlin2(cfg.seed);
      const warp = perlin2(cfg.seed + 31);
      const geo = new THREE.PlaneGeometry(cfg.depth, cfg.width, cfg.sx, cfg.sz);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);

      const forest = new THREE.Color(0x24301f);
      const upland = new THREE.Color(0x3b4536);
      const rock = new THREE.Color(0x6d6a62);

      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i) + cfg.x0 - cfg.depth / 2;  // world x (negative, inland)
        const lz = pos.getZ(i);

        // Domain warp keeps the crestlines from running in straight lines.
        const wx = warp(lx * cfg.scale * 0.5, lz * cfg.scale * 0.5) * 240;
        const wz = warp(lz * cfg.scale * 0.5 + 9.1, lx * cfg.scale * 0.5) * 240;

        let h = ridged(noise, (lx + wx) * cfg.scale, (lz + wz) * cfg.scale);
        // Lift it away from the coast rather than dropping a wall on the beach.
        const inland = smoothstep01((cfg.x0 - lx) / cfg.rise);
        // A slow envelope so the range has high massifs and low saddles.
        const envelope = 0.45 + 0.55 * (noise(lx * cfg.scale * 0.22, lz * cfg.scale * 0.22) * 0.5 + 0.5);
        h = Math.pow(h, 1.5) * cfg.maxH * inland * envelope;

        pos.setX(i, lx);
        pos.setY(i, h - 30);

        // Colour by height, with the treeline a little ragged.
        const jitter = noise(lx * 0.004, lz * 0.004) * 70;
        const t = clamp01((h + jitter - cfg.maxH * 0.22) / (cfg.maxH * 0.55));
        const col = forest.clone().lerp(upland, smoothstep01(t * 1.6)).lerp(rock, smoothstep01((t - 0.55) * 2.2));
        colors[i * 3] = col.r; colors[i * 3 + 1] = col.g; colors[i * 3 + 2] = col.b;
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.97, metalness: 0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.z = 0;
      mesh.receiveShadow = false;
      this.group.add(mesh);
      this.ridgeMaterials.push({ mat, base: new THREE.Color(0xffffff) });
    }
  }

  update(dt, sky) {
    // Ground tones follow the light: sand goes gold at low sun, blue at night.
    const warm = (this._warm ||= new THREE.Color()).setRGB(1, 1, 1).lerp(sky.sunColor, sky.twilight * 0.5);
    const night = (this._night ||= new THREE.Color(0x3d4553));
    const deepNight = (this._deep ||= new THREE.Color(0x14181f));
    const ridgeNight = (this._ridgeNight ||= new THREE.Color(0x0d1219));
    this.sandMaterial.color.copy(warm).lerp(night, sky.nightFactor * 0.82);
    this.sandMaterial.color.multiplyScalar(0.82);
    this.inlandMaterial.color.set(0x56594a).lerp(deepNight, sky.nightFactor * 0.85);
    this.pineMaterial.color.set(0x2f4432).lerp(new THREE.Color(0x101820), sky.nightFactor * 0.82);
    this.headlandMaterial.color.set(0x5a5b52).lerp(new THREE.Color(0x14171c), sky.nightFactor * 0.85);
    for (const r of this.ridgeMaterials) {
      r.mat.color.copy(r.base).lerp(ridgeNight, sky.nightFactor * 0.88);
    }
    this.poolMat.color.set(0x2e7f93).lerp(new THREE.Color(0x0d3f52), sky.nightFactor * 0.7);
  }
}

export { beachHeight };

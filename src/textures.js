/**
 * Procedural canvas textures. Everything ships with the page — no image files.
 * Each generator returns a THREE.CanvasTexture (or a small set of them).
 */

import * as THREE from 'three';
import { mulberry32 } from './rng.js';

const cache = new Map();
function memo(key, make) {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
}

function surface(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d') };
}

function finish(c, { repeat = [1, 1], srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/* ---------------------------------------------------------------- *
 * Noise helpers
 * ---------------------------------------------------------------- */

/** Tileable value noise sampled on a torus so edges wrap seamlessly. */
function valueNoise2D(seed, period) {
  const rnd = mulberry32(seed);
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const sm = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % period) + period) % period;
    const y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0], b = g[y0 * period + x1];
    const c = g[y1 * period + x0], d = g[y1 * period + x1];
    const u = sm(xf), v = sm(yf);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };
}

function fbm(noise, x, y, octaves, lac = 2, gain = 0.5) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lac;
  }
  return sum / norm;
}

/** Derive a tangent-space normal map from a grayscale height canvas. */
export function heightToNormal(heightCanvas, strength = 2.0) {
  const w = heightCanvas.width, h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const { c, g } = surface(w, h);
  const out = g.createImageData(w, h);
  const at = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * w + x) * 4;
      out.data[i] = (nx * 0.5 + 0.5) * 255;
      out.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      out.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function grayscaleTexture(c, repeat = [1, 1]) {
  return finish(c, { repeat, srgb: false });
}

/* ---------------------------------------------------------------- *
 * Wood — American walnut, quarter-sawn
 * ---------------------------------------------------------------- */

export function walnut({ size = 512, seed = 7, light = false, repeat = [1, 1] } = {}) {
  return memo(`walnut:${size}:${seed}:${light}:${repeat}`, () => {
    const { c, g } = surface(size, size);
    const base = light ? [122, 88, 58] : [86, 59, 39];
    g.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
    g.fillRect(0, 0, size, size);

    const n = valueNoise2D(seed, 16);
    const n2 = valueNoise2D(seed + 91, 64);
    const img = g.getImageData(0, 0, size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        // Long grain running along +Y, warped slightly by low-frequency noise.
        const warp = fbm(n, u * 3, v * 0.7, 3) * 1.9;
        const rings = Math.sin((u * 26 + warp * 6) * Math.PI) * 0.5 + 0.5;
        const fine = fbm(n2, u * 40, v * 3.5, 3);
        let k = Math.pow(rings, 2.2) * 0.42 + fine * 0.3;
        // occasional dark figure
        k += Math.pow(fbm(n, u * 6 + 3, v * 1.2, 2), 5) * 0.55;
        const shade = 1 - k * 0.52;
        const i = (y * size + x) * 4;
        d[i] = Math.min(255, base[0] * shade + 14 * fine);
        d[i + 1] = Math.min(255, base[1] * shade + 10 * fine);
        d[i + 2] = Math.min(255, base[2] * shade + 7 * fine);
        d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);

    // Height version for the normal map
    const hc = surface(size, size);
    const himg = hc.g.createImageData(size, size);
    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] * 0.3 + d[i + 1] * 0.5 + d[i + 2] * 0.2);
      const v = 255 - Math.min(255, lum * 1.6);
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = v;
      himg.data[i + 3] = 255;
    }
    hc.g.putImageData(himg, 0, 0);

    return {
      map: finish(c, { repeat }),
      normalMap: (() => { const t = heightToNormal(hc.c, 0.55); t.repeat.set(repeat[0], repeat[1]); return t; })(),
    };
  });
}

/* ---------------------------------------------------------------- *
 * Corridor carpet — chevron figure on a deep ground (Art Deco derived)
 * ---------------------------------------------------------------- */

export function chevronCarpet({ size = 512, repeat = [2, 24] } = {}) {
  return memo(`carpet:${size}:${repeat}`, () => {
    const { c, g } = surface(size, size);
    g.fillStyle = '#2b2a2d';
    g.fillRect(0, 0, size, size);

    // Chevron bands
    const band = size / 8;
    g.lineWidth = 3.5;
    for (let b = -1; b < 10; b++) {
      const y0 = b * band;
      g.strokeStyle = b % 2 === 0 ? 'rgba(146,124,80,0.55)' : 'rgba(104,88,58,0.42)';
      g.beginPath();
      for (let k = 0; k <= 8; k++) {
        const x = (k * size) / 8;
        const y = y0 + (k % 2 === 0 ? 0 : band * 0.5);
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      // ghosted second pass for depth
      g.strokeStyle = 'rgba(30,29,32,0.5)';
      g.lineWidth = 1.2;
      g.stroke();
      g.lineWidth = 3.5;
    }

    // Pile noise
    const n = valueNoise2D(31, 128);
    const img = g.getImageData(0, 0, size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const f = fbm(n, (x / size) * 90, (y / size) * 90, 2);
        const i = (y * size + x) * 4;
        const k = 0.82 + f * 0.36;
        d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
      }
    }
    g.putImageData(img, 0, 0);

    const hc = surface(size, size);
    const himg = hc.g.createImageData(size, size);
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] * 0.3 + d[i + 1] * 0.5 + d[i + 2] * 0.2;
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = Math.min(255, lum * 2.4);
      himg.data[i + 3] = 255;
    }
    hc.g.putImageData(himg, 0, 0);

    return {
      map: finish(c, { repeat }),
      normalMap: (() => { const t = heightToNormal(hc.c, 1.1); t.repeat.set(repeat[0], repeat[1]); return t; })(),
    };
  });
}

/** Plain cut-pile rug for the guest room. */
export function roomRug({ size = 256, repeat = [1, 1] } = {}) {
  return memo(`rug:${size}`, () => {
    const { c, g } = surface(size, size);
    g.fillStyle = '#6d6356';
    g.fillRect(0, 0, size, size);
    const n = valueNoise2D(77, 64);
    const img = g.getImageData(0, 0, size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const f = fbm(n, (x / size) * 60, (y / size) * 60, 3);
        const g2 = fbm(n, (x / size) * 7, (y / size) * 7, 2);
        const k = 0.78 + f * 0.3 + g2 * 0.16;
        const i = (y * size + x) * 4;
        d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
      }
    }
    g.putImageData(img, 0, 0);
    return { map: finish(c, { repeat }) };
  });
}

/* ---------------------------------------------------------------- *
 * Plaster / linen wall
 * ---------------------------------------------------------------- */

export function plaster({ size = 512, tint = [222, 213, 198], repeat = [1, 1], weave = 0.0 } = {}) {
  return memo(`plaster:${size}:${tint}:${repeat}:${weave}`, () => {
    const { c, g } = surface(size, size);
    const n = valueNoise2D(13, 32);
    const img = g.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        let k = 0.93 + fbm(n, u * 8, v * 8, 4) * 0.14;
        if (weave > 0) {
          const w = (Math.sin(x * Math.PI) * 0.5 + 0.5) * (Math.sin(y * Math.PI) * 0.5 + 0.5);
          k += (w - 0.25) * weave * 0.1;
        }
        const i = (y * size + x) * 4;
        d[i] = tint[0] * k; d[i + 1] = tint[1] * k; d[i + 2] = tint[2] * k; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const hc = surface(size, size);
    const himg = hc.g.createImageData(size, size);
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] * 0.3 + d[i + 1] * 0.5 + d[i + 2] * 0.2;
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = Math.min(255, lum * 1.15);
      himg.data[i + 3] = 255;
    }
    hc.g.putImageData(himg, 0, 0);
    return {
      map: finish(c, { repeat }),
      normalMap: (() => { const t = heightToNormal(hc.c, 0.35); t.repeat.set(repeat[0], repeat[1]); return t; })(),
    };
  });
}

/* ---------------------------------------------------------------- *
 * Travertine / honed limestone
 * ---------------------------------------------------------------- */

export function travertine({ size = 512, repeat = [1, 1] } = {}) {
  return memo(`trav:${size}:${repeat}`, () => {
    const { c, g } = surface(size, size);
    const n = valueNoise2D(53, 32);
    const n2 = valueNoise2D(97, 96);
    const img = g.createImageData(size, size);
    const d = img.data;
    const base = [207, 195, 174];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        // horizontal bedding planes
        const bed = fbm(n, u * 2.2, v * 9, 4);
        const vein = Math.pow(Math.abs(Math.sin((v * 7 + bed * 1.4) * Math.PI)), 7) * 0.35;
        const pores = Math.pow(fbm(n2, u * 26, v * 26, 2), 6) * 0.9;
        const k = 1 - vein - pores * 0.5 + (bed - 0.5) * 0.12;
        const i = (y * size + x) * 4;
        d[i] = base[0] * k; d[i + 1] = base[1] * k; d[i + 2] = base[2] * k; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return { map: finish(c, { repeat }) };
  });
}

/* ---------------------------------------------------------------- *
 * Bouclé / linen upholstery
 * ---------------------------------------------------------------- */

export function boucle({ size = 256, tint = [222, 213, 199], repeat = [3, 3] } = {}) {
  return memo(`boucle:${size}:${tint}:${repeat}`, () => {
    const { c, g } = surface(size, size);
    const n = valueNoise2D(211, 64);
    const img = g.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        const loops = fbm(n, u * 48, v * 48, 3);
        const k = 0.84 + loops * 0.32;
        const i = (y * size + x) * 4;
        d[i] = tint[0] * k; d[i + 1] = tint[1] * k; d[i + 2] = tint[2] * k; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const hc = surface(size, size);
    const himg = hc.g.createImageData(size, size);
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] * 0.3 + d[i + 1] * 0.5 + d[i + 2] * 0.2;
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = Math.min(255, lum * 1.5);
      himg.data[i + 3] = 255;
    }
    hc.g.putImageData(himg, 0, 0);
    return {
      map: finish(c, { repeat }),
      normalMap: (() => { const t = heightToNormal(hc.c, 1.5); t.repeat.set(repeat[0], repeat[1]); return t; })(),
    };
  });
}

/* ---------------------------------------------------------------- *
 * Sand
 * ---------------------------------------------------------------- */

export function sand({ size = 512, repeat = [20, 20] } = {}) {
  return memo(`sand:${size}:${repeat}`, () => {
    const { c, g } = surface(size, size);
    const n = valueNoise2D(401, 64);
    const n2 = valueNoise2D(402, 16);
    const img = g.createImageData(size, size);
    const d = img.data;
    const base = [206, 190, 166];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        const grain = fbm(n, u * 70, v * 70, 3);
        const ripple = fbm(n2, u * 5, v * 14, 2);
        const k = 0.86 + grain * 0.22 + (ripple - 0.5) * 0.14;
        const i = (y * size + x) * 4;
        d[i] = base[0] * k; d[i + 1] = base[1] * k; d[i + 2] = base[2] * k; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const hc = surface(size, size);
    const himg = hc.g.createImageData(size, size);
    for (let i = 0; i < d.length; i += 4) {
      const lum = d[i] * 0.3 + d[i + 1] * 0.5 + d[i + 2] * 0.2;
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = Math.min(255, lum * 1.3);
      himg.data[i + 3] = 255;
    }
    hc.g.putImageData(himg, 0, 0);
    return {
      map: finish(c, { repeat }),
      normalMap: (() => { const t = heightToNormal(hc.c, 0.8); t.repeat.set(repeat[0], repeat[1]); return t; })(),
    };
  });
}

/* ---------------------------------------------------------------- *
 * Sprites
 * ---------------------------------------------------------------- */

/** Soft cumulus puff used for billboard clouds. */
export function cloudSprite(seed = 1) {
  return memo(`cloud:${seed}`, () => {
    const S = 256;
    const { c, g } = surface(S, S);
    const rnd = mulberry32(seed * 7919 + 13);
    g.clearRect(0, 0, S, S);
    const puffs = 16 + Math.floor(rnd() * 8);
    for (let i = 0; i < puffs; i++) {
      const t = i / puffs;
      const cx = S * (0.14 + t * 0.72) + (rnd() - 0.5) * S * 0.1;
      const lift = Math.sin(t * Math.PI);
      const cy = S * (0.62 - lift * 0.2) + (rnd() - 0.5) * S * 0.08;
      const r = S * (0.07 + lift * 0.16) * (0.7 + rnd() * 0.6);
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.72)');
      grd.addColorStop(0.5, 'rgba(255,255,255,0.34)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
    }
    // erase the hard bottom so it reads as a flat cloud base
    g.globalCompositeOperation = 'destination-out';
    const fade = g.createLinearGradient(0, S * 0.68, 0, S * 0.9);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,0.85)');
    g.fillStyle = fade;
    g.fillRect(0, S * 0.6, S, S * 0.4);
    g.globalCompositeOperation = 'source-over';
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** Round soft dot, used for stars and snow. */
export function dotSprite(hardness = 0.25) {
  return memo(`dot:${hardness}`, () => {
    const S = 64;
    const { c, g } = surface(S, S);
    const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(hardness, 'rgba(255,255,255,0.85)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** Engraved brass room-number plate. */
export function numberPlate(text) {
  return memo(`plate:${text}`, () => {
    const W = 256, H = 128;
    const { c, g } = surface(W, H);
    const grd = g.createLinearGradient(0, 0, W, H);
    grd.addColorStop(0, '#caa460');
    grd.addColorStop(0.45, '#a8863f');
    grd.addColorStop(0.6, '#dbbd7e');
    grd.addColorStop(1, '#8d6f31');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, H);
    // brushed streaks
    g.globalAlpha = 0.12;
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = i % 2 ? '#fff' : '#4a3a16';
      g.lineWidth = Math.random() * 1.4;
      const y = Math.random() * H;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + (Math.random() - 0.5) * 4); g.stroke();
    }
    g.globalAlpha = 1;
    g.font = '600 62px "Cormorant Garamond", Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(52,38,12,0.85)';
    g.fillText(text, W / 2, H / 2 + 3);
    g.fillStyle = 'rgba(255,240,205,0.5)';
    g.fillText(text, W / 2, H / 2 + 1.2);
    return finish(c, { repeat: [1, 1] });
  });
}

/** Framed abstract seascape for the guest room wall. */
export function seascapeArt(seed = 3) {
  return memo(`art:${seed}`, () => {
    const W = 512, H = 352;
    const { c, g } = surface(W, H);
    const sky = g.createLinearGradient(0, 0, 0, H * 0.62);
    sky.addColorStop(0, '#d9cbb4');
    sky.addColorStop(1, '#efe4d2');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H * 0.62);
    const sea = g.createLinearGradient(0, H * 0.62, 0, H);
    sea.addColorStop(0, '#7e8c8c');
    sea.addColorStop(1, '#49595f');
    g.fillStyle = sea;
    g.fillRect(0, H * 0.62, W, H * 0.38);
    const n = valueNoise2D(seed * 31, 32);
    const img = g.getImageData(0, 0, W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const k = 0.9 + fbm(n, (x / W) * 7, (y / H) * 22, 3) * 0.22;
        const i = (y * W + x) * 4;
        d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
      }
    }
    g.putImageData(img, 0, 0);
    return finish(c, { repeat: [1, 1] });
  });
}

/** Distant town for the city-view window: hills and a low-rise band. */
export function cityBackdrop() {
  return memo('city:base', () => {
    const W = 1024, H = 512;
    const { c, g } = surface(W, H);
    const rnd = mulberry32(99);
    g.fillStyle = 'rgba(0,0,0,0)';
    g.clearRect(0, 0, W, H);
    for (let layer = 2; layer >= 0; layer--) {
      const baseY = H * (0.52 + layer * 0.07);
      const amp = 46 - layer * 12;
      g.beginPath();
      g.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) {
        const y = baseY - Math.sin(x * 0.004 + layer * 2.1) * amp - Math.sin(x * 0.011 + layer) * amp * 0.4;
        g.lineTo(x, y);
      }
      g.lineTo(W, H);
      g.closePath();
      const v = 54 + layer * 26;
      g.fillStyle = `rgb(${v},${v + 6},${v + 2})`;
      g.fill();
    }
    g.fillStyle = 'rgb(44,44,48)';
    for (let x = 0; x < W; x += 6) {
      const h = 10 + rnd() * 46;
      g.fillRect(x, H * 0.72 - h, 5, h + 60);
    }
    return finish(c, { repeat: [1, 1] });
  });
}

/** The same town after dark: window lights only, to lay over the silhouette. */
export function cityLights() {
  return memo('city:lights', () => {
    const W = 1024, H = 512;
    const { c, g } = surface(W, H);
    const rnd = mulberry32(1771);
    g.clearRect(0, 0, W, H);
    for (let i = 0; i < 1500; i++) {
      const x = rnd() * W;
      const y = H * 0.72 - rnd() * 52;
      g.fillStyle = `rgba(255,${190 + rnd() * 50},${130 + rnd() * 60},${0.18 + rnd() * 0.5})`;
      g.fillRect(x, y, 1.6, 2);
    }
    // a few street runs
    for (let i = 0; i < 5; i++) {
      const y = H * 0.70 + rnd() * 34;
      for (let x = rnd() * 200; x < W; x += 7 + rnd() * 5) {
        g.fillStyle = `rgba(255,214,160,${0.25 + rnd() * 0.4})`;
        g.fillRect(x, y, 2, 2);
      }
    }
    return finish(c, { repeat: [1, 1] });
  });
}


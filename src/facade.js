/**
 * Image-backed exterior.
 *
 * The building is a photograph or render rather than geometry. Everything
 * interactive — the floor band, the lit windows, the hover test — is computed
 * from a four-point calibration of where the guest floors sit in that image,
 * so swapping the picture is a matter of four corners and two counts.
 *
 * Calibration corners are given in normalised image coordinates (0..1, origin
 * top-left), clockwise from the top-left corner of the guest-floor block.
 *
 * `zoom` and `center` frame the picture without cutting the file: the image is
 * scaled past cover and positioned so `center` lands at the middle of the
 * view, which is how far to push in on the building.
 */

import { damp, clamp } from './anim.js';

/* ------------------------------------------------------------------ *
 * Homography: unit square -> quadrilateral (Heckbert's formulation)
 * ------------------------------------------------------------------ */

function unitSquareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;

  // An affine mapping is the degenerate case and needs no perspective terms.
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0, 0];
  }

  const dx1 = x1 - x2, dx2 = x3 - x2;
  const dy1 = y1 - y2, dy2 = y3 - y2;
  const den = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(den) < 1e-12) {
    return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0, 0];
  }
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [
    x1 - x0 + g * x1, x3 - x0 + h * x3, x0,
    y1 - y0 + g * y1, y3 - y0 + h * y3, y0,
    g, h,
  ];
}

/** Map (u, v) in the unit square to a point in the quad. */
function project(H, u, v) {
  const [a, b, c, d, e, f, g, h] = H;
  const w = g * u + h * v + 1;
  return [(a * u + b * v + c) / w, (d * u + e * v + f) / w];
}

/** Map a point in the quad back to (u, v). Returns null outside the quad. */
function unproject(H, x, y) {
  const [a, b, c, d, e, f, g, h] = H;
  // Solve the 2x2 system that falls out of the projective relations.
  const A = a - g * x, B = b - h * x, C = x - c;
  const D = d - g * y, E = e - h * y, F = y - f;
  const det = A * E - B * D;
  if (Math.abs(det) < 1e-12) return null;
  const u = (C * E - B * F) / det;
  const v = (A * F - C * D) / det;
  return [u, v];
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export class FacadeView {
  /**
   * @param {HTMLElement} root container the view fills
   * @param {{onPickFloor:(floor:number)=>void, onHoverFloor:(floor:number|null, anchor:{x:number,y:number}|null)=>void}} handlers
   */
  constructor(root, handlers = {}) {
    this.root = root;
    this.h = handlers;
    this.cal = null;
    this.inventory = null;
    this.hoverFloor = null;
    this.bandFloor = null;
    this.bandV = 0.5;
    this.bandOpacity = 0;
    this.imageRect = { x: 0, y: 0, w: 1, h: 1 };

    this.img = new Image();
    this.img.alt = '';
    this.img.className = 'facade-image';
    this.img.addEventListener('load', () => this.layout());
    this.img.decoding = 'async';
    this.root.appendChild(this.img);

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'facade-overlay');
    this.svg.setAttribute('preserveAspectRatio', 'none');
    this.root.appendChild(this.svg);

    this.lights = document.createElementNS(SVG_NS, 'g');
    this.lights.setAttribute('class', 'facade-lights');
    this.svg.appendChild(this.lights);

    this.scrim = document.createElementNS(SVG_NS, 'path');
    this.scrim.setAttribute('class', 'facade-scrim');
    this.scrim.setAttribute('fill-rule', 'evenodd');
    this.svg.appendChild(this.scrim);

    this.band = document.createElementNS(SVG_NS, 'polygon');
    this.band.setAttribute('class', 'facade-band');
    this.svg.appendChild(this.band);

    this._onMove = (e) => this._pointer(e.clientX, e.clientY);
    this._onLeave = () => this._pointer(-1, -1);
    this._onClick = () => {
      if (this.hoverFloor) this.h.onPickFloor?.(this.hoverFloor);
    };
  }

  /** @param {{src:string, floors:number, bays:number, quad:number[][], windowInset?:number[]}} cal */
  setCalibration(cal) {
    this.cal = cal;
    this.H = unitSquareToQuad(cal.quad);
    this.Hinv = cal.quad;
    this.img.src = cal.src;
    this._buildLights();
    this.layout();
  }

  setInventory(inventory) {
    this.inventory = inventory;
    this._paintLights();
  }

  clearInventory() {
    this.inventory = null;
    this.hoverFloor = null;
    this.bandFloor = null;
    this._paintLights();
  }

  show() {
    this.root.hidden = false;
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerleave', this._onLeave);
    this.root.addEventListener('click', this._onClick);
    this.layout();
  }

  hide() {
    this.root.hidden = true;
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerleave', this._onLeave);
    this.root.removeEventListener('click', this._onClick);
    this.hoverFloor = null;
  }

  /* ---------------- geometry ---------------- */

  /**
   * Where the image actually lands inside the container. The overlay has to
   * follow object-fit: cover, or every polygon is off.
   */
  layout() {
    const r = this.root.getBoundingClientRect();
    const nw = this.img.naturalWidth || 16;
    const nh = this.img.naturalHeight || 9;
    const zoom = this.cal?.zoom ?? 1;
    const [cu, cv] = this.cal?.center ?? [0.5, 0.5];
    const scale = Math.max(r.width / nw, r.height / nh) * zoom;
    const w = nw * scale, h = nh * scale;
    // Put `center` at the middle of the view, then hold the image over the
    // container so no edge pulls inside it.
    let x = r.width / 2 - cu * w;
    let y = r.height / 2 - cv * h;
    x = Math.min(0, Math.max(r.width - w, x));
    y = Math.min(0, Math.max(r.height - h, y));
    this.imageRect = { x, y, w, h };
    this.svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
    this.svg.setAttribute('width', r.width);
    this.svg.setAttribute('height', r.height);
    this._paintBand();
    this._placeLights();
  }

  /** Normalised image coordinates -> container pixels. */
  _toPx(u, v) {
    const [ix, iy] = project(this.H, u, v);
    return [this.imageRect.x + ix * this.imageRect.w, this.imageRect.y + iy * this.imageRect.h];
  }

  /** Container pixels -> unit square of the guest-floor block. */
  _toUnit(px, py) {
    const ix = (px - this.imageRect.x) / this.imageRect.w;
    const iy = (py - this.imageRect.y) / this.imageRect.h;
    return unproject(this.H, ix, iy);
  }

  /** Floor 1 is the lowest guest floor, so v runs from the bottom up. */
  _floorSpan(floor) {
    const n = this.cal.floors;
    return [1 - floor / n, 1 - (floor - 1) / n];
  }

  _polygon(u0, v0, u1, v1) {
    return [
      this._toPx(u0, v0), this._toPx(u1, v0),
      this._toPx(u1, v1), this._toPx(u0, v1),
    ].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  }

  /* ---------------- lights ---------------- */

  _buildLights() {
    this.lights.replaceChildren();
    this.lightCells = [];
    const { floors, bays } = this.cal;
    for (let f = 1; f <= floors; f++) {
      for (let b = 0; b < bays; b++) {
        const el = document.createElementNS(SVG_NS, 'polygon');
        el.setAttribute('class', 'facade-light');
        el.style.opacity = '0';
        this.lights.appendChild(el);
        this.lightCells.push({ el, floor: f, bay: b });
      }
    }
  }

  _placeLights() {
    if (!this.cal) return;
    const [iu, iv] = this.cal.windowInset || [0.17, 0.26];
    const { bays } = this.cal;
    for (const cell of this.lightCells) {
      const [v0, v1] = this._floorSpan(cell.floor);
      const u0 = (cell.bay + iu) / bays;
      const u1 = (cell.bay + 1 - iu) / bays;
      const dv = (v1 - v0) * iv;
      cell.el.setAttribute('points', this._polygon(u0, v0 + dv, u1, v1 - dv));
    }
  }

  _paintLights() {
    if (!this.cal) return;
    const lit = new Set();
    if (this.inventory) {
      for (const room of this.inventory.rooms) {
        if (room.ocean && room.available) lit.add(`${room.floor}:${room.bay}`);
      }
    }
    for (const cell of this.lightCells) {
      cell.el.style.opacity = lit.has(`${cell.floor}:${cell.bay}`) ? '1' : '0';
    }
  }

  /* ---------------- hover ---------------- */

  _pointer(px, py) {
    if (!this.cal || !this.inventory) return;
    const r = this.root.getBoundingClientRect();
    const uv = this._toUnit(px - r.left, py - r.top);
    let floor = null;
    if (uv) {
      const [u, v] = uv;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        floor = clamp(Math.ceil((1 - v) * this.cal.floors), 1, this.cal.floors);
        if (!this.inventory.floorsWithAvailability.includes(floor)) floor = null;
      }
    }
    if (floor !== this.hoverFloor) {
      this.hoverFloor = floor;
      this.root.style.cursor = floor ? 'pointer' : 'default';
      if (floor) this.bandFloor = floor;
    }
    if (floor) {
      const [v0, v1] = this._floorSpan(floor);
      const [ax, ay] = this._toPx(1, (v0 + v1) / 2);
      this.h.onHoverFloor?.(floor, { x: ax + r.left, y: ay + r.top });
    } else {
      this.h.onHoverFloor?.(null, null);
    }
  }

  /* ---------------- frame ---------------- */

  update(dt) {
    if (!this.cal) return;
    const target = this.hoverFloor;
    if (target) {
      const [v0, v1] = this._floorSpan(target);
      this.bandV = damp(this.bandV, (v0 + v1) / 2, 14, dt);
      this.bandOpacity = damp(this.bandOpacity, 1, 10, dt);
    } else {
      this.bandOpacity = damp(this.bandOpacity, 0, 9, dt);
    }
    this._paintBand();
  }

  _paintBand() {
    if (!this.cal || !this.img.naturalWidth) return;
    const visible = this.bandOpacity > 0.004;
    this.band.style.opacity = visible ? String(this.bandOpacity) : '0';
    this.scrim.style.opacity = visible ? String(this.bandOpacity) : '0';
    if (!visible) return;

    const half = 0.5 / this.cal.floors;
    const v0 = clamp(this.bandV - half, 0, 1);
    const v1 = clamp(this.bandV + half, 0, 1);
    this.band.setAttribute('points', this._polygon(0, v0, 1, v1));

    // The scrim is the whole block with the chosen row cut out of it, so the
    // row lifts without the rest of the building going flat.
    const outer = this._polygon(0, 0, 1, 1).split(' ');
    const inner = this._polygon(0, v0, 1, v1).split(' ');
    const toPath = (pts) => `M${pts.join('L')}Z`;
    this.scrim.setAttribute('d', `${toPath(outer)} ${toPath(inner)}`);
  }
}

export { unitSquareToQuad, project, unproject };

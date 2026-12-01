/**
 * Real KST clock + solar position for the hotel's location.
 *
 * The sun's position depends only on the UTC instant and the lat/lon, so it is
 * automatically correct for Korea regardless of the viewer's own time zone.
 * KST wall-clock time (fixed UTC+9, no DST) is used for the clock readout and
 * for deciding the season.
 */

import { LOCATION } from './config.js';

const RAD = Math.PI / 180;

/** Optional preview overrides from the URL: ?t=19.5 (KST hour), ?d=2026-07-15 */
function previewOverrides() {
  if (typeof location === 'undefined') return {};
  const q = new URLSearchParams(location.search);
  const out = {};
  const t = parseFloat(q.get('t'));
  if (Number.isFinite(t)) out.hour = ((t % 24) + 24) % 24;
  const d = q.get('d');
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) out.date = d;
  return out;
}

const OVERRIDE = previewOverrides();

/** The instant to render, as a Date. Honours ?t / ?d previews. */
export function renderInstant(now = new Date()) {
  if (OVERRIDE.hour === undefined && !OVERRIDE.date) return now;
  // Build a UTC instant whose KST wall clock matches the requested values.
  const kstNow = kstParts(now);
  const [y, m, d] = OVERRIDE.date
    ? OVERRIDE.date.split('-').map(Number)
    : [kstNow.year, kstNow.month, kstNow.day];
  const h = OVERRIDE.hour !== undefined ? OVERRIDE.hour : kstNow.hourFloat;
  const utcMs = Date.UTC(y, m - 1, d, 0, 0, 0) + (h - LOCATION.tzOffsetHours) * 3600000;
  return new Date(utcMs);
}

export function isPreview() {
  return OVERRIDE.hour !== undefined || !!OVERRIDE.date;
}

/** KST calendar/clock parts for a given instant. */
export function kstParts(date) {
  const shifted = new Date(date.getTime() + LOCATION.tzOffsetHours * 3600000);
  const hourFloat =
    shifted.getUTCHours() +
    shifted.getUTCMinutes() / 60 +
    shifted.getUTCSeconds() / 3600;
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    hourFloat,
    weekday: shifted.getUTCDay(),
  };
}

export function formatKst(date) {
  const p = kstParts(date);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const ampm = p.hour < 12 ? '오전' : '오후';
  return `${ampm} ${h12}:${String(p.minute).padStart(2, '0')}`;
}

/** December–February in KST. */
export function isWinter(date) {
  const m = kstParts(date).month;
  return m === 12 || m === 1 || m === 2;
}

/**
 * NOAA solar position. Returns altitude and azimuth in radians
 * (azimuth measured clockwise from true north).
 */
export function solarPosition(date, latDeg = LOCATION.lat, lonDeg = LOCATION.lon) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;

  const L0 = (280.46646 + 36000.76983 * T + 0.0003032 * T * T) % 360;
  const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * RAD;
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * M) +
    0.000289 * Math.sin(3 * M);
  const trueLong = L0 + C;
  const omega = (125.04 - 1934.136 * T) * RAD;
  const lambda = (trueLong - 0.00569 - 0.00478 * Math.sin(omega)) * RAD;

  const eps0 = 23.439291 - 0.0130042 * T - 1.64e-7 * T * T;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * RAD;

  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));

  // Equation of time, minutes
  const y = Math.tan(eps / 2) ** 2;
  const e = 0.016708634 - 0.000042037 * T - 1.267e-7 * T * T;
  const l0r = L0 * RAD;
  const eot =
    (4 *
      (y * Math.sin(2 * l0r) -
        2 * e * Math.sin(M) +
        4 * e * y * Math.sin(M) * Math.cos(2 * l0r) -
        0.5 * y * y * Math.sin(4 * l0r) -
        1.25 * e * e * Math.sin(2 * M))) /
    RAD;

  const utcMinutes =
    date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const trueSolarTime = (utcMinutes + eot + 4 * lonDeg + 1440) % 1440;
  let ha = trueSolarTime / 4 - 180;
  if (ha < -180) ha += 360;

  const haR = ha * RAD;
  const latR = latDeg * RAD;
  const cosZ = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(haR);
  const altitude = Math.PI / 2 - Math.acos(Math.min(1, Math.max(-1, cosZ)));

  let az = Math.atan2(
    Math.sin(haR),
    Math.cos(haR) * Math.sin(latR) - Math.tan(decl) * Math.cos(latR)
  );
  az = (az / RAD + 180 + 360) % 360;

  return { altitude, azimuth: az * RAD, declination: decl, altitudeDeg: altitude / RAD };
}

/**
 * Compass azimuth + altitude -> world direction.
 * East = +X, North = -Z, Up = +Y.
 */
export function toWorldDirection(azimuth, altitude, out = { x: 0, y: 0, z: 0 }) {
  const ca = Math.cos(altitude);
  out.x = Math.sin(azimuth) * ca;
  out.y = Math.sin(altitude);
  out.z = -Math.cos(azimuth) * ca;
  return out;
}

/** Short human label for the current light. */
export function skyPhaseLabel(altitudeDeg) {
  if (altitudeDeg > 30) return '맑음';
  if (altitudeDeg > 8) return '햇살';
  if (altitudeDeg > 0.5) return '금빛';
  if (altitudeDeg > -5) return '노을';
  if (altitudeDeg > -12) return '박명';
  return '별밤';
}

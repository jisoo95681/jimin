/**
 * Deterministic room inventory.
 *
 * 13 floors x 20 rooms. Ocean-view rooms face +X (the sea), city-view rooms
 * face -X. Availability and price are a pure function of (stay, room), so the
 * same search always yields the same lit windows.
 */

import { HOTEL } from './config.js';
import { mulberry32, hashString } from './rng.js';

const KRW = new Intl.NumberFormat('ko-KR');

/** Room grade by floor and aspect. */
function grade(floor, ocean) {
  if (floor === 13) return ocean
    ? { name: '펜트하우스 스위트', capacity: 5, base: 1_480_000, size: 132, bed: '킹 1 + 소파베드' }
    : { name: '코너 스위트', capacity: 4, base: 980_000, size: 96, bed: '킹 1' };
  if (floor >= 11) return ocean
    ? { name: '주니어 스위트 오션', capacity: 4, base: 820_000, size: 78, bed: '킹 1' }
    : { name: '프리미어 시티', capacity: 3, base: 520_000, size: 54, bed: '퀸 2' };
  if (floor >= 7) return ocean
    ? { name: '프리미어 오션', capacity: 3, base: 620_000, size: 58, bed: '킹 1' }
    : { name: '디럭스 시티', capacity: 3, base: 420_000, size: 46, bed: '퀸 2' };
  return ocean
    ? { name: '디럭스 오션', capacity: 3, base: 480_000, size: 44, bed: '킹 1' }
    : { name: '수페리어 시티', capacity: 2, base: 330_000, size: 38, bed: '퀸 1' };
}

/** Peak-season and weekend multipliers for a given night. */
function nightMultiplier(date) {
  const m = date.getMonth() + 1;
  const dow = date.getDay();
  let k = 1;
  if (m === 7 || m === 8) k *= 1.38;          // 성수기
  else if (m === 12 || m === 1) k *= 1.16;    // 연말 / 해맞이
  else if (m === 5 || m === 6 || m === 9 || m === 10) k *= 1.05;
  if (dow === 5) k *= 1.22;                   // 금
  else if (dow === 6) k *= 1.3;               // 토
  return k;
}

export function nightsBetween(checkIn, checkOut) {
  const a = Date.UTC(checkIn.getFullYear(), checkIn.getMonth(), checkIn.getDate());
  const b = Date.UTC(checkOut.getFullYear(), checkOut.getMonth(), checkOut.getDate());
  return Math.max(1, Math.round((b - a) / 86400000));
}

/**
 * @param {{checkIn: Date, checkOut: Date, adults: number, children: number}} stay
 * @returns {{rooms: Array, byFloor: Map<number, Array>, floorsWithAvailability: number[], total: number, matching: number}}
 */
export function buildInventory(stay) {
  const nights = nightsBetween(stay.checkIn, stay.checkOut);
  const stayKey = `${stay.checkIn.toDateString()}|${nights}`;
  const guests = stay.adults + stay.children;

  // Average nightly multiplier across the stay.
  let mult = 0;
  for (let i = 0; i < nights; i++) {
    const d = new Date(stay.checkIn.getTime());
    d.setDate(d.getDate() + i);
    mult += nightMultiplier(d);
  }
  mult /= nights;

  const rooms = [];
  const byFloor = new Map();

  for (let floor = 1; floor <= HOTEL.floors; floor++) {
    const list = [];
    for (let side = 0; side < 2; side++) {
      const ocean = side === 0;
      for (let bay = 0; bay < HOTEL.roomsPerSide; bay++) {
        const number = floor * 100 + (ocean ? bay + 1 : bay + 11);
        const g = grade(floor, ocean);
        const rnd = mulberry32(hashString(`${stayKey}|${number}`));
        const roll = rnd();

        // Higher floors and ocean rooms sell out first.
        const scarcity = 0.30 + (floor / HOTEL.floors) * 0.22 + (ocean ? 0.1 : 0) + (mult - 1) * 0.3;
        const vacant = roll > scarcity;

        const floorPremium = 1 + (floor - 1) * 0.026;
        const jitter = 0.96 + rnd() * 0.09;
        const nightly = Math.round((g.base * floorPremium * mult * jitter) / 1000) * 1000;

        const fitsGuests = guests <= g.capacity && stay.children <= g.capacity - 1;
        const room = {
          number,
          floor,
          bay,
          ocean,
          type: g.name,
          capacity: g.capacity,
          size: g.size,
          bed: g.bed,
          nightly,
          total: nightly * nights,
          vacant,
          fitsGuests,
          /** Lit on the facade and bookable in the corridor. */
          available: vacant && fitsGuests,
        };
        rooms.push(room);
        list.push(room);
      }
    }
    byFloor.set(floor, list);
  }

  const floorsWithAvailability = [];
  for (const [floor, list] of byFloor) {
    if (list.some((r) => r.available)) floorsWithAvailability.push(floor);
  }

  return {
    nights,
    rooms,
    byFloor,
    floorsWithAvailability,
    total: rooms.length,
    matching: rooms.filter((r) => r.available).length,
  };
}

export function floorSummary(inventory, floor) {
  const list = inventory.byFloor.get(floor) || [];
  const open = list.filter((r) => r.available);
  if (!open.length) return null;
  const avg = Math.round(open.reduce((s, r) => s + r.nightly, 0) / open.length / 1000) * 1000;
  const min = Math.min(...open.map((r) => r.nightly));
  const types = [...new Set(open.map((r) => r.type))];
  return {
    floor,
    count: open.length,
    avgNightly: avg,
    minNightly: min,
    types,
    oceanCount: open.filter((r) => r.ocean).length,
  };
}

export const won = (n) => `₩${KRW.format(n)}`;

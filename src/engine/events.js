/**
 * The world strikes back. Every few decades something happens that no brain
 * can prevent, only adapt to. Events hit matching places in every homeland, so
 * they are fair, except a rebellion, which always hits whoever is largest.
 */
import { hash, chance } from './random.js';
import { SEA } from './map.js';

export const FIRST_EVENT = 20, EVENT_GAP = 22;      // years
const WINTER_DAYS = 15, SICK_DAYS = 12, IMMUNE = 255;
const PLAGUE_DAYS = 100;                             // no plague lasts longer than this
const REBEL_SUPPLY = 0.6, REBEL_STEPS = 6, REBEL_LEAST = 12;

export function runEvents(war) {
  const { map, day, daysPerYear } = war;
  war.happened = null;
  if (war.winterLeft > 0) war.winterLeft--;
  if (war.plague) spreadPlague(war);
  if (!war.events || day % daysPerYear !== 0) return;
  const year = day / daysPerYear;
  if (year < FIRST_EVENT || (year - FIRST_EVENT) % EVENT_GAP !== 0) return;

  const biggest = war.land.indexOf(Math.max(...war.land));
  const share = war.land[biggest] / map.tiles.length;
  const tooBig = share > 1 / map.sides + 0.1;
  const pick = hash(map.seed, year, 90) % 4;
  // A side that has grown too large risks revolt instead of the planned event half the time.
  if (pick === 3 || (tooBig && hash(map.seed, year, 91) % 2)) { if (tooBig && rebel(war, biggest)) return; }
  if (pick === 0) startPlague(war, year);
  else if (pick === 1) flood(war);
  else { war.winterLeft = WINTER_DAYS; war.happened = { kind: 'winter', side: -1, tile: -1 }; }
}

function startPlague(war, year) {
  const { map } = war;
  let place = 0;
  for (let i = 0; ; i++) {
    place = map.tiles[hash(map.seed, year, 92, i) % map.tiles.length];
    if (map.images.every((image) => image[place] >= 0 && war.owner[image[place]] >= 0) || i > 500) break;
  }
  war.sick.fill(0);
  for (const image of map.images) if (image[place] >= 0) war.sick[image[place]] = SICK_DAYS;
  war.plague = true;
  war.plagueEnds = war.day + PLAGUE_DAYS;
  war.plagueDead = 0;
  war.happened = { kind: 'plague', side: -1, tile: place };
}

/** Plague jumps between neighbours, and much faster along the roads that troops are marching. */
function spreadPlague(war) {
  const { map, sick, owner, troops, order, key = map.key } = war;
  const caught = [];
  let active = 0;
  for (const t of map.tiles) {
    if (sick[t] > 0 && sick[t] < IMMUNE) {
      active++;
      const dead = Math.floor(troops[t] * 0.11);
      troops[t] -= dead;
      war.plagueDead += dead;
      continue;
    }
    if (sick[t] === IMMUNE || owner[t] < 0) continue;
    let danger = 0;
    for (let d = 0; d < 6; d++) {
      const n = map.near[t * 6 + d];
      if (n < 0 || sick[n] === 0 || sick[n] === IMMUNE) continue;
      danger += order[n] >= 0 && map.near[n * 6 + order[n]] === t ? 5 : 1;
    }
    if (danger && chance(key[t], war.day, 93) < danger * 0.045) caught.push(t);
  }
  for (const t of map.tiles) if (sick[t] > 0 && sick[t] < IMMUNE && --sick[t] === 0) sick[t] = IMMUNE;
  for (const t of caught) sick[t] = SICK_DAYS;
  if ((!active && !caught.length) || war.day >= war.plagueEnds) { war.plague = false; sick.fill(0); }
}

function flood(war) {
  const { map, troops, owner } = war;
  let hit = 0;
  for (const t of map.tiles) {
    let wet = map.coastal[t];
    for (let d = 0; d < 6 && !wet; d++) { const n = map.near[t * 6 + d]; wet = n >= 0 && map.terrain[n] !== SEA && map.coastal[n]; }
    if (!wet) continue;
    if (owner[t] >= 0) hit++;
    troops[t] = Math.max(1, Math.floor(troops[t] * 0.25));
  }
  war.happened = { kind: 'flood', side: -1, tile: -1, tiles: hit };
}

/** Badly supplied land far from the capital throws out its rulers and becomes wild again. */
function rebel(war, side) {
  const { map, owner, supply, troops } = war;
  let start = -1;
  for (const t of map.tiles) {
    if (owner[t] !== side || supply[t] > REBEL_SUPPLY || map.home[t] === side) continue;
    if (start < 0 || supply[t] < supply[start] || (supply[t] === supply[start] && map.key[t] > map.key[start])) start = t;
  }
  if (start < 0) return false;
  const steps = new Map([[start, 0]]);
  for (const [t, step] of steps) {
    if (step === REBEL_STEPS) continue;
    for (let d = 0; d < 6; d++) {
      const n = map.near[t * 6 + d];
      if (n >= 0 && owner[n] === side && !steps.has(n) && !war.capitals.includes(n)) steps.set(n, step + 1);
    }
  }
  if (steps.size < REBEL_LEAST) return false;
  for (const t of steps.keys()) { war.setWild(t); troops[t] = Math.max(70, troops[t]); }
  war.happened = { kind: 'rebellion', side, tile: start, tiles: steps.size };
  return true;
}

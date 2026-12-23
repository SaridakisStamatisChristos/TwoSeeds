/**
 * The battlefield: a hex map that looks exactly the same from both homelands.
 *
 * Turn the map by half a turn and it lands on itself, so neither side ever gets
 * better ground. If one side wins, its brains won it.
 */
import { hash, chance } from './random.js';

export const SEA = 0, PLAIN = 1, FOREST = 2, HILL = 3, CITY = 4;
export const TERRAIN_NAMES = ['sea', 'plain', 'forest', 'hills', 'city'];

/** How much harder a tile is to capture, how many troops it raises, and how slowly supplies cross it. */
export const DEFENCE = [0, 1.1, 1.3, 1.55, 1.45];
export const GROWTH = [0, 4, 3, 2, 14];
export const TRAVEL = [0, 2, 3, 4, 1];

/** Column/row steps in the order E, NE, NW, W, SW, SE. Direction d + 3 is the opposite of d. */
const STEP_EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const STEP_ODD = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

const smooth = (t) => t * t * (3 - 2 * t);

/** Smooth random hills and valleys, made by blending random values on a coarse grid. */
function noise(x, y, seed) {
  const cx = Math.floor(x), cy = Math.floor(y);
  const fx = smooth(x - cx), fy = smooth(y - cy);
  const top = chance(seed, cx, cy) * (1 - fx) + chance(seed, cx + 1, cy) * fx;
  const low = chance(seed, cx, cy + 1) * (1 - fx) + chance(seed, cx + 1, cy + 1) * fx;
  return top * (1 - fy) + low * fy;
}

function neighbourTable(width, height) {
  const table = new Int32Array(width * height * 6).fill(-1);
  for (let row = 0; row < height; row++) {
    const steps = row & 1 ? STEP_ODD : STEP_EVEN;
    for (let col = 0; col < width; col++) {
      for (let d = 0; d < 6; d++) {
        const c = col + steps[d][0], r = row + steps[d][1];
        if (c >= 0 && c < width && r >= 0 && r < height) table[(row * width + col) * 6 + d] = r * width + c;
      }
    }
  }
  return table;
}

/** Keep the largest piece of land and flood every island. Returns its size. */
function keepMainland(terrain, near) {
  const piece = new Int32Array(terrain.length);
  let best = 0, bestSize = 0, pieces = 0;
  for (let start = 0; start < terrain.length; start++) {
    if (terrain[start] === SEA || piece[start]) continue;
    const queue = [start];
    piece[start] = ++pieces;
    for (let q = 0; q < queue.length; q++) {
      for (let d = 0; d < 6; d++) {
        const n = near[queue[q] * 6 + d];
        if (n >= 0 && terrain[n] !== SEA && !piece[n]) { piece[n] = pieces; queue.push(n); }
      }
    }
    if (queue.length > bestSize) { best = pieces; bestSize = queue.length; }
  }
  for (let t = 0; t < terrain.length; t++) if (piece[t] !== best) terrain[t] = SEA;
  return bestSize;
}

function cityName(key) {
  const pick = (list, salt) => list[hash(key, salt) % list.length];
  const name = pick(['Ka', 'Ve', 'Mo', 'Ty', 'Lo', 'Bre', 'Dra', 'Is', 'Ne', 'Or', 'Pha', 'Sel', 'Tha', 'Ul', 'Hal', 'Gor'], 1)
    + pick(['ra', 'lo', 'mi', 've', 'sta', 'ndo', 'ri', 'ke', 'tho', 'la'], 2)
    + pick(['s', 'n', 'ra', 'th', 'ne', 'm', 'dos', 'x', 'polis', 'gate'], 3);
  return name;
}

/**
 * Build a map. `homes` are the two seed numbers. Swapping them gives the same
 * map turned by half a turn, down to the city names and every later dice roll.
 */
export function createMap(width, height, homes, mapNumber = 1) {
  const count = width * height;
  const near = neighbourTable(width, height);
  const [low, high] = homes[0] < homes[1] ? homes : [homes[1], homes[0]];
  const turn = (t) => count - 1 - t;

  for (let attempt = 0; ; attempt++) {
    const seed = hash(low, high, mapNumber, attempt);
    const land = new Float64Array(count), wood = new Float64Array(count);
    for (let t = 0; t < count; t++) {
      const row = Math.floor(t / width), col = t % width;
      const x = col + (row & 1) / 2, y = row * 0.875;
      land[t] = noise(x / 11, y / 11, seed) + noise(x / 5, y / 5, seed + 1) * 0.5 + noise(x / 2.5, y / 2.5, seed + 2) * 0.2;
      wood[t] = noise(x / 7, y / 7, seed + 3) + noise(x / 3, y / 3, seed + 4) * 0.4;
      // Pull the map's rim under water so the land has a coastline.
      const rim = Math.min(x + 1, width - 0.5 - x + 1, row + 1, height - row);
      if (rim < 4) land[t] -= (4 - rim) * 0.22;
    }
    const level = (field, part) => Float64Array.from(field).sort()[Math.floor(count * part)];
    for (const field of [land, wood]) {
      for (let t = 0; t < count / 2; t++) field[t] = field[turn(t)] = field[t] + field[turn(t)];
    }
    const coast = level(land, 0.15), peak = level(land, 0.88), thicket = level(wood, 0.76);
    const terrain = new Uint8Array(count);
    for (let t = 0; t < count; t++) {
      terrain[t] = land[t] <= coast ? SEA : land[t] > peak ? HILL : wood[t] > thicket ? FOREST : PLAIN;
    }

    const size = keepMainland(terrain, near);
    // Reject maps whose mainland is small or does not include both halves.
    let whole = size > count * 0.68;
    for (let t = 0; whole && t < count / 2; t++) whole = (terrain[t] === SEA) === (terrain[turn(t)] === SEA);
    if (!whole) continue;

    // Capitals first, then pairs of ordinary cities, all kept well apart.
    const across = (t) => (t % width) + (Math.floor(t / width) & 1) / 2;
    const cities = [];
    const farFrom = (t, gap) => cities.every((c) => {
      const dx = across(c) - across(t), dy = (Math.floor(c / width) - Math.floor(t / width)) * 0.866;
      return dx * dx + dy * dy >= gap * gap;
    });
    const place = (from, to, gap, salt) => {
      for (let tries = 0; tries < 4000; tries++) {
        const t = hash(seed, salt, tries) % count;
        const x = across(t) / width, y = Math.floor(t / width) / height;
        if (terrain[t] !== PLAIN || x < from || x > to || y < 0.12 || y > 0.88 || !farFrom(t, gap)) continue;
        cities.push(t, turn(t));
        return true;
      }
      return false;
    };
    const gap = width / 9;
    if (!place(0.08, 0.2, gap, 50)) continue;
    for (let pair = 0; pair < 5; pair++) place(0.08, 0.47, gap, 60 + pair);
    for (const c of cities) terrain[c] = CITY;

    // Each half of the map starts as one homeland. The key makes dice rolls
    // belong to a place *relative to a homeland*, which keeps the war fair.
    const home = new Uint8Array(count), key = new Uint32Array(count);
    for (let t = 0; t < count; t++) {
      home[t] = across(t) < (width - 0.5) / 2 ? 0 : 1;
      key[t] = hash(Math.min(t, turn(t)), homes[home[t]], seed);
    }
    const names = [];
    for (const c of cities) {
      let name, salt = 0;
      do name = cityName(hash(key[c], salt++)); while (names.includes(name));
      names.push(name);
    }
    const tiles = Int32Array.from({ length: count }, (_, t) => t).filter((t) => terrain[t] !== SEA);
    return { width, height, count, near, terrain, home, key, tiles, seed, cities, names, capitals: [cities[0], cities[1]] };
  }
}

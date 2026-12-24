/**
 * The battlefield: a hex map that looks exactly the same from every homeland.
 *
 * Two sides share a map that lands on itself after half a turn, three sides a
 * round map that lands on itself after a third of a turn, and four sides a map
 * made of four mirrored corners. Nobody ever gets better ground.
 */
import { hash, chance } from './random.js';

export const SEA = 0, PLAIN = 1, FOREST = 2, HILL = 3, CITY = 4;
export const TERRAIN_NAMES = ['sea', 'plain', 'forest', 'hills', 'city'];

/** How much harder a tile is to capture, how many troops it raises, and how slowly supplies cross it. */
export const DEFENCE = [0, 1.1, 1.3, 1.55, 1.45];
export const GROWTH = [0, 4, 3, 2, 14];
export const TRAVEL = [0, 2, 3, 4, 1];

/** Map sizes that give every war about 4,000 land tiles. */
export const SIZES = { 2: [84, 56], 3: [77, 77], 4: [85, 57] };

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

/**
 * The moves that carry side 0's homeland onto each other side's homeland, as
 * "tile t goes to tile images[side][t]" (-1 where the map has no such tile).
 */
function symmetries(sides, width, height) {
  const count = width * height;
  const build = (move) => Int32Array.from({ length: count }, (_, t) => {
    const place = move(t % width, Math.floor(t / width));
    return place && place[0] >= 0 && place[1] >= 0 && place[0] < width && place[1] < height ? place[1] * width + place[0] : -1;
  });
  const same = build((c, r) => [c, r]);
  if (sides === 2) return [same, build((c, r) => [width - 1 - c, height - 1 - r])];
  if (sides === 4) {
    const across = (c, r) => [width - 1 - (r & 1) - c, r];
    const down = (c, r) => [c, height - 1 - r];
    return [same, build(across), build(down), build((c, r) => across(...down(c, r)))];
  }
  const middle = (width - 1) / 2; // an even row
  const third = (c, r) => {
    const row = r - middle, q = c - (r - (r & 1)) / 2 - middle / 2, s = -q - row;
    if (Math.max(Math.abs(q), Math.abs(row), Math.abs(s)) > middle) return null;
    return [s + (q + middle - ((q + middle) & 1)) / 2 + middle / 2, q + middle];
  };
  return [same, build(third), build((c, r) => { const one = third(c, r); return one && third(...one); })];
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
  return pick(['Ka', 'Ve', 'Mo', 'Ty', 'Lo', 'Bre', 'Dra', 'Is', 'Ne', 'Or', 'Pha', 'Sel', 'Tha', 'Ul', 'Hal', 'Gor'], 1)
    + pick(['ra', 'lo', 'mi', 've', 'sta', 'ndo', 'ri', 'ke', 'tho', 'la'], 2)
    + pick(['s', 'n', 'ra', 'th', 'ne', 'm', 'dos', 'x', 'polis', 'gate'], 3);
}

/** Travel cost from one tile to everywhere, over land. */
export function travelFrom(start, near, terrain) {
  const cost = new Int32Array(terrain.length).fill(1e9);
  const buckets = [[start], [], [], [], []];
  cost[start] = 0;
  for (let d = 0, empty = 0; empty < 5; d++) {
    const bucket = buckets[d % 5];
    buckets[d % 5] = [];
    empty = bucket.length ? 0 : empty + 1;
    for (const t of bucket) {
      if (cost[t] !== d) continue;
      for (let k = t * 6; k < t * 6 + 6; k++) {
        const n = near[k];
        if (n < 0 || terrain[n] === SEA) continue;
        const next = d + TRAVEL[terrain[n]];
        if (next < cost[n]) { cost[n] = next; buckets[next % 5].push(n); }
      }
    }
  }
  return cost;
}

/** "Toward the middle of the map" for side 0, in direction order; other sides see it turned or mirrored. */
const INWARD = { 2: [1, 0.5, -0.5, -1, -0.5, 0.5], 3: [1, 0.5, -0.5, -1, -0.5, 0.5], 4: [0.8, -0.2, -1, -0.8, 0.2, 1] };

/**
 * Build a map. `homes` holds one number per side. Changing which side sits
 * where gives the same map turned or mirrored, down to the city names and
 * every later dice roll.
 */
export function createMap(width, height, homes, mapNumber = 1) {
  const sides = homes.length, count = width * height;
  const near = neighbourTable(width, height);
  const images = symmetries(sides, width, height);
  const mixed = [...homes].sort((a, b) => a - b).reduce((h, home) => hash(h, home), sides);

  // Each tile's set of matching tiles, one per homeland. Tiles without a full set become sea.
  const whole = new Uint8Array(count), first = new Int32Array(count);
  for (let t = 0; t < count; t++) {
    let low = t, full = 1;
    for (const image of images) { if (image[t] < 0) full = 0; else if (image[t] < low) low = image[t]; }
    whole[t] = full;
    first[t] = low;
  }
  // How each side's compass maps onto side 0's.
  let inner = 0;
  while (!images.every((image) => {
    if (image[inner] < 0) return false;
    for (let d = 0; d < 6; d++) if (near[inner * 6 + d] < 0 || image[near[inner * 6 + d]] < 0) return false;
    return true;
  })) inner++;
  const compass = images.map((image) => {
    const from = image[inner] * 6;
    return Uint8Array.from({ length: 6 }, (_, d) => {
      const target = image[near[inner * 6 + d]];
      for (let e = 0; e < 6; e++) if (near[from + e] === target) return e;
      throw new Error('map symmetry');
    });
  });

  const across = (t) => t % width + (Math.floor(t / width) & 1) / 2;
  const down = (t) => Math.floor(t / width) * 0.866;
  const midX = sides === 4 ? (width - 1) / 2 : (width - 0.5) / 2, midY = (height - 1) * 0.433;

  for (let attempt = 0; ; attempt++) {
    const seed = hash(mixed, mapNumber, attempt);
    const land = new Float64Array(count), wood = new Float64Array(count);
    for (let t = 0; t < count; t++) {
      const x = across(t), y = Math.floor(t / width) * 0.875;
      const rough = noise(x / 11, y / 11, seed) + noise(x / 5, y / 5, seed + 1) * 0.5 + noise(x / 2.5, y / 2.5, seed + 2) * 0.2;
      wood[t] = noise(x / 7, y / 7, seed + 3) + noise(x / 3, y / 3, seed + 4) * 0.4;
      // Pull the map's rim under water so the land has a coastline.
      const row = Math.floor(t / width);
      let rim = Math.min(x + 1, width - 0.5 - x + 1, row + 1, height - row);
      if (sides === 3) {
        const half = (width - 1) / 2, r = row - half, q = t % width - (row - (row & 1)) / 2 - half / 2;
        rim = half + 1 - Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
      }
      land[t] = rim < 4 ? rough - (4 - rim) * 0.22 : rough;
    }
    for (const field of [land, wood]) {
      const once = field.slice();
      for (let t = 0; t < count; t++) {
        if (first[t] !== t || !whole[t]) continue;
        let sum = 0;
        for (const image of images) sum += once[image[t]];
        for (const image of images) field[image[t]] = sum;
      }
    }
    const usable = [];
    for (let t = 0; t < count; t++) if (whole[t]) usable.push(t);
    const level = (field, part) => Float64Array.from(usable, (t) => field[t]).sort()[Math.floor(usable.length * part)];
    const coast = level(land, 0.15), peak = level(land, 0.88), thicket = level(wood, 0.76);
    const terrain = new Uint8Array(count);
    for (const t of usable) {
      terrain[t] = land[t] <= coast ? SEA : land[t] > peak ? HILL : wood[t] > thicket ? FOREST : PLAIN;
    }
    if (keepMainland(terrain, near) < usable.length * 0.68) continue;
    // The mainland must reach every homeland equally.
    if (!usable.every((t) => images.every((image) => (terrain[t] === SEA) === (terrain[image[t]] === SEA)))) continue;

    // Capitals first, then sets of ordinary cities, all kept well apart.
    const cities = [];
    const gap = width / (sides === 2 ? 9 : 10);
    const apart = (a, b) => (across(a) - across(b)) ** 2 + (down(a) - down(b)) ** 2 >= gap * gap;
    const place = (fits, salt) => {
      for (let tries = 0; tries < 4000; tries++) {
        const t = hash(seed, salt, tries) % count;
        if (terrain[t] !== PLAIN || !fits(t)) continue;
        const set = images.map((image) => image[t]);
        if (!set.every((a, i) => cities.every((c) => apart(a, c)) && set.every((b, j) => j <= i || apart(a, b)))) continue;
        cities.push(...set);
        return true;
      }
      return false;
    };
    const home0 = (t) => {
      const x = (across(t) - midX) / midX, y = (down(t) - midY) / midY; // -1 to 1 from the middle
      if (sides === 2) return x > -0.84 && x < -0.6 && Math.abs(y) < 0.76;
      if (sides === 3) return x > -0.78 && x < -0.58 && Math.abs(y) < 0.25;
      return x > -0.82 && x < -0.56 && y > -0.78 && y < -0.44;
    };
    const inland = (t) => Math.abs((down(t) - midY) / midY) < 0.86;
    if (!place(home0, 50)) continue;
    for (let set = 0; set < 7 - sides; set++) place(inland, 60 + set);
    for (const c of cities) terrain[c] = CITY;

    // A homeland is the land closest to a capital. Land equally close to two belongs to neither.
    const capitals = cities.slice(0, sides);
    const costs = capitals.map((c) => travelFrom(c, near, terrain));
    const home = new Int8Array(count).fill(-1), homeCost = new Int32Array(count), key = new Uint32Array(count);
    for (let t = 0; t < count; t++) {
      if (terrain[t] !== SEA) {
        const best = Math.min(...costs.map((cost) => cost[t]));
        const nearest = costs.flatMap((cost, side) => (cost[t] === best ? [side] : []));
        homeCost[t] = best;
        if (nearest.length === 1) home[t] = nearest[0];
      }
      // Dice rolls belong to a place *relative to a homeland*, which keeps the war fair.
      key[t] = hash(first[t], home[t] < 0 ? 0 : homes[home[t]], seed);
    }
    const names = [];
    for (const c of cities) {
      let name, salt = 0;
      do name = cityName(hash(key[c], salt++)); while (names.includes(name));
      names.push(name);
    }
    const tiles = Int32Array.from({ length: count }, (_, t) => t).filter((t) => terrain[t] !== SEA);
    const coastal = Uint8Array.from({ length: count }, (_, t) => {
      for (let d = 0; d < 6; d++) { const n = near[t * 6 + d]; if (n < 0 || terrain[n] === SEA) return 1; }
      return 0;
    });
    return { sides, width, height, count, near, images, compass, inward: INWARD[sides], terrain, home, homeCost, key, tiles, coastal, seed, cities, names, capitals };
  }
}

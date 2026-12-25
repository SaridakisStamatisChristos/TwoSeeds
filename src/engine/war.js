/**
 * The war itself. One call to step() is one day:
 *
 *   1. world    - leaders move, and now and then the world strikes back
 *   2. decide   - every brain looks around and gives one order
 *   3. battle   - all orders happen at the same moment
 *   4. evolve   - conquerors copy their brains into captured land, and tiles
 *                 copy more successful friends
 *   5. supply   - how well each tile is connected to its capital
 *   6. grow     - tiles raise new troops, up to what their supply can feed
 */
import { hash, chance, hashText } from './random.js';
import { createMap, SIZES, SEA, CITY, DEFENCE, GROWTH, TRAVEL } from './map.js';
import {
  GENES, IN, OUT_START, MAX_HIDDEN, SELF_INPUTS, ROLES, LINE, SCOUT, squash,
  traitsFromSeed, founderBrain, mutateBrain, growBrain, grownCells, brainDistance, CELL_GENES, MAX_GROWN,
} from './brain.js';
import { runEvents } from './events.js';
import { makeMove, advise, FIRST_MOVE, MOVE_GAP, MOVE_BANK } from './moves.js';
import { Camp } from './camp.js';

export const DAYS_PER_YEAR = 10;
/** How long a war can last, in years. 0 means until one side wins. */
export const LENGTHS = [300, 1000, 0];
export const WAR_YEARS = LENGTHS[0];
const NATURAL = LENGTHS[1];

const FOUNDERS = 8;             // random brains each seed starts with
const FAMILY_GAP = 0.6;         // this different from its founder = a new family

/*
 * The balance of the war, tuned by measuring dozens of complete wars.
 * Early on, old walls protect each homeland, so young brains have time to
 * learn. Later the walls crumble and roads improve, so wars can be decided.
 */
const START_REACH = 17;         // travel cost from the capital settled in year 0
const WALLS = 1.2;              // extra homeland defence in year 0...
const WALLS_GONE = 90;          // ...fading to nothing by this year
const ROADS_FROM = 60;          // roads start improving in this year...
const ROADS_PACE = 0.025;       // ...and reach this much further every year
const GUNS_FROM = 90;           // siege guns arrive in this year...
const GUNS_GROW = 90;           // ...and take this many years to spread...
const GUNS = 0.7;               // ...until every defence is this much weaker
export const RUIN_FROM = 300;        // in wars without a limit, defences crumble further from this year...
const RUIN_GROW = 300;          // ...for this many years...
const RUIN = 0.5;               // ...until they are this much weaker again
const SUPPLY_REACH = 160;       // travel cost supplies survive on a full-size map
const GUARD_STARVED = 0.5;      // defence with no supply...
const GUARD_SUPPLIED = 1.0;     // ...and how much full supply adds
const FORT = 2;                 // extra defence of a fort
const BLESSED = 2;              // how much harder blessed land fights
const DROP_FEEDS = 110;         // extra troops fed by dropped supplies
const EAGER = 4;                // how much faster blessed or freshly supplied land raises troops
const ROAD_FEEDS = 50;          // extra troops fed on a road
const CROWDING = 0.08;          // share of unfed troops lost per day
const FULL_TILE = 100;          // troops a perfectly supplied tile can feed
const MAX_TROOPS = 400;
const CUT_OFF = 0xffff;         // supply distance of a tile with no road home
const MERIT_FADE = 0.96;
const ROLE_DAYS = 5;            // a tile can change its kind of unit this often

export const WILD = -1;
export const DROPPED_SUPPLY = 0.9; // how well a supply drop feeds an area
export const HOLD = 0, ATTACK = 1, HELP = 2;

/** 0 friend, 1 rival, 2 wild: what kind of neighbour a look is about. */
export const relation = (x) => (x[6] ? 1 : x[7] ? 2 : 0);

/** Hiding a sense means always showing its typical value for that kind of neighbour. */
function hideSenses(x, { senses, means }) {
  if (!senses) return;
  const typical = means[relation(x)];
  for (const i of senses) x[i] = typical[i];
}

/** Practice fields are used again and again, so keep the ones already made. */
const fields = new Map();
function mapFor(size, homes, mapNumber) {
  const id = [size, homes, mapNumber].join();
  let map = fields.get(id);
  if (!map) {
    map = createMap(...size, homes, mapNumber);
    if (size[0] < 40) fields.set(id, map);
  }
  return map;
}

/** One number per side, kept different even when somebody types the same name twice. */
export function homeNumbers(seeds, champions = []) {
  const used = new Set();
  return seeds.map((name, side) => {
    let home = hashText(name);
    const champion = champions[side];
    if (champion) for (let g = 0; g < champion.genes.length; g++) home = hash(home, Math.round(champion.genes[g] * 2048));
    while (used.has(home)) home = hash(home, 2);
    used.add(home);
    return home;
  });
}

export class War {
  /**
   * @param {object} setup
   * @param {string[]} setup.seeds two to four names
   * @param {number} [setup.mapNumber] pick another map for the same seeds
   * @param {({seed: string, genes: Float32Array}|null)[]} [setup.champions] start a side from a saved brain
   * @param {('player'|'adviser'|null)[]} [setup.leaders] who makes moves for each side
   * @param {{day: number, side: number, kind: string, tile: number}[]} [setup.moves] a player's moves to replay
   * @param {number} [setup.years] one of LENGTHS
   * @param {number} [setup.endDay] the day somebody ended an unlimited war by hand
   * @param {(object|null)[]} [setup.blind] what is hidden from or forbidden to a side, to test what it is worth; see tactics.js
   * @param {boolean} [setup.growth] false keeps every brain the size it started, for comparisons
   * @param {boolean} [setup.evolve] false in tests and practice, where brains stay frozen
   * @param {Float32Array[][]} [setup.brains] with `traits`: start from these brains instead
   */
  constructor({ seeds, mapNumber = 1, size, champions = [], leaders = [], moves = [], years = WAR_YEARS, endDay = 0, blind = [], evolve = true, camps = true, events = true, brains = null, traits = null, growth = true }) {
    const sides = seeds.length;
    this.seeds = seeds;
    this.sides = sides;
    this.mapNumber = mapNumber;
    this.champions = champions;
    this.leaders = seeds.map((_, side) => leaders[side] ?? null);
    this.years = years;
    this.endDay = endDay || (years ? years * DAYS_PER_YEAR : Infinity);
    this.evolve = evolve;
    this.events = evolve && events;
    this.growth = evolve && growth;
    this.blind = blind;
    this.daysPerYear = DAYS_PER_YEAR;
    this.homes = homeNumbers(seeds, champions);
    this.map = mapFor(size ?? SIZES[sides], this.homes, mapNumber);
    this.traits = traits ?? seeds.map((name, side) => traitsFromSeed(hashText(champions[side]?.seed ?? name)));
    this.scale = this.map.width / SIZES[sides][0];

    const n = this.map.count;
    this.day = 0;
    this.owner = new Int8Array(n).fill(WILD);
    this.troops = new Int32Array(n);
    // Room for each tile's brain. Brains from elsewhere may already have grown.
    const largest = [...(brains?.flat() ?? []), ...champions.flatMap((c) => (c ? [c.genes] : []))]
      .reduce((most, genes) => Math.max(most, grownCells(genes)), this.growth ? MAX_GROWN : 0);
    this.stride = GENES + largest * CELL_GENES;
    this.genes = new Float32Array(n * this.stride);
    this.grown = new Uint8Array(n);        // cells each brain has grown
    this.role = new Uint8Array(n);
    this.family = new Uint32Array(n);
    this.copies = new Uint16Array(n);      // copies since the founding brain
    this.merit = new Float64Array(n);      // recent usefulness, used by evolveBrains()
    this.signal = new Float32Array(n);
    this.supplyDistance = new Uint16Array(n);
    this.supply = new Float32Array(n);
    this.frontDistance = new Uint16Array(n);
    this.touching = new Uint8Array(n);     // tiles beside this one that are not friends
    this.order = new Int8Array(n).fill(-1); // direction chosen today, or -1
    this.sent = new Int32Array(n);
    this.action = new Uint8Array(n);
    this.fought = new Uint8Array(n);
    this.taken = new Uint8Array(n);        // captured today
    this.capitals = [...this.map.capitals];
    this.alive = seeds.map(() => true);
    this.winner = null;                    // a side, or 'draw'
    this.reason = '';

    // The world and its leaders.
    this.fort = new Uint8Array(n);
    this.road = new Uint8Array(n);
    this.dropped = new Uint8Array(n);      // days of dropped supplies left
    this.blessed = new Uint8Array(n);      // days of blessing left
    this.sick = new Uint8Array(n);
    this.plague = false;
    this.plagueDead = 0;
    this.winterLeft = 0;
    this.happened = null;
    this.bank = seeds.map(() => 0);
    this.plannedMoves = moves;
    this.moveLog = [];
    this.newMoves = [];
    this.fallen = [];

    // Scratch space, reused every day.
    this.nextSignal = new Float32Array(n);
    this.friendly = new Int32Array(n);
    this.hostile = new Int32Array(n * sides);
    this.raw = new Int32Array(n * sides);
    this.earned = new Float64Array(n);
    this.queue = new Int32Array(n);
    this.hiddenBase = new Float64Array(MAX_HIDDEN + MAX_GROWN);
    this.hiddenMean = new Float64Array(MAX_HIDDEN + MAX_GROWN);
    this.buckets = Array.from({ length: 5 }, () => new Int32Array(n * 6));
    this.captures = [];

    this.families = [null];                // index 0 is unused
    this.familyCount = seeds.map(() => 0);
    this.camp = evolve && camps ? new Camp(this) : null;
    this.settle(brains);
    this.measureSupply();
    this.measureFront();
    this.countLand();
  }

  settle(brains) {
    const { tiles, home, homeCost, key, terrain } = this.map;
    const founders = this.seeds.map((name, side) => {
      if (brains) return brains[side];
      const champion = this.champions[side];
      const seed = hashText(champion?.seed ?? name);
      return Array.from({ length: FOUNDERS }, (_, i) => {
        if (!champion) return founderBrain(seed, this.traits[side], i);
        const genes = Float32Array.from(champion.genes);
        if (i) mutateBrain(genes, 0, this.traits[side], hash(seed, 2000 + i), grownCells(genes));
        return genes;
      });
    });
    const first = founders.map((list, side) => list.map((genes) => (this.evolve ? this.foundFamily(side, genes, 0) : 0)));
    const reach = Math.max(6, START_REACH * this.scale);
    for (const t of tiles) {
      const side = home[t];
      if (side < 0 || homeCost[t] > reach) {
        // Wild land gets tougher away from the homelands.
        this.troops[t] = terrain[t] === CITY ? 45 : 8 + hash(key[t], 6) % 10 + Math.min(12, Math.floor(homeCost[t] / 5));
        continue;
      }
      const pick = hash(key[t], 5) % founders[side].length;
      this.owner[t] = side;
      this.troops[t] = 50;
      this.setBrain(t, founders[side][pick]);
      this.family[t] = first[side][pick];
    }
  }

  /** Brains are copied out and in at their own length: a grown brain is longer. */
  brainAt(t) { return this.genes.slice(t * this.stride, t * this.stride + GENES + this.grown[t] * CELL_GENES); }

  setBrain(t, brain) {
    this.genes.set(brain, t * this.stride);
    this.grown[t] = grownCells(brain);
  }

  foundFamily(side, genes, parent) {
    const id = this.families.length;
    this.families.push({
      id, side, parent, number: ++this.familyCount[side], born: this.day,
      root: parent ? this.families[parent].root : id,
      genes: Float32Array.from(genes),
    });
    return id;
  }

  setWild(t) {
    this.owner[t] = WILD;
    this.role[t] = LINE;
    this.order[t] = -1;
    this.blessed[t] = this.dropped[t] = 0;
    this.sent[t] = this.action[t] = this.merit[t] = this.signal[t] = this.family[t] = this.copies[t] = 0;
  }

  // 1. WORLD ----------------------------------------------------------------

  /** A player's move. Returns false if it is not allowed. Written down, so the war can be replayed. */
  move(side, kind, tile) { return makeMove(this, side, kind, tile); }

  runLeaders() {
    if (this.day % DAYS_PER_YEAR === 0) {
      const year = this.day / DAYS_PER_YEAR;
      if (year >= FIRST_MOVE && (year - FIRST_MOVE) % MOVE_GAP === 0) {
        this.leaders.forEach((leader, side) => {
          if (leader && this.alive[side]) this.bank[side] = Math.min(MOVE_BANK, this.bank[side] + 1);
        });
      }
    }
    const plans = this.leaders.flatMap((leader, side) => (leader === 'adviser' && this.alive[side] && this.bank[side] > 0 ? [advise(this, side)] : []));
    for (const act of plans) act();
    for (const m of this.plannedMoves) if (m.day === this.day) makeMove(this, m.side, m.kind, m.tile);
  }

  /** Shortest road from each capital through its own land, slower over rough ground. */
  measureSupply() {
    const { near, terrain, tiles } = this.map;
    const { supplyDistance: dist, owner, buckets, road, dropped } = this;
    dist.fill(CUT_OFF);
    const fill = [0, 0, 0, 0, 0];
    for (const c of this.capitals) if (c >= 0) { dist[c] = 0; buckets[0][fill[0]++] = c; }
    // Five rotating buckets hold tiles by distance; no step costs more than 4.
    for (let d = 0, empty = 0; empty < 5; d++) {
      const b = d % 5;
      if (!fill[b]) { empty++; continue; }
      empty = 0;
      for (let i = 0; i < fill[b]; i++) {
        const t = buckets[b][i];
        if (dist[t] !== d) continue;
        for (let k = t * 6; k < t * 6 + 6; k++) {
          const n = near[k];
          if (n < 0 || owner[n] !== owner[t]) continue;
          const nd = d + (road[n] ? 1 : TRAVEL[terrain[n]]);
          if (nd < dist[n]) { dist[n] = nd; buckets[nd % 5][fill[nd % 5]++] = n; }
        }
      }
      fill[b] = 0;
    }
    const better = 1 + Math.max(0, this.day / DAYS_PER_YEAR - ROADS_FROM) * ROADS_PACE;
    const reach = SUPPLY_REACH * this.scale * better * (this.winterLeft ? 0.6 : 1);
    for (const t of tiles) {
      if (owner[t] < 0) { this.supply[t] = 0; continue; }
      this.supply[t] = dist[t] === CUT_OFF ? 0 : Math.max(0.15, 1 - dist[t] / reach);
      if (dropped[t]) this.supply[t] = Math.max(DROPPED_SUPPLY, this.supply[t]);
    }
  }

  /** Steps from each tile to the nearest tile of its side that touches land it could capture. */
  measureFront() {
    const { near, tiles, terrain } = this.map;
    const { frontDistance: dist, owner, queue, touching } = this;
    let end = 0;
    dist.fill(CUT_OFF);
    for (const t of tiles) {
      if (owner[t] < 0) continue;
      let others = 0;
      for (let k = t * 6; k < t * 6 + 6; k++) if (near[k] >= 0 && terrain[near[k]] !== SEA && owner[near[k]] !== owner[t]) others++;
      touching[t] = others;
      if (others) { dist[t] = 0; queue[end++] = t; }
    }
    for (let i = 0; i < end; i++) {
      const t = queue[i];
      for (let k = t * 6; k < t * 6 + 6; k++) {
        const n = near[k];
        if (n >= 0 && owner[n] === owner[t] && dist[n] === CUT_OFF) { dist[n] = dist[t] + 1; queue[end++] = n; }
      }
    }
  }

  // 2. DECIDE ---------------------------------------------------------------

  /** Fill `x` with what tile t sees in direction d. `turn` is that direction on its own side's compass. */
  look(t, n, turn, x) {
    const { owner, troops, supply, signal, frontDistance, touching, map } = this;
    const side = owner[t], friend = owner[n] === side;
    x[0] = 1;
    x[1] = troops[t] / FULL_TILE;
    x[2] = supply[t];
    x[3] = 1 / (1 + frontDistance[t]);
    x[4] = signal[t];
    x[5] = this.winterLeft || (this.sick[t] && this.sick[t] < 255) ? 1 : 0;
    x[6] = !friend && owner[n] >= 0 ? 1 : 0;
    x[7] = owner[n] < 0 ? 1 : 0;
    x[8] = friend ? troops[n] / FULL_TILE : 0;
    x[9] = friend ? 0 : troops[n] / FULL_TILE;
    x[10] = (troops[t] - troops[n]) / (troops[t] + troops[n]);
    x[11] = (DEFENCE[map.terrain[n]] * (this.fort[n] ? FORT : 1) - 1.1) * 2;
    x[12] = supply[n];
    x[13] = friend ? frontDistance[t] - frontDistance[n] : 0;
    x[15] = friend ? signal[n] : 0;
    x[16] = map.inward[turn];
    if (friend) { x[14] = (6 - touching[n]) / 6; x[17] = 0; return; }
    let ours = 0, behind = 0, seen = 0;
    for (let k = n * 6; k < n * 6 + 6; k++) {
      const far = map.near[k];
      if (far < 0) continue;
      if (owner[far] === side) ours++;
      else if (map.terrain[far] !== SEA) { behind += troops[far]; seen++; }
    }
    x[14] = ours / 6;
    x[17] = this.role[t] === SCOUT && seen ? behind / seen / FULL_TILE : 0;
  }

  /** Every brain gives its order. This is the busiest code in the game. */
  decide() {
    const { near, tiles, terrain, compass, key } = this.map;
    const { owner, genes, hiddenBase, hiddenMean, order, sent, action, troops, nextSignal, role } = this;
    const x = new Float64Array(IN);
    const W = MAX_HIDDEN + 1, { stride, grown } = this;
    for (const t of tiles) {
      const side = owner[t];
      if (side < 0) { order[t] = -1; sent[t] = 0; action[t] = HOLD; nextSignal[t] = 0; continue; }
      const hidden = this.traits[side].hidden, base = t * stride, o = base + OUT_START, turns = compass[side], covered = this.blind[side];
      const extra = base + GENES, end = extra + grown[t] * CELL_GENES;
      let best = 0, bestDir = -1, bestShare = 0, looks = 0;
      hiddenMean.fill(0);
      for (let turn = 0; turn < 6; turn++) {
        const d = turns[turn]; // each side sees the map from its own end
        const n = near[t * 6 + d];
        if (n < 0 || terrain[n] === SEA) continue;
        this.look(t, n, turn, x);
        if (covered) hideSenses(x, covered);
        if (!looks++) { // the tile's own inputs are the same for all six looks
          for (let h = 0; h < hidden; h++) {
            let sum = 0;
            for (let i = 0, g = base + h * IN; i < SELF_INPUTS; i++) sum += genes[g + i] * x[i];
            hiddenBase[h] = sum;
          }
          for (let g = extra, h = hidden; g < end; g += CELL_GENES, h++) {
            let sum = 0;
            for (let i = 0; i < SELF_INPUTS; i++) sum += genes[g + i] * x[i];
            hiddenBase[h] = sum;
          }
        }
        let go = genes[o + MAX_HIDDEN], many = genes[o + W + MAX_HIDDEN];
        for (let h = 0; h < hidden; h++) {
          let sum = hiddenBase[h];
          for (let i = SELF_INPUTS, g = base + h * IN; i < IN; i++) sum += genes[g + i] * x[i];
          const cell = squash(sum);
          hiddenMean[h] += cell;
          go += genes[o + h] * cell;
          many += genes[o + W + h] * cell;
        }
        for (let g = extra, h = hidden; g < end; g += CELL_GENES, h++) { // cells grown later
          let sum = hiddenBase[h];
          for (let i = SELF_INPUTS; i < IN; i++) sum += genes[g + i] * x[i];
          const cell = squash(sum);
          hiddenMean[h] += cell;
          go += genes[g + IN] * cell;
          many += genes[g + IN + 1] * cell;
        }
        if (go > best) { best = go; bestDir = d; bestShare = 0.5 + 0.45 * squash(many); }
      }
      let say = genes[o + 2 * W + MAX_HIDDEN];
      for (let h = 0; h < hidden; h++) {
        hiddenMean[h] /= looks || 1;
        say += genes[o + 2 * W + h] * hiddenMean[h];
      }
      for (let g = extra, h = hidden; g < end; g += CELL_GENES, h++) {
        hiddenMean[h] /= looks || 1;
        say += genes[g + IN + 2] * hiddenMean[h];
      }
      nextSignal[t] = squash(say);
      if ((this.day + key[t]) % ROLE_DAYS === 0) {
        let strongest = 0;
        role[t] = LINE;
        for (let r = 1; r < ROLES.length; r++) {
          const start = o + (2 + r) * W;
          let wish = genes[start + MAX_HIDDEN];
          for (let h = 0; h < hidden; h++) wish += genes[start + h] * hiddenMean[h];
          for (let g = extra, h = hidden; g < end; g += CELL_GENES, h++) wish += genes[g + IN + 2 + r] * hiddenMean[h];
          if (wish > strongest) { strongest = wish; role[t] = r; }
        }
      }
      if (covered?.share) bestShare = covered.share;
      if (covered?.line) role[t] = LINE;
      const force = bestDir < 0 ? 0 : Math.min(troops[t] - 1, Math.floor(troops[t] * bestShare));
      order[t] = force > 0 ? bestDir : -1;
      sent[t] = force > 0 ? force : 0;
      action[t] = force <= 0 ? HOLD : owner[near[t * 6 + bestDir]] === side ? HELP : ATTACK;
    }
    if (this.blind.some((b) => b?.solo)) this.forbidTeamwork();
    [this.signal, this.nextSignal] = [nextSignal, this.signal];
  }

  /** For testing teamwork: of all friends attacking one tile, only the strongest may go. */
  forbidTeamwork() {
    const { owner, action, order, sent, blind, map } = this;
    const first = new Map();
    for (const t of map.tiles) {
      if (action[t] !== ATTACK || !blind[owner[t]]?.solo) continue;
      const target = map.near[t * 6 + order[t]], other = first.get(target);
      const loser = other === undefined ? -1 : sent[t] > sent[other] || (sent[t] === sent[other] && map.key[t] > map.key[other]) ? other : t;
      if (loser !== t) first.set(target, t);
      if (loser >= 0) { action[loser] = HOLD; order[loser] = -1; sent[loser] = 0; }
    }
  }

  /** What tile t sees in each of its six directions, for the brain viewer. */
  looks(t) {
    const { near, terrain, compass } = this.map, all = new Array(6).fill(null);
    for (let turn = 0; turn < 6; turn++) {
      const d = compass[this.owner[t]][turn], n = near[t * 6 + d];
      if (n < 0 || terrain[n] === SEA) continue;
      const x = new Float64Array(IN);
      this.look(t, n, turn, x);
      all[d] = Array.from(x);
    }
    return all;
  }

  // 3. BATTLE ---------------------------------------------------------------

  battle() {
    const { near, tiles, terrain, key, home } = this.map;
    const { owner, troops, order, sent, action, role, friendly, hostile, raw, fought, merit, supply, earned, sides } = this;
    friendly.fill(0);
    hostile.fill(0);
    raw.fill(0);
    fought.fill(0);
    this.captures.length = 0;
    const walls = 1 + WALLS * Math.max(0, 1 - this.day / DAYS_PER_YEAR / WALLS_GONE);
    // A 1,000-year war has no guns: it shows what evolution does when nothing forces an ending.
    let guns = this.years === NATURAL ? 1 : 1 - GUNS * Math.min(1, Math.max(0, (this.day / DAYS_PER_YEAR - GUNS_FROM) / GUNS_GROW));
    // Wars without a limit only: past year 300 defences keep crumbling, so a deadlock cannot last forever.
    if (!this.years) guns *= 1 - RUIN * Math.min(1, Math.max(0, (this.day / DAYS_PER_YEAR - RUIN_FROM) / RUIN_GROW));
    for (const t of tiles) {
      if (order[t] < 0) continue;
      const target = near[t * 6 + order[t]];
      troops[t] -= sent[t];
      if (action[t] === HELP) { friendly[target] += sent[t]; continue; }
      const unit = ROLES[role[t]];
      hostile[target * sides + owner[t]] += Math.floor(sent[t] * (owner[target] < 0 ? unit.wild : unit.attack) * (this.blessed[t] ? BLESSED : 1));
      raw[target * sides + owner[t]] += sent[t];
    }

    // Helpers share the merit of the friend they strengthened, so good
    // logistics spreads as well as good fighting.
    for (const t of tiles) {
      earned[t] = 0;
      if (action[t] !== HELP) continue;
      const n = near[t * 6 + order[t]];
      earned[t] = 0.04 * merit[n] * sent[t] / (troops[n] + friendly[n]);
    }

    const leaders = new Int32Array(sides), flanks = new Int32Array(sides);
    for (const t of tiles) {
      const defenders = troops[t] + friendly[t];
      let any = 0;
      for (let s = 0; s < sides; s++) any += hostile[t * sides + s];
      if (!any) { troops[t] = Math.min(MAX_TROOPS, defenders); continue; }
      fought[t] = 1;
      leaders.fill(-1);
      flanks.fill(0);
      for (let k = 0; k < 6; k++) {
        const n = near[t * 6 + k];
        if (n < 0 || action[n] !== ATTACK || near[n * 6 + order[n]] !== t) continue;
        const s = owner[n], old = leaders[s];
        flanks[s]++;
        if (old < 0 || sent[n] > sent[old] || (sent[n] === sent[old] && key[n] > key[old])) leaders[s] = n;
      }
      // Rivals who attack the same tile also fight each other: only the strongest gets through.
      let top = -1, second = 0;
      for (let s = 0; s < sides; s++) {
        const force = hostile[t * sides + s];
        if (!force) continue;
        if (top < 0 || force > hostile[t * sides + top] || (force === hostile[t * sides + top] && key[leaders[s]] > key[leaders[top]])) {
          if (top >= 0) second = Math.max(second, hostile[t * sides + top]);
          top = s;
        } else second = Math.max(second, force);
      }
      // Attacking from several sides at once is worth more; badly supplied defenders are worth less.
      const luck = 0.9 + 0.2 * chance(key[t], this.day, 11);
      const push = (hostile[t * sides + top] - second) * (1 + 0.15 * (flanks[top] - 1)) * luck;
      const wild = owner[t] < 0;
      let guard = defenders * DEFENCE[terrain[t]] * (this.fort[t] ? FORT : 1) * guns;
      if (!wild) guard *= ROLES[role[t]].defend * (GUARD_STARVED + GUARD_SUPPLIED * supply[t]) * (home[t] === owner[t] ? walls : 1) * (this.blessed[t] ? BLESSED : 1);
      const taken = push > guard;
      const killed = taken ? defenders : defenders * push / guard;
      for (let k = 0; k < 6; k++) {
        const n = near[t * 6 + k];
        if (n < 0 || action[n] !== ATTACK || near[n * 6 + order[n]] !== t) continue;
        const won = taken && owner[n] === top;
        const lost = won ? sent[n] * guard / push : sent[n];
        const share = owner[n] === top ? sent[n] / raw[t * sides + top] : 0;
        earned[n] += share * (killed + (won ? (wild ? 40 : 60) : 0)) - lost * 0.8;
      }
      if (taken) {
        const left = Math.floor(raw[t * sides + top] * (1 - guard / push));
        this.captures.push(t, leaders[top], Math.min(MAX_TROOPS, Math.max(1, left)));
      } else {
        if (!wild) earned[t] += push - killed * 0.8;
        troops[t] = Math.min(MAX_TROOPS, Math.max(1, Math.floor(defenders - killed)));
      }
    }
    for (const t of tiles) merit[t] = owner[t] < 0 ? 0 : merit[t] * MERIT_FADE + earned[t];
  }

  // 4. EVOLVE ---------------------------------------------------------------

  /** The learning system is these two rules, the camp in camp.js, and the small mistakes made while copying. */
  evolveBrains() {
    const { captures, map, owner, merit, traits } = this;
    const copies = this.pending ??= [];
    copies.length = 0;

    // Rule 1: a captured tile gets a copy of the brain that led the attack.
    this.taken.fill(0);
    for (let i = 0; i < captures.length; i += 3) {
      copies.push(captures[i], captures[i + 1], owner[captures[i + 1]]);
      this.taken[captures[i]] = 1;
    }

    // Rule 2: now and then a tile learns from a friend who has been at least as useful.
    if (this.evolve) {
      for (const t of map.tiles) {
        const side = owner[t];
        if (side < 0 || this.taken[t]) continue; // captured tiles have just been given a new brain
        if (chance(map.key[t], this.day, 31) >= traits[side].curiosity) continue;
        const d = map.compass[side][hash(map.key[t], this.day, 32) % 6];
        const n = map.near[t * 6 + d];
        if (n < 0 || owner[n] !== side || merit[n] < merit[t]) continue;
        copies.push(t, n, side);
      }
    }
    this.copyAll(copies);

    // A blessing moves forward with the troops who carry it.
    const carried = [];
    for (let i = 0; i < captures.length; i += 3) carried.push(this.blessed[captures[i + 1]]);
    for (let i = 0; i < captures.length; i += 3) {
      const land = captures[i];
      owner[land] = copies[i + 2];
      this.troops[land] = captures[i + 2];
      this.signal[land] = 0;
      this.action[land] = HOLD;
      this.role[land] = LINE;
      this.order[land] = -1;
      this.blessed[land] = carried[i / 3];
      this.dropped[land] = 0;
    }
  }

  /** Make every copy from this morning's brains first, then move them all in together. */
  copyAll(copies) {
    const { genes, family, merit, traits, map, stride, grown } = this;
    const total = copies.length / 3;
    if (!this.nursery || this.nursery.length < total * stride) this.nursery = new Float32Array(total * stride * 2);
    const nursery = this.nursery, facts = [];
    for (let i = 0; i < total; i++) {
      const child = copies[i * 3], parent = copies[i * 3 + 1], side = copies[i * 3 + 2];
      const at = i * stride;
      nursery.set(genes.subarray(parent * stride, (parent + 1) * stride), at);
      let line = family[parent], cells = grown[parent];
      if (this.evolve) {
        if (this.growth) cells = growBrain(nursery, at, traits[side].hidden, cells, hash(map.key[child], this.day, 23));
        mutateBrain(nursery, at, traits[side], hash(map.key[child], this.day, 21), cells);
        line = this.familyOf(nursery, at, side, line, cells);
      }
      facts.push(line, Math.min(65535, this.copies[parent] + 1), merit[parent] * 0.5, cells);
    }
    for (let i = 0; i < total; i++) {
      const child = copies[i * 3];
      genes.set(nursery.subarray(i * stride, (i + 1) * stride), child * stride);
      family[child] = facts[i * 4];
      this.copies[child] = facts[i * 4 + 1];
      merit[child] = facts[i * 4 + 2];
      grown[child] = facts[i * 4 + 3];
    }
  }

  /** The family a brain belongs to: its parent's, or a new one if it has drifted too far from the founder. */
  familyOf(genes, at, side, line, grown) {
    const founder = this.families[line].genes;
    const drifted = brainDistance(genes, at, founder, 0, this.traits[side].links, grown, grownCells(founder)) > FAMILY_GAP;
    return drifted ? this.foundFamily(side, genes.subarray(at, at + GENES + grown * CELL_GENES), line) : line;
  }

  /** Camp winners teach these tiles directly. */
  teach(pupils, winner, side) {
    if (!pupils.length) return;
    let line = 0, close = Infinity;
    for (const t of this.map.tiles) { // find the family the winner came from
      if (this.owner[t] !== side || this.families[this.family[t]].id === line) continue;
      const founder = this.families[this.family[t]].genes;
      const gap = brainDistance(winner, 0, founder, 0, this.traits[side].links, grownCells(winner), grownCells(founder));
      if (gap < close) { close = gap; line = this.family[t]; }
    }
    for (const t of pupils) {
      this.setBrain(t, winner);
      mutateBrain(this.genes, t * this.stride, this.traits[side], hash(this.map.key[t], this.day, 22), this.grown[t]);
      this.family[t] = this.familyOf(this.genes, t * this.stride, side, line, this.grown[t]);
      this.copies[t] = Math.min(65535, this.copies[t] + 1);
    }
  }

  // 6. GROW -----------------------------------------------------------------

  grow() {
    const { tiles, terrain } = this.map;
    const { troops, supply, owner } = this;
    for (const t of tiles) {
      if (owner[t] < 0) continue;
      if (this.dropped[t]) this.dropped[t]--;
      if (this.blessed[t]) this.blessed[t]--;
      const fed = Math.floor(FULL_TILE * supply[t]) + (terrain[t] === CITY ? 40 : 0) + (this.road[t] ? ROAD_FEEDS : 0) + (this.dropped[t] ? DROP_FEEDS : 0);
      if (supply[t] === 0) troops[t] -= Math.ceil(troops[t] * 0.06);      // surrounded: starving
      else if (troops[t] < fed) { if (!this.winterLeft) troops[t] = Math.min(fed, troops[t] + GROWTH[terrain[t]] * (this.blessed[t] ? EAGER : 1) * (this.dropped[t] ? EAGER : 1)); }
      else troops[t] -= Math.ceil((troops[t] - fed) * CROWDING);          // too many to feed
      if (troops[t] < 1) troops[t] = 1;
    }
  }

  /** A government whose capital falls flees to its safest city. A side with no city left is out. */
  checkCapitals() {
    this.fallen.length = 0;
    this.seeds.forEach((_, side) => {
      const c = this.capitals[side];
      if (!this.alive[side] || this.owner[c] === side) return;
      let refuge = -1;
      for (const city of this.map.cities) {
        if (this.owner[city] !== side) continue;
        const safer = refuge < 0 ? 1 : this.frontDistance[city] - this.frontDistance[refuge] || this.map.key[city] - this.map.key[refuge];
        if (safer > 0) refuge = city;
      }
      this.fallen.push({ side, city: c, by: this.owner[c], refuge });
      this.capitals[side] = refuge;
      this.alive[side] = refuge >= 0;
    });
    for (const { side, refuge } of this.fallen) {
      if (refuge >= 0) continue;
      for (const t of this.map.tiles) if (this.owner[t] === side) this.setWild(t);
    }
    const left = this.alive.flatMap((alive, side) => (alive ? [side] : []));
    if (left.length > 1) return;
    this.winner = left.length ? left[0] : 'draw';
    this.reason = 'conquest';
  }

  countLand() {
    this.land = this.seeds.map(() => 0);
    for (const t of this.map.tiles) if (this.owner[t] >= 0) this.land[this.owner[t]]++;
  }

  /** End a war after one more day. Whoever then holds the most land wins. */
  endSoon() { this.endDay = Math.min(this.endDay, this.day + 1); }

  /** Very long wars found many thousands of families. Forget the genes of those that died out. */
  forgetDeadFamilies() {
    const living = new Set();
    for (const t of this.map.tiles) if (this.owner[t] >= 0) living.add(this.family[t]);
    for (const family of this.families) if (family && family.parent && !living.has(family.id)) family.genes = null;
  }

  step() {
    if (this.winner !== null) return false;
    this.newMoves = this.newMoves.filter((m) => m.day === this.day); // moves made since yesterday
    this.runLeaders();
    if (this.evolve) runEvents(this);
    this.camp?.step();
    this.decide();
    this.battle();
    this.evolveBrains();
    this.checkCapitals();
    this.measureSupply();
    this.measureFront();
    this.grow();
    this.countLand();
    this.day++;
    if (this.evolve && this.day % (100 * DAYS_PER_YEAR) === 0) this.forgetDeadFamilies();
    if (this.winner === null && this.day >= this.endDay) {
      const most = Math.max(...this.land);
      this.winner = this.land.filter((l) => l === most).length > 1 ? 'draw' : this.land.indexOf(most);
      this.reason = this.years ? 'time' : 'ended';
    }
    return true;
  }

  get year() { return Math.floor(this.day / DAYS_PER_YEAR); }

  /** The brain worth keeping from a side: its last camp winner, which has beaten past champions. */
  champion(side) {
    const proven = this.camp?.winners[side].at(-1);
    if (proven) return Float32Array.from(proven);
    const best = this.bestBrain(side);
    return this.brainAt(best);
  }

  /** The most useful brain in a side's largest family. */
  bestBrain(side) {
    const size = new Map();
    for (const t of this.map.tiles) if (this.owner[t] === side) size.set(this.family[t], (size.get(this.family[t]) ?? 0) + 1);
    const top = [...size].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
    let best = -1;
    for (const t of this.map.tiles) if (this.owner[t] === side && this.family[t] === top && (best < 0 || this.merit[t] > this.merit[best])) best = t;
    return best;
  }

  /** One number that changes if anything at all in the war is different. */
  fingerprint() {
    let h = hash(this.day, ...this.land.slice(0, 3));
    const bits = new Uint32Array(this.genes.buffer);
    for (const t of this.map.tiles) {
      h = hash(h, this.owner[t], this.troops[t], this.family[t]);
      if (this.owner[t] >= 0) for (let g = t * this.stride, end = g + GENES + this.grown[t] * CELL_GENES; g < end; g += 7) h = Math.imul(h ^ bits[g], 0x01000193);
    }
    return h >>> 0;
  }
}

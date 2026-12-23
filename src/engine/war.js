/**
 * The war itself. One call to step() is one day:
 *
 *   1. supply   - how well each tile is connected to its capital
 *   2. decide   - every brain looks around and gives one order
 *   3. battle   - all orders happen at the same moment
 *   4. evolve   - conquerors copy their brains into captured land, and tiles
 *                 copy more successful friends
 *   5. grow     - tiles raise new troops, up to what their supply can feed
 */
import { hash, chance, hashText } from './random.js';
import { createMap, CITY, DEFENCE, GROWTH, TRAVEL } from './map.js';
import {
  GENES, IN, OUT, OUT_START, MAX_HIDDEN, SELF_INPUTS, squash,
  traitsFromSeed, founderBrain, mutateBrain, brainDistance,
} from './brain.js';

export const DAYS_PER_YEAR = 10;
export const WAR_YEARS = 500;
export const WIDTH = 84, HEIGHT = 56;

const FOUNDERS = 8;             // random brains each seed starts with
const FAMILY_GAP = 0.6;         // this different from its founder = a new family
/*
 * The balance of the war, tuned by measuring dozens of complete wars.
 * Early on, old walls protect each homeland, so clumsy young brains have time
 * to learn. Later the walls crumble and roads improve, so wars can be decided.
 */
const WALLS = 1.2;              // extra homeland defence in year 0...
const WALLS_GONE = 120;         // ...fading to nothing by this year
const ROADS_FROM = 100;         // roads start improving in this year...
const ROADS_PACE = 0.015;       // ...and reach this much further every year
const SUPPLY_REACH = 1.9;       // travel cost supplies survive, in map widths
const GUARD_STARVED = 0.5;      // defence with no supply...
const GUARD_SUPPLIED = 1.0;     // ...and how much full supply adds
const CROWDING = 0.08;          // share of unfed troops lost per day
const FULL_TILE = 100;          // troops a perfectly supplied tile can feed
const MAX_TROOPS = 400;
const CUT_OFF = 0xffff;         // supply distance of a tile with no road home
const MERIT_FADE = 0.96;
const FORWARD = [1, 0.5, -0.5, -1, -0.5, 0.5]; // toward enemy land, per direction

export const HOLD = 0, ATTACK = 1, HELP = 2;

/** Keep the two seeds' dice apart even when somebody types the same name twice. */
export function homeNumbers(seedA, seedB) {
  const a = hashText(seedA), b = hashText(seedB);
  return [a, a === b ? hash(b, 2) : b];
}

export class War {
  /**
   * @param {object} setup
   * @param {[string, string]} setup.seeds the two names the player typed
   * @param {number} [setup.mapNumber] pick another map for the same seeds
   * @param {boolean} [setup.evolve] false in the test arena, where brains stay frozen
   * @param {[Float32Array[], Float32Array[]]} [setup.brains] start from these brains instead
   */
  constructor({ seeds, mapNumber = 1, width = WIDTH, height = HEIGHT, evolve = true, brains = null, traits = null }) {
    this.seeds = seeds;
    this.mapNumber = mapNumber;
    this.evolve = evolve;
    this.homes = homeNumbers(...seeds);
    this.map = createMap(width, height, this.homes, mapNumber);
    this.traits = traits ?? seeds.map((name) => traitsFromSeed(hashText(name)));
    this.supplyReach = width * SUPPLY_REACH;

    const n = this.map.count;
    this.day = 0;
    this.owner = new Int8Array(n).fill(-1);
    this.troops = new Int32Array(n);
    this.genes = new Float32Array(n * GENES);
    this.family = new Uint16Array(n);
    this.copies = new Uint16Array(n);      // copies since the founding brain
    this.merit = new Float64Array(n);      // recent usefulness, used by evolve()
    this.signal = new Float32Array(n);
    this.supplyDistance = new Uint16Array(n);
    this.supply = new Float32Array(n);
    this.frontDistance = new Uint16Array(n);
    this.touching = new Uint8Array(n);     // enemy tiles next to this one
    this.order = new Int8Array(n);         // direction chosen today, or -1
    this.sent = new Int32Array(n);
    this.action = new Uint8Array(n);
    this.fought = new Uint8Array(n);
    this.taken = new Uint8Array(n);        // captured today
    this.capitals = [...this.map.capitals];
    this.winner = null;                    // 0, 1, or 'draw'
    this.reason = '';

    // Scratch space, reused every day.
    this.nextSignal = new Float32Array(n);
    this.friendly = new Int32Array(n);
    this.hostile = new Int32Array(n);
    this.queue = new Int32Array(n);
    this.hiddenBase = new Float64Array(MAX_HIDDEN);
    this.buckets = Array.from({ length: 5 }, () => new Int32Array(n * 6));
    this.captures = [];

    this.families = [null];                // index 0 is unused
    this.familyCount = [0, 0];
    this.settle(brains);
    this.measureSupply();
    this.measureFront();
    this.countLand();
  }

  settle(brains) {
    const { tiles, home, key } = this.map;
    const first = [[], []];
    const founders = [0, 1].map((side) => brains?.[side]
      ?? Array.from({ length: FOUNDERS }, (_, i) => founderBrain(hashText(this.seeds[side]), this.traits[side], i)));
    for (const side of [0, 1]) {
      for (const genes of founders[side]) {
        // Frozen arena brains do not need family records.
        first[side].push(this.evolve ? this.foundFamily(side, genes, 0) : 0);
      }
    }
    for (const t of tiles) {
      const side = home[t];
      const pick = hash(key[t], 5) % founders[side].length;
      this.owner[t] = side;
      this.troops[t] = 40;
      this.genes.set(founders[side][pick], t * GENES);
      this.family[t] = first[side][pick];
    }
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

  // 1. SUPPLY ---------------------------------------------------------------

  /** Shortest road from each capital through its own land, slower over rough ground. */
  measureSupply() {
    const { near, terrain, tiles } = this.map;
    const { supplyDistance: dist, owner, buckets } = this;
    dist.fill(CUT_OFF);
    const fill = [0, 0, 0, 0, 0];
    for (const side of [0, 1]) {
      const c = this.capitals[side];
      if (c >= 0) { dist[c] = 0; buckets[0][fill[0]++] = c; }
    }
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
          const nd = d + TRAVEL[terrain[n]];
          if (nd < dist[n]) { dist[n] = nd; buckets[nd % 5][fill[nd % 5]++] = n; }
        }
      }
      fill[b] = 0;
    }
    const reach = this.supplyReach * (1 + Math.max(0, this.day / DAYS_PER_YEAR - ROADS_FROM) * ROADS_PACE);
    for (const t of tiles) {
      this.supply[t] = dist[t] === CUT_OFF ? 0 : Math.max(0.15, 1 - dist[t] / reach);
    }
  }

  /** Steps from each tile to the nearest tile that touches the enemy. */
  measureFront() {
    const { near, tiles } = this.map;
    const { frontDistance: dist, owner, queue, touching } = this;
    let end = 0;
    dist.fill(CUT_OFF);
    for (const t of tiles) {
      let enemies = 0;
      for (let k = t * 6; k < t * 6 + 6; k++) if (near[k] >= 0 && owner[near[k]] === 1 - owner[t]) enemies++;
      touching[t] = enemies;
      if (enemies) { dist[t] = 0; queue[end++] = t; }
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

  /** Fill `x` with what tile t sees when it looks in direction d. */
  look(t, n, d, x) {
    const { owner, troops, supply, signal, frontDistance, touching, map } = this;
    const side = owner[t], enemy = owner[n] !== side;
    x[0] = 1;
    x[1] = troops[t] / FULL_TILE;
    x[2] = supply[t];
    x[3] = 1 / (1 + frontDistance[t]);
    x[4] = signal[t];
    x[5] = enemy ? 1 : 0;
    x[6] = enemy ? 0 : troops[n] / FULL_TILE;
    x[7] = enemy ? troops[n] / FULL_TILE : 0;
    x[8] = (troops[t] - troops[n]) / (troops[t] + troops[n]);
    x[9] = (DEFENCE[map.terrain[n]] - 1.1) * 2;
    x[10] = supply[n];
    x[11] = enemy ? 0 : frontDistance[t] - frontDistance[n];
    x[12] = (enemy ? touching[n] : 6 - touching[n]) / 6;
    x[13] = enemy ? 0 : signal[n];
    x[14] = FORWARD[side ? (d + 3) % 6 : d];
  }

  /** Every brain gives its order. This is the busiest code in the game. */
  decide() {
    const { near, tiles } = this.map;
    const { owner, genes, hiddenBase, order, sent, action, troops, nextSignal } = this;
    const x = new Float64Array(IN);
    for (const t of tiles) {
      const side = owner[t], hidden = this.traits[side].hidden, base = t * GENES;
      let best = 0, bestDir = -1, bestShare = 0, voice = 0, looks = 0, ready = false;
      for (let turn = 0; turn < 6; turn++) {
        const d = side ? (turn + 3) % 6 : turn; // each side sees the map from its own end
        const n = near[t * 6 + d];
        if (n < 0 || owner[n] < 0) continue;
        this.look(t, n, d, x);
        if (!ready) { // the tile's own five inputs are the same for all six looks
          for (let h = 0; h < hidden; h++) {
            let sum = 0;
            for (let i = 0, g = base + h * IN; i < SELF_INPUTS; i++) sum += genes[g + i] * x[i];
            hiddenBase[h] = sum;
          }
          ready = true;
        }
        const o = base + OUT_START;
        let go = genes[o + MAX_HIDDEN], many = genes[o + 2 * MAX_HIDDEN + 1], say = genes[o + 3 * MAX_HIDDEN + 2];
        for (let h = 0; h < hidden; h++) {
          let sum = hiddenBase[h];
          for (let i = SELF_INPUTS, g = base + h * IN; i < IN; i++) sum += genes[g + i] * x[i];
          const cell = squash(sum);
          go += genes[o + h] * cell;
          many += genes[o + MAX_HIDDEN + 1 + h] * cell;
          say += genes[o + 2 * (MAX_HIDDEN + 1) + h] * cell;
        }
        voice += squash(say);
        looks++;
        if (go > best) { best = go; bestDir = d; bestShare = 0.5 + 0.45 * squash(many); }
      }
      nextSignal[t] = looks ? voice / looks : 0;
      const force = bestDir < 0 ? 0 : Math.min(troops[t] - 1, Math.floor(troops[t] * bestShare));
      order[t] = force > 0 ? bestDir : -1;
      sent[t] = force > 0 ? force : 0;
      action[t] = force <= 0 ? HOLD : owner[near[t * 6 + bestDir]] === side ? HELP : ATTACK;
    }
    [this.signal, this.nextSignal] = [nextSignal, this.signal];
  }

  /** What tile t sees in each of its six directions, for the brain viewer. */
  looks(t) {
    const all = [];
    for (let d = 0; d < 6; d++) {
      const n = this.map.near[t * 6 + d];
      if (n < 0 || this.owner[n] < 0) { all.push(null); continue; }
      const x = new Float64Array(IN);
      this.look(t, n, d, x);
      all.push(Array.from(x));
    }
    return all;
  }

  // 3. BATTLE ---------------------------------------------------------------

  battle() {
    const { near, tiles, terrain, key, home } = this.map;
    const { owner, troops, order, sent, action, friendly, hostile, fought, merit, supply } = this;
    friendly.fill(0);
    hostile.fill(0);
    fought.fill(0);
    this.captures.length = 0;
    const walls = 1 + WALLS * Math.max(0, 1 - this.day / DAYS_PER_YEAR / WALLS_GONE);
    for (const t of tiles) {
      if (order[t] < 0) continue;
      const target = near[t * 6 + order[t]];
      troops[t] -= sent[t];
      if (action[t] === HELP) friendly[target] += sent[t]; else hostile[target] += sent[t];
    }

    // Helpers share the merit of the friend they strengthened, so good
    // logistics spreads as well as good fighting.
    const earned = this.earned ??= new Float64Array(owner.length);
    for (const t of tiles) {
      earned[t] = 0;
      if (action[t] !== HELP) continue;
      const n = near[t * 6 + order[t]];
      earned[t] = 0.04 * merit[n] * sent[t] / (troops[n] + friendly[n]);
    }

    for (const t of tiles) {
      const defenders = troops[t] + friendly[t];
      const attackers = hostile[t];
      if (!attackers) { troops[t] = Math.min(MAX_TROOPS, defenders); continue; }
      fought[t] = 1;
      let sides = 0, leader = -1;
      for (let k = 0; k < 6; k++) {
        const n = near[t * 6 + k];
        if (n < 0 || action[n] !== ATTACK || near[n * 6 + order[n]] !== t) continue;
        sides++;
        if (leader < 0 || sent[n] > sent[leader] || (sent[n] === sent[leader] && key[n] > key[leader])) leader = n;
      }
      // Attacking from several sides at once is worth more; starving defenders are worth less.
      const luck = 0.9 + 0.2 * chance(key[t], this.day, 11);
      const push = attackers * (1 + 0.15 * (sides - 1)) * luck;
      const guard = defenders * DEFENCE[terrain[t]] * (GUARD_STARVED + GUARD_SUPPLIED * supply[t]) * (home[t] === owner[t] ? walls : 1);
      const taken = push > guard;
      const killed = taken ? defenders : defenders * push / guard;
      for (let k = 0; k < 6; k++) {
        const n = near[t * 6 + k];
        if (n < 0 || action[n] !== ATTACK || near[n * 6 + order[n]] !== t) continue;
        const share = sent[n] / attackers;
        const lost = taken ? sent[n] * guard / push : sent[n];
        earned[n] += share * (killed + (taken ? 60 : 0)) - lost * 0.8;
      }
      if (taken) {
        this.captures.push(t, leader, Math.min(MAX_TROOPS, Math.max(1, Math.floor(attackers * (1 - guard / push)))));
      } else {
        earned[t] += attackers - killed * 0.8;
        troops[t] = Math.min(MAX_TROOPS, Math.max(1, Math.floor(defenders - killed)));
      }
    }
    for (const t of tiles) merit[t] = merit[t] * MERIT_FADE + earned[t];
  }

  // 4. EVOLVE ---------------------------------------------------------------

  /** The whole learning system is these two rules, plus the small mistakes made while copying. */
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

    // Rule 2: now and then a tile learns from a friend who has been more useful.
    if (this.evolve) {
      for (const t of map.tiles) {
        const side = owner[t];
        if (this.taken[t]) continue; // it has just been given a new brain
        if (chance(map.key[t], this.day, 31) >= traits[side].curiosity) continue;
        const d = (hash(map.key[t], this.day, 32) + side * 3) % 6;
        const n = map.near[t * 6 + d];
        if (n < 0 || owner[n] !== side || merit[n] < merit[t]) continue;
        copies.push(t, n, side);
      }
    }
    this.copyAll(copies);

    for (let i = 0; i < captures.length; i += 3) {
      const land = captures[i];
      owner[land] = copies[i + 2];
      this.troops[land] = captures[i + 2];
      this.signal[land] = 0;
      this.action[land] = HOLD;
    }
  }

  /** Make every copy from this morning's brains first, then move them all in together. */
  copyAll(copies) {
    const { genes, family, merit, traits, map } = this;
    const total = copies.length / 3;
    if (!this.nursery || this.nursery.length < total * GENES) this.nursery = new Float32Array(total * GENES * 2);
    const nursery = this.nursery, facts = [];
    for (let i = 0; i < total; i++) {
      const child = copies[i * 3], parent = copies[i * 3 + 1], side = copies[i * 3 + 2];
      const at = i * GENES;
      nursery.set(genes.subarray(parent * GENES, (parent + 1) * GENES), at);
      let line = family[parent];
      if (this.evolve) {
        mutateBrain(nursery, at, traits[side], hash(map.key[child], this.day, 21));
        const drifted = brainDistance(nursery, at, this.families[line].genes, 0, traits[side].links) > FAMILY_GAP;
        if (drifted && this.families.length < 65535) line = this.foundFamily(side, nursery.subarray(at, at + GENES), line);
      }
      facts.push(line, Math.min(65535, this.copies[parent] + 1), merit[parent] * 0.5);
    }
    for (let i = 0; i < total; i++) {
      const child = copies[i * 3];
      genes.set(nursery.subarray(i * GENES, (i + 1) * GENES), child * GENES);
      family[child] = facts[i * 3];
      this.copies[child] = facts[i * 3 + 1];
      merit[child] = facts[i * 3 + 2];
    }
  }

  // 5. GROW -----------------------------------------------------------------

  grow() {
    const { tiles, terrain } = this.map;
    const { troops, supply } = this;
    for (const t of tiles) {
      const fed = Math.floor(FULL_TILE * supply[t]) + (terrain[t] === CITY ? 40 : 0);
      if (supply[t] === 0) troops[t] -= Math.ceil(troops[t] * 0.06);      // surrounded: starving
      else if (troops[t] < fed) troops[t] = Math.min(fed, troops[t] + GROWTH[terrain[t]]);
      else troops[t] -= Math.ceil((troops[t] - fed) * CROWDING);              // too many to feed
      if (troops[t] < 1) troops[t] = 1;
    }
  }

  /** A government whose capital falls flees to its safest city. With no city left, the war is over. */
  checkCapitals() {
    for (const side of [0, 1]) {
      if (this.owner[this.capitals[side]] === side) continue;
      let refuge = -1;
      for (const c of this.map.cities) {
        if (this.owner[c] !== side) continue;
        const safer = refuge < 0 ? 1 : this.frontDistance[c] - this.frontDistance[refuge] || this.map.key[c] - this.map.key[refuge];
        if (safer > 0) refuge = c;
      }
      this.capitals[side] = refuge;
    }
    const alive = this.capitals.map((c) => c >= 0);
    if (alive[0] && alive[1]) return;
    this.winner = alive[0] === alive[1] ? 'draw' : alive[0] ? 0 : 1;
    this.reason = 'conquest';
  }

  countLand() {
    this.land = [0, 0];
    for (const t of this.map.tiles) this.land[this.owner[t]]++;
  }

  step() {
    if (this.winner !== null) return false;
    this.decide();
    this.battle();
    this.evolveBrains();
    this.checkCapitals();
    this.measureSupply();
    this.measureFront();
    this.grow();
    this.countLand();
    this.day++;
    if (this.winner === null && this.day >= WAR_YEARS * DAYS_PER_YEAR) {
      this.winner = this.land[0] === this.land[1] ? 'draw' : this.land[0] > this.land[1] ? 0 : 1;
      this.reason = 'time';
    }
    return true;
  }

  get year() { return Math.floor(this.day / DAYS_PER_YEAR); }

  /** One number that changes if anything at all in the war is different. */
  fingerprint() {
    let h = hash(this.day, this.land[0], this.land[1]);
    const bits = new Uint32Array(this.genes.buffer);
    for (const t of this.map.tiles) {
      h = hash(h, this.owner[t], this.troops[t], this.family[t]);
      for (let g = t * GENES; g < (t + 1) * GENES; g += 7) h = Math.imul(h ^ bits[g], 0x01000193);
    }
    return h >>> 0;
  }
}

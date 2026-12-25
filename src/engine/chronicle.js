/**
 * The war log: turns measured numbers into plain sentences.
 *
 * Every line is written from something that was counted. It says what happened
 * and never guesses why, because nobody, including this code, knows what a
 * brain was "thinking".
 */
import { DAYS_PER_YEAR, RUIN_FROM, ATTACK, HELP } from './war.js';
import { ROLES } from './brain.js';
import { MOVES } from './moves.js';
import { TACTICS, PROOF_WINS, PROOF_DUELS } from './tactics.js';

const percent = (x) => `${Math.round(x * 100)}%`;
const FAMILY_LEADS = 0.3;     // a family must hold this much of its side to be news
const BEHAVIOUR_SHIFT = 0.08; // and must behave at least this differently to be compared
const SIDE_SHIFT = 0.15;      // a whole side changing its habits this much is news too
const ROLE_SHIFT = 0.2;       // the same for the units it fields at the front

export class Chronicle {
  constructor(war) {
    this.war = war;
    this.entries = [];
    this.years = [];
    this.lastTold = new Map();
    this.cityOwner = war.map.cities.map((c) => war.owner[c]);
    this.cellsTold = war.seeds.map(() => 0);
    this.cityFlips = war.map.cities.map(() => 0);
    this.leader = war.seeds.map(() => 0);
    this.habits = war.seeds.map(() => null);
    this.sideHabits = war.seeds.map(() => null);
    this.low = war.seeds.map(() => null);
    this.ahead = -1;
    this.settled = false;
    this.gains = war.seeds.map(() => new Float64Array(war.map.cities.length));
    this.fresh = new Map();
    this.nearestCity = this.measureCities();
    this.record();
    this.introduce();
  }

  name(side) { return this.war.seeds[side]; }
  familyName(id) { const f = this.war.families[id]; return `${this.name(f.side)} #${f.number}`; }
  cityNear(tile) { return this.war.map.names[this.nearestCity[tile]]; }
  cityName(tile) { return this.war.map.names[this.war.map.cities.indexOf(tile)]; }

  measureCities() {
    const { cities, width, count } = this.war.map;
    const at = (t) => [t % width + (Math.floor(t / width) & 1) / 2, Math.floor(t / width) * 0.866];
    return Uint8Array.from({ length: count }, (_, t) => {
      const [x, y] = at(t);
      let best = 0, bestGap = Infinity;
      cities.forEach((c, i) => {
        const [cx, cy] = at(c), gap = (cx - x) ** 2 + (cy - y) ** 2;
        if (gap < bestGap) { best = i; bestGap = gap; }
      });
      return best;
    });
  }

  tell(kind, side, tile, text) {
    this.entries.push({ year: this.war.year, kind, side, tile, text });
  }

  /** True at most once every `years` for the same subject, so the log stays readable. */
  due(subject, years) {
    const last = this.lastTold.get(subject);
    if (last !== undefined && this.war.year - last < years) return false;
    this.lastTold.set(subject, this.war.year);
    return true;
  }

  introduce() {
    this.war.seeds.forEach((name, side) => {
      const t = this.war.traits[side];
      const pace = t.mutationRate * t.mutationSize;
      const style = pace > 0.045 ? 'changes fast' : pace > 0.022 ? 'changes steadily' : 'changes slowly';
      const champion = this.war.champions[side];
      this.tell('start', side, this.war.capitals[side], champion
        ? `${name} is a champion raised from the seed ${champion.seed}. It begins at ${this.cityNear(this.war.capitals[side])} with a brain that already won a war.`
        : `${name} begins at ${this.cityNear(this.war.capitals[side])}. Each brain has ${t.hidden} hidden cells and ${t.links} links, and ${style} when copied.`);
    });
  }

  /** Call once after every war.step(). */
  watch() {
    const { war } = this;
    for (let i = 0; i < war.captures.length; i += 3) {
      const tile = war.captures[i];
      if (war.owner[tile] >= 0) this.gains[war.owner[tile]][this.nearestCity[tile]]++;
    }
    if (war.day % DAYS_PER_YEAR >= DAYS_PER_YEAR / 2 || war.day % DAYS_PER_YEAR === 0) this.countHabits();
    this.watchWorld();
    this.watchCapitals();
    if (war.day % DAYS_PER_YEAR === 0 || war.winner !== null) this.closeYear();
  }

  watchWorld() {
    const { war } = this;
    for (const { side, kind, tile } of war.newMoves) {
      const near = this.cityNear(tile), name = this.name(side);
      this.tell('move', side, tile, {
        fort: `The leader of ${name} builds a fort near ${near}.`,
        road: `The leader of ${name} builds a road from the capital to the land near ${near}.`,
        supplies: `The leader of ${name} drops supplies near ${near}.`,
        bless: `The leader of ${name} blesses a brain near ${near}, and its neighbours learn from it.`,
      }[kind] ?? `The leader of ${name} uses ${MOVES[kind].name}.`);
    }
    if (!war.years && war.day === RUIN_FROM * DAYS_PER_YEAR && war.winner === null) this.tell('event', -1, -1, 'Three centuries of war. Forts, hills and walls everywhere begin to crumble, and from now on attackers have the advantage.');
    const event = war.happened;
    if (event) {
      this.tell('event', event.side, event.tile, {
        winter: 'A harsh winter begins. No new troops are raised, and supplies do not reach as far.',
        plague: `Plague breaks out near ${event.tile >= 0 ? this.cityNear(event.tile) : 'the coast'} and in the matching places of every homeland. It travels with marching troops.`,
        flood: `The sea floods the coast. ${event.tiles} settled tiles lose most of their troops.`,
        rebellion: event.kind === 'rebellion' ? `Rebellion! ${event.tiles} badly supplied tiles near ${this.cityNear(event.tile)} throw out ${this.name(event.side)}.` : '',
      }[event.kind]);
    }
    if (this.hadPlague && !war.plague) this.tell('event', -1, -1, `The plague ends. It killed ${war.plagueDead.toLocaleString('en')} troops.`);
    this.hadPlague = war.plague;
  }

  /** How brains behave: per family and per side, over the second half of each year. */
  countHabits() {
    const { war, fresh } = this;
    const { owner, action, sent, troops, family, order, frontDistance, role, map } = war;
    for (const t of map.tiles) {
      if (owner[t] < 0) continue;
      let f = fresh.get(family[t]);
      if (!f) fresh.set(family[t], f = { side: owner[t], tiles: 0, front: 0, attacks: 0, helps: 0, forward: 0, force: 0, moves: 0, r0: 0, r1: 0, r2: 0, r3: 0, sample: t });
      f.tiles++;
      if (frontDistance[t] === 0) { f.front++; f[`r${role[t]}`]++; if (action[t] === ATTACK) f.attacks++; }
      if (action[t] === HELP) {
        f.helps++;
        if (frontDistance[map.near[t * 6 + order[t]]] < frontDistance[t]) f.forward++;
      }
      if (sent[t]) { f.moves++; f.force += sent[t] / (sent[t] + troops[t]); }
    }
  }

  static habitsOf(f) {
    return {
      attack: f.front ? f.attacks / f.front : 0,
      forward: f.helps ? f.forward / f.helps : 0,
      force: f.moves ? f.force / f.moves : 0,
      roles: [f.r0, f.r1, f.r2, f.r3].map((r) => (f.front ? r / f.front : 0)),
      front: f.front,
    };
  }

  watchCapitals() {
    for (const { side, city, by, refuge } of this.war.fallen) {
      const fell = this.cityName(city), taker = by >= 0 ? this.name(by) : 'Rebels';
      this.tell('capital', by >= 0 ? by : side, city, refuge < 0
        ? `${taker} ${by >= 0 ? 'takes' : 'take'} ${fell}, the last city of ${this.name(side)}. ${this.name(side)} is out of the war.`
        : `${this.name(side)} loses its capital, ${fell}. The government flees to ${this.cityName(refuge)}.`);
      this.lastTold.set(`city${this.war.map.cities.indexOf(city)}`, this.war.year);
    }
  }

  closeYear() {
    const { war } = this;
    const total = war.map.tiles.length;
    this.record();
    this.watchCities();
    const now = this.years[this.years.length - 1];
    const then = this.years[Math.max(0, this.years.length - 11)];

    if (!this.settled && now.wild < total * 0.03) {
      this.settled = true;
      war.seeds.forEach((_, s) => this.lastTold.set(`push${s}`, war.year - 10));
      const order = war.seeds.map((_, s) => s).sort((a, b) => now.land[b] - now.land[a]);
      this.tell('settled', order[0], -1, `The race for wild land is over. ${order.map((s) => `${this.name(s)} has ${percent(now.land[s] / total)}`).join(', ')}.`);
    }
    if (this.settled) {
      const change = now.land.map((l, s) => l - then.land[s]);
      const pusher = change.indexOf(Math.max(...change));
      if (change[pusher] >= total * 0.025 && this.due(`push${pusher}`, 20)) {
        const spot = this.gains[pusher].indexOf(Math.max(...this.gains[pusher]));
        this.tell('push', pusher, war.map.cities[spot],
          `${this.name(pusher)} pushes forward near ${war.map.names[spot]}: ${change[pusher]} tiles gained in 10 years.`);
      }
    }

    // Who is ahead, ignoring wobbles of less than two percent.
    const ranked = now.land.map((l, s) => [l, s]).sort((a, b) => b[0] - a[0]);
    if (ranked[0][1] !== this.ahead && ranked[0][0] - ranked[1][0] > total * 0.02) {
      const [land, side] = ranked[0];
      if (this.ahead >= 0) this.tell('lead', side, war.capitals[side], `${this.name(side)} takes the lead with ${percent(land / total)} of the land.`);
      this.ahead = side;
    }

    war.seeds.forEach((_, side) => {
      if (!war.alive[side]) return;
      const share = now.land[side] / total, low = this.low[side];
      if (this.settled) {
        if (!low || share < low.share) this.low[side] = { share, year: war.year };
        else if (low.share < 0.84 / war.sides && share > low.share + 0.08) {
          this.tell('comeback', side, war.capitals[side],
            `${this.name(side)} turns the war around: from ${percent(low.share)} of the land in year ${low.year} to ${percent(share)} now.`);
          this.low[side] = { share, year: war.year };
        }
      }
      if (war.winner === null && now.cutOff[side] >= 15 && this.due(`cut${side}`, 25)) {
        const tile = war.map.tiles.find((t) => war.owner[t] === side && war.supply[t] === 0);
        this.tell('cutoff', side, tile, `${now.cutOff[side]} tiles of ${this.name(side)} near ${this.cityNear(tile)} are surrounded and starving.`);
      }
      const cells = Math.floor(now.grown[side]);
      if (cells > this.cellsTold[side]) {
        this.cellsTold[side] = cells;
        const size = war.traits[side].hidden;
        this.tell('cells', side, -1, `The brains of ${this.name(side)} are growing: on average ${cells} new ${cells === 1 ? 'cell' : 'cells'} each, on top of the ${size} they started with.`);
      }
      this.watchFamilies(side);
    });
    for (const gains of this.gains) for (let i = 0; i < gains.length; i++) gains[i] *= 0.85;
    this.fresh.clear();

    if (war.winner !== null) this.finish();
  }

  watchCities() {
    const { war } = this;
    war.map.cities.forEach((c, i) => {
      const side = war.owner[c], before = this.cityOwner[i];
      if (side === before) return;
      this.cityOwner[i] = side;
      this.cityFlips[i]++;
      if (side < 0 || !this.due(`city${i}`, 15)) return;
      const verb = before < 0 && war.year < 40 ? 'settles' : war.map.home[c] === side && before >= 0 ? 'wins back' : 'captures';
      const flips = this.cityFlips[i];
      this.cityFlips[i] = 0;
      this.tell('city', side, c, `${this.name(side)} ${verb} ${war.map.names[i]}.${flips > 2 ? ` The city has changed hands ${flips} times since it was last reported.` : ''}`);
    });
  }

  watchFamilies(side) {
    let top = null, topId = 0, all = 0;
    const sum = { front: 0, attacks: 0, helps: 0, forward: 0, moves: 0, force: 0, r0: 0, r1: 0, r2: 0, r3: 0 };
    for (const [id, f] of this.fresh) {
      if (f.side !== side) continue;
      all += f.tiles;
      for (const k in sum) sum[k] += f[k];
      if (!top || f.tiles > top.tiles) { top = f; topId = id; }
    }
    if (!top) return;
    const whole = Chronicle.habitsOf(sum);
    this.years[this.years.length - 1].attack[side] = whole.attack;
    this.watchHabits(side, whole);
    const share = top.tiles / all;
    this.years[this.years.length - 1].topFamily[side] = { id: topId, name: this.familyName(topId), share };
    if (topId === this.leader[side] || share < FAMILY_LEADS || top.front < 30 || !this.due(`family${side}`, 15)) return;

    const habits = Chronicle.habitsOf(top), before = this.habits[side];
    this.leader[side] = topId;
    this.habits[side] = habits;
    let text = `A new brain family, ${this.familyName(topId)}, now runs ${percent(share)} of ${this.name(side)}.`;
    if (before) {
      const notes = [];
      const compare = (key, more, less) => {
        const gap = habits[key] - before[key];
        if (Math.abs(gap) >= BEHAVIOUR_SHIFT) notes.push(`${gap > 0 ? more : less} (${percent(before[key])} to ${percent(habits[key])})`);
      };
      compare('attack', 'attacks more often at the front', 'attacks less often at the front');
      compare('forward', 'sends more of its help toward the front', 'sends less of its help toward the front');
      compare('force', 'commits more troops per move', 'commits fewer troops per move');
      if (notes.length) text += ` Compared with the last leading family, it ${notes.join(' and ')}.`;
    }
    this.tell('family', side, top.sample, text);
  }

  /** Slow changes in how a whole side fights, whichever family is behind them. */
  watchHabits(side, now) {
    const { war } = this;
    const old = this.sideHabits[side];
    if (now.front < 100) return;
    if (!old) { if (war.year >= 8) this.sideHabits[side] = { ...now, year: war.year }; return; }
    const word = (gap) => (gap > 0 ? 'up' : 'down');
    const attack = now.attack - old.attack, forward = now.forward - old.forward;
    const shifts = now.roles.map((r, i) => Math.abs(r - old.roles[i]));
    const kind = shifts.indexOf(Math.max(...shifts));
    if (Math.max(Math.abs(attack), Math.abs(forward)) < SIDE_SHIFT && shifts[kind] < ROLE_SHIFT) return;
    if (!this.due(`habits${side}`, 30)) return;
    const since = `from ${'{old}'} in year ${old.year}`;
    if (shifts[kind] >= ROLE_SHIFT) {
      this.tell('habit', side, -1, `${this.name(side)} changes its army: ${percent(now.roles[kind])} of its front is now ${ROLES[kind].name === 'wall' ? 'walls' : ROLES[kind].name}, ${word(now.roles[kind] - old.roles[kind])} ${since.replace('{old}', percent(old.roles[kind]))}.`);
    } else if (Math.abs(attack) >= Math.abs(forward)) {
      this.tell('habit', side, -1, `${this.name(side)} fights differently: its front tiles now attack ${percent(now.attack)} of the time, ${word(attack)} ${since.replace('{old}', percent(old.attack))}.`);
    } else {
      this.tell('habit', side, -1, `${this.name(side)} moves differently: ${percent(now.forward)} of its help now goes toward the front, ${word(forward)} ${since.replace('{old}', percent(old.forward))}.`);
    }
    this.sideHabits[side] = { ...now, year: war.year };
  }

  /** The numbers behind the log, one row a year. */
  record() {
    const { war } = this;
    const zero = () => war.seeds.map(() => 0);
    const troops = zero(), cutOff = zero(), depth = zero(), grown = zero();
    let battles = 0, wild = 0;
    for (const t of war.map.tiles) {
      battles += war.fought[t];
      const side = war.owner[t];
      if (side < 0) { wild++; continue; }
      troops[side] += war.troops[t];
      depth[side] += war.copies[t];
      grown[side] += war.grown[t];
      if (war.supply[t] === 0) cutOff[side]++;
    }
    this.years.push({
      year: war.year, land: [...war.land], wild, troops, cutOff, battles,
      copies: depth.map((d, side) => (war.land[side] ? d / war.land[side] : 0)),
      grown: grown.map((g, side) => (war.land[side] ? g / war.land[side] : 0)),
      topFamily: war.seeds.map(() => null), attack: zero(),
    });
  }

  /** Results from the test arena, which runs beside the war. */
  addTest({ year, side, results }) {
    const parts = results.map(({ versus, wins, duels }) => {
      const verdict = wins >= duels * 0.75 ? 'beat' : wins <= duels * 0.25 ? 'lost to' : 'were about level with';
      return `${verdict} ${versus === 0 ? 'their year 0 ancestors' : `the brains of year ${versus}`} ${wins} to ${duels - wins}`;
    });
    const entry = {
      year, kind: 'test', side, tile: -1, results,
      text: `Test on unseen maps: ${this.name(side)}'s brains ${parts.join(', and ')}.`,
    };
    return this.insert(entry);
  }

  /** Test results arrive late, so they are put where they belong. */
  insert(entry) {
    let at = this.entries.length;
    while (at > 0 && this.entries[at - 1].year > entry.year) at--;
    this.entries.splice(at, 0, entry);
    return entry;
  }

  static compare({ id, now, then }) {
    const tactic = TACTICS.find((t) => t.id === id);
    const points = (x) => `${Math.round(x * 100)} points`;
    return tactic.amount
      ? `It ${tactic.does}: the difference is ${points(now)}. In the same places, its year 0 ancestors would make it ${points(then)}.`
      : `It ${tactic.does}: ${percent(Math.max(0, now))} of the time. In the same places, its year 0 ancestors would do so ${percent(Math.max(0, then))} of the time.`;
  }

  /**
   * A side does something its ancestors did not, and we have tested whether it
   * helps. Only a clear answer is news; the rest is on the tactics page.
   * Returns null when there is nothing to tell.
   */
  addTactic(result) {
    const { year, side, id, wins, duels, example } = result;
    const tactic = TACTICS.find((t) => t.id === id), name = this.name(side);
    const clear = duels * PROOF_WINS / PROOF_DUELS, proven = wins >= clear;
    if (!proven && duels - wins < clear) return null;
    const test = proven ? `And it matters: take it away, and its brains lose to themselves ${duels - wins} to ${wins}.`
      : `But it seems to be a bad habit: take it away, and its brains beat themselves ${duels - wins} to ${wins}.`;
    return this.insert({
      year, kind: proven ? 'discovery' : 'tactic', side, tile: -1, pairs: example?.pairs ?? [], at: example?.year,
      text: `${proven ? `Discovery: ${name} has learned to ${tactic.verb}.` : `${name} has learned to ${tactic.verb}.`} ${Chronicle.compare(result)} ${test}`,
    });
  }

  finish() {
    const { war } = this;
    const total = war.map.tiles.length;
    if (war.winner === 'draw') this.tell('end', -1, -1, `The war ends in a draw after ${war.year} years.`);
    else if (war.reason === 'conquest') this.tell('end', war.winner, war.capitals[war.winner], `${this.name(war.winner)} wins the war in year ${war.year}.`);
    else this.tell('end', war.winner, war.capitals[war.winner], `${war.reason === 'ended' ? 'The war was called off.' : 'Time is up.'} ${this.name(war.winner)} wins with ${percent(war.land[war.winner] / total)} of the land.`);
  }
}

/** The whole log as text, optionally with every year's numbers. */
export function logAsText(seeds, mapNumber, entries, years = null) {
  const lines = [`Two Seeds: ${seeds.join(' against ')}, map ${mapNumber}`, ''];
  for (const e of entries) lines.push(`Year ${String(e.year).padStart(3)}  ${e.text}`);
  if (years) {
    const keys = [['land', 0], ['troops', 0], ['cutOff', 0], ['copies', 1], ['grown', 2], ['attack', 3]];
    lines.push('', ['year', ...keys.flatMap(([k]) => seeds.map((_, i) => `${k}_${i + 1}`)), 'wild', 'battles'].join(','));
    for (const y of years) lines.push([y.year, ...keys.flatMap(([k, digits]) => y[k].map((v) => v.toFixed(digits))), y.wild, y.battles].join(','));
  }
  return lines.join('\n') + '\n';
}

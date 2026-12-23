/**
 * The war log: turns measured numbers into plain sentences.
 *
 * Every line is written from something that was counted. It says what happened
 * and never guesses why, because nobody, including this code, knows what a
 * brain was "thinking".
 */
import { DAYS_PER_YEAR, ATTACK, HELP } from './war.js';

const percent = (x) => `${Math.round(x * 100)}%`;
const FAMILY_LEADS = 0.3;    // a family must hold this much of its side to be news
const BEHAVIOUR_SHIFT = 0.08; // and must behave at least this differently to be compared
const SIDE_SHIFT = 0.15;      // a whole side changing its habits this much is news too

export class Chronicle {
  constructor(war) {
    this.war = war;
    this.entries = [];
    this.years = [];
    this.lastTold = new Map();
    this.capitals = [...war.capitals];
    this.cityOwner = war.map.cities.map((c) => war.owner[c]);
    this.cityFlips = war.map.cities.map(() => 0);
    this.leader = [0, 0];
    this.habits = [null, null];
    this.sideHabits = [null, null];
    this.ahead = -1;
    this.low = [null, null];
    this.gains = [0, 1].map(() => new Float64Array(war.map.cities.length));
    this.fresh = new Map();
    this.nearestCity = this.measureCities();
    this.record();
    this.introduce();
  }

  name(side) { return this.war.seeds[side]; }
  familyName(id) { const f = this.war.families[id]; return `${this.name(f.side)} #${f.number}`; }
  cityNear(tile) { return this.war.map.names[this.nearestCity[tile]]; }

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
    for (const side of [0, 1]) {
      const t = this.war.traits[side];
      const pace = t.mutationRate * t.mutationSize;
      const style = pace > 0.045 ? 'changes fast' : pace > 0.022 ? 'changes steadily' : 'changes slowly';
      this.tell('start', side, this.war.capitals[side],
        `${this.name(side)} begins at ${this.cityNear(this.war.capitals[side])}. Each brain has ${t.hidden} hidden cells and ${t.links} links, and ${style} when copied.`);
    }
  }

  /** Call once after every war.step(). */
  watch() {
    const { war } = this;
    for (let i = 0; i < war.captures.length; i += 3) {
      const tile = war.captures[i];
      this.gains[war.owner[tile]][this.nearestCity[tile]]++;
    }
    if (war.day % DAYS_PER_YEAR >= DAYS_PER_YEAR / 2 || war.day % DAYS_PER_YEAR === 0) this.countHabits();
    this.watchCapitals();
    if (war.day % DAYS_PER_YEAR === 0 || war.winner !== null) this.closeYear();
  }

  /** How brains behave: per family and per side, over the second half of each year. */
  countHabits() {
    const { war, fresh } = this;
    const { owner, action, sent, troops, family, order, frontDistance, map } = war;
    for (const t of map.tiles) {
      let f = fresh.get(family[t]);
      if (!f) fresh.set(family[t], f = { side: owner[t], tiles: 0, front: 0, attacks: 0, helps: 0, forward: 0, force: 0, moves: 0, sample: t });
      f.tiles++;
      if (frontDistance[t] === 0) { f.front++; if (action[t] === ATTACK) f.attacks++; }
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
      front: f.front,
    };
  }

  watchCapitals() {
    const { war } = this;
    for (const side of [0, 1]) {
      const now = war.capitals[side], before = this.capitals[side];
      if (now === before) continue;
      this.capitals[side] = now;
      const fell = war.map.names[war.map.cities.indexOf(before)];
      this.tell('capital', 1 - side, before, now < 0
        ? `${this.name(1 - side)} takes ${fell}, the last city of ${this.name(side)}.`
        : `${this.name(side)} loses its capital, ${fell}. The government flees to ${war.map.names[war.map.cities.indexOf(now)]}.`);
      this.lastTold.set(`city${war.map.cities.indexOf(before)}`, war.year);
    }
  }

  closeYear() {
    const { war } = this;
    const total = war.map.tiles.length;
    this.record();
    this.watchCities();

    const then = this.years[Math.max(0, this.years.length - 11)];
    const now = this.years[this.years.length - 1];
    const change = now.land[0] - then.land[0];
    const pusher = change > 0 ? 0 : 1;
    if (Math.abs(change) >= total * 0.02 && this.due(`push${pusher}`, 20)) {
      const spot = this.gains[pusher].indexOf(Math.max(...this.gains[pusher]));
      this.tell('push', pusher, war.map.cities[spot],
        `${this.name(pusher)} pushes forward near ${war.map.names[spot]}: ${Math.abs(change)} tiles gained in 10 years.`);
    }

    // Who is ahead, ignoring wobbles of less than one percent.
    const lead = (now.land[0] - now.land[1]) / total;
    const ahead = lead > 0.02 ? 0 : lead < -0.02 ? 1 : this.ahead;
    if (ahead !== this.ahead) {
      if (this.ahead >= 0) this.tell('lead', ahead, war.capitals[ahead], `${this.name(ahead)} takes the lead with ${percent(now.land[ahead] / total)} of the land.`);
      this.ahead = ahead;
    }

    for (const side of [0, 1]) {
      const share = now.land[side] / total;
      const low = this.low[side];
      if (!low || share < low.share) this.low[side] = { share, year: war.year };
      else if (low.share < 0.42 && share > low.share + 0.07) {
        this.tell('comeback', side, war.capitals[side],
          `${this.name(side)} turns the war around: from ${percent(low.share)} of the land in year ${low.year} to ${percent(share)} now.`);
        this.low[side] = { share, year: war.year };
      }
      if (war.winner === null && now.cutOff[side] >= 15 && this.due(`cut${side}`, 25)) {
        const tile = war.map.tiles.find((t) => war.owner[t] === side && war.supply[t] === 0);
        this.tell('cutoff', side, tile, `${now.cutOff[side]} tiles of ${this.name(side)} near ${this.cityNear(tile)} are surrounded and starving.`);
      }
      this.watchFamilies(side);
    }
    for (const gains of this.gains) for (let i = 0; i < gains.length; i++) gains[i] *= 0.85;
    this.fresh.clear();

    if (war.winner !== null) this.finish();
  }

  watchCities() {
    const { war } = this;
    war.map.cities.forEach((c, i) => {
      const side = war.owner[c];
      if (side === this.cityOwner[i]) return;
      this.cityOwner[i] = side;
      this.cityFlips[i]++;
      if (!this.due(`city${i}`, 15)) return;
      const verb = war.map.home[c] === side ? 'wins back' : 'captures';
      const flips = this.cityFlips[i];
      this.cityFlips[i] = 0;
      this.tell('city', side, c, `${this.name(side)} ${verb} ${war.map.names[i]}.${flips > 2 ? ` The city has changed hands ${flips} times since it was last reported.` : ''}`);
    });
  }

  watchFamilies(side) {
    let top = null, topId = 0, all = 0;
    const sum = { front: 0, attacks: 0, helps: 0, forward: 0, moves: 0, force: 0 };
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
    if (!old) { if (war.year >= 5) this.sideHabits[side] = { ...now, year: war.year }; return; }
    const word = (gap) => (gap > 0 ? 'up' : 'down');
    const attack = now.attack - old.attack, forward = now.forward - old.forward;
    if (Math.max(Math.abs(attack), Math.abs(forward)) < SIDE_SHIFT || !this.due(`habits${side}`, 40)) return;
    this.tell('habit', side, -1, Math.abs(attack) >= Math.abs(forward)
      ? `${this.name(side)} fights differently: its front tiles now attack ${percent(now.attack)} of the time, ${word(attack)} from ${percent(old.attack)} in year ${old.year}.`
      : `${this.name(side)} moves differently: ${percent(now.forward)} of its help now goes toward the front, ${word(forward)} from ${percent(old.forward)} in year ${old.year}.`);
    this.sideHabits[side] = { ...now, year: war.year };
  }

  /** The numbers behind the log, one row a year. */
  record() {
    const { war } = this;
    const troops = [0, 0], cutOff = [0, 0], depth = [0, 0];
    let battles = 0;
    for (const t of war.map.tiles) {
      const side = war.owner[t];
      troops[side] += war.troops[t];
      depth[side] += war.copies[t];
      if (war.supply[t] === 0) cutOff[side]++;
      battles += war.fought[t];
    }
    this.years.push({
      year: war.year, land: [...war.land], troops, cutOff, battles,
      copies: depth.map((d, side) => (war.land[side] ? d / war.land[side] : 0)),
      topFamily: [null, null], attack: [0, 0],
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
    let at = this.entries.length;
    while (at > 0 && this.entries[at - 1].year > year) at--;
    this.entries.splice(at, 0, entry);
    return entry;
  }

  finish() {
    const { war } = this;
    const total = war.map.tiles.length;
    if (war.winner === 'draw') this.tell('end', -1, -1, `The war ends in a draw after ${war.year} years.`);
    else if (war.reason === 'conquest') this.tell('end', war.winner, war.capitals[war.winner], `${this.name(war.winner)} wins the war in year ${war.year}.`);
    else this.tell('end', war.winner, war.capitals[war.winner], `Time is up. ${this.name(war.winner)} wins with ${percent(war.land[war.winner] / total)} of the land.`);
  }
}

/** The whole log as text, optionally with every year's numbers. */
export function logAsText(seeds, mapNumber, entries, years = null) {
  const lines = [`Two Seeds: ${seeds[0]} against ${seeds[1]}, map ${mapNumber}`, ''];
  for (const e of entries) lines.push(`Year ${String(e.year).padStart(3)}  ${e.text}`);
  if (years) {
    lines.push('', ['year', ...['land', 'troops', 'cut_off', 'copies', 'attack_rate'].flatMap((k) => [`${k}_a`, `${k}_b`]), 'battles'].join(','));
    for (const y of years) lines.push([y.year, ...y.land, ...y.troops, ...y.cutOff, ...y.copies.map((c) => c.toFixed(1)), ...y.attack.map((r) => r.toFixed(3)), y.battles].join(','));
  }
  return lines.join('\n') + '\n';
}

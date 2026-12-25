/**
 * What have the brains learned?
 *
 * Winning more does not say how. This file asks a side's brains a fixed list of
 * questions about real situations from the war, and asks each brain's own
 * year 0 ancestor the same questions in exactly the same places. Only the brain
 * differs, so a different answer comes from evolution, not from circumstances.
 *
 * A tactic counts as learned when a side does it much more often than its ancestors would,
 * in two reports running. Then comes the hard question, does it help? The side's
 * brains fight copies of themselves that have the tactic taken away. Only if the
 * copies clearly lose is it called a discovery.
 *
 * It can only find what is on the list. A tactic nobody thought of here would
 * go unnoticed.
 */
import { think, IN, WALL, RAIDER } from './brain.js';
import { relation } from './war.js';
import { duel, sampleBrains } from './arena.js';
import { hash } from './random.js';

const RIVAL = 6, WILD_THERE = 7, FRIEND_TROOPS = 8, THEIR_TROOPS = 9, OUTNUMBER = 10, GROUND = 11, THEIR_SUPPLY = 12, TO_FRONT = 13, GRIP = 14, FRIEND_SIGNAL = 15, HARD_TIMES = 5, MY_SIGNAL = 4;

/** Which neighbour a brain picks, by the same rule the war uses, or -1 to stay. */
function choice(genes, hidden, looks, turns) {
  const { wishes, role } = think(genes, hidden, looks);
  let best = -1, go = 0;
  for (const d of turns) if (wishes[d] && wishes[d].go > go) { go = wishes[d].go; best = d; }
  return { best, role, share: best < 0 ? 0 : wishes[best].share };
}

const rivals = (looks) => [0, 1, 2, 3, 4, 5].filter((d) => looks[d]?.[RIVAL]);
const friends = (looks) => [0, 1, 2, 3, 4, 5].filter((d) => looks[d] && !looks[d][RIVAL] && !looks[d][WILD_THERE]);

/** "Given a real choice of enemies, does it attack the one that is best by this measure?" */
const pick = (value) => (looks, answer) => {
  const options = rivals(looks);
  if (options.length < 2 || !options.includes(answer.best)) return null;
  const top = Math.max(...options.map((d) => value(looks[d])));
  const good = options.filter((d) => value(looks[d]) >= top - 1e-6);
  if (good.length === options.length) return null; // no real choice
  return { yes: good.includes(answer.best), luck: good.length / options.length };
};

/**
 * `ask` returns null when the situation does not test the tactic, else whether
 * the brain did it, and how often blind luck would have.
 * `senses` are the inputs the tactic needs: they are hidden to test its worth.
 */
export const TACTICS = [
  { id: 'weak', name: 'Strike the weak point', verb: 'strike the weak point', does: 'attacks the enemy tile with the fewest troops when it has a choice', senses: [THEIR_TROOPS, OUTNUMBER], hides: 'enemy troop numbers', ask: pick((x) => -x[THEIR_TROOPS]) },
  { id: 'pocket', name: 'Close the pocket', verb: 'close the pocket', does: 'attacks the enemy tile that its own side surrounds most', senses: [GRIP], hides: 'who surrounds whom', ask: pick((x) => x[GRIP]) },
  { id: 'hungry', name: 'Hit the hungry', verb: 'hit the hungry', does: 'attacks the enemy tile with the worst supply', senses: [THEIR_SUPPLY], hides: 'supply', ask: pick((x) => -x[THEIR_SUPPLY]) },
  { id: 'ground', name: 'Avoid hard ground', verb: 'avoid hard ground', does: 'attacks the enemy tile on the easiest ground', senses: [GROUND], hides: 'the ground', ask: pick((x) => -x[GROUND]) },
  {
    id: 'odds', name: 'Pick your fights', verb: 'pick its fights', halves: true, does: 'attacks when it outnumbers a neighbour, and holds back when it does not', senses: [THEIR_TROOPS, OUTNUMBER], hides: 'enemy troop numbers',
    ask: (looks, { best }) => {
      const options = rivals(looks);
      if (!options.length) return null;
      const odds = Math.max(...options.map((d) => looks[d][OUTNUMBER]));
      if (Math.abs(odds) < 0.1) return null;
      return { yes: options.includes(best) === odds > 0, luck: 0.5, group: odds > 0 ? 1 : 0 };
    },
  },
  {
    id: 'feed', name: 'Feed the front', verb: 'feed the front', does: 'sends help to a friend closer to the fighting', senses: [TO_FRONT], hides: 'the way to the front', inland: true,
    ask: (looks, { best }) => {
      const options = friends(looks);
      if (!options.includes(best)) return null;
      const good = options.filter((d) => looks[d][TO_FRONT] > 0);
      if (!good.length || good.length === options.length) return null;
      return { yes: good.includes(best), luck: good.length / options.length };
    },
  },
  {
    id: 'rescue', name: 'Back up the weak', verb: 'back up the weak', does: 'sends help to the friend with the fewest troops', senses: [FRIEND_TROOPS], hides: 'friends’ troop numbers', inland: true,
    ask: (looks, { best }) => {
      const options = friends(looks);
      if (options.length < 2 || !options.includes(best)) return null;
      const low = Math.min(...options.map((d) => looks[d][FRIEND_TROOPS]));
      const good = options.filter((d) => looks[d][FRIEND_TROOPS] <= low + 1e-6);
      if (good.length === options.length) return null;
      return { yes: good.includes(best), luck: good.length / options.length };
    },
  },
  {
    id: 'dig', name: 'Dig in under threat', verb: 'dig in under threat', halves: true, does: 'becomes a wall when enemies outnumber it, and not when it is safe', senses: [THEIR_TROOPS, OUTNUMBER], hides: 'enemy troop numbers',
    ask: (looks, { role }) => {
      const options = rivals(looks);
      if (!options.length) return null;
      const own = looks.find(Boolean)[1], threat = options.reduce((sum, d) => sum + looks[d][THEIR_TROOPS], 0);
      if (threat < own * 2.5 && threat > own * 1.2) return null;
      return { yes: (role === WALL) === threat >= own * 2.5, luck: 0.5, group: threat >= own * 2.5 ? 1 : 0 };
    },
  },
  {
    id: 'winter', name: 'Sit out hard times', verb: 'sit out hard times', base: 0.2, does: 'attacks less in winter and plague than it would otherwise', senses: [HARD_TIMES], hides: 'winter and plague',
    ask: (looks, { best }, brain) => {
      const options = rivals(looks);
      if (!options.length) return null;
      const set = (v) => brain(looks.map((x) => x && x.map((y, i) => (i === HARD_TIMES ? v : y)))).best;
      const calm = options.includes(set(0)), hard = options.includes(set(1));
      return { yes: calm && !hard, no: hard && !calm };
    },
  },
  {
    id: 'talk', name: 'Listen to friends', verb: 'listen to friends', base: 0.2, does: 'changes its order because of a friend’s signal', senses: [FRIEND_SIGNAL, MY_SIGNAL], hides: 'all signals', inland: true,
    ask: (looks, { best }, brain, means) => {
      if (!friends(looks).length) return null;
      return { yes: brain(looks.map((x) => x && x.map((y, i) => (i === FRIEND_SIGNAL && !x[RIVAL] && !x[WILD_THERE] ? means[0][i] : y)))).best !== best, no: false };
    },
  },
  {
    id: 'stay', name: 'Never step back', verb: 'hold the front line', base: 0.7, does: 'keeps its troops in the front line and does not send them to the rear', senses: [TO_FRONT], hides: 'the way to the front',
    ask: (looks, { best }) => {
      const back = friends(looks).filter((d) => looks[d][TO_FRONT] < 0);
      if (!rivals(looks).length || !back.length) return null;
      return { yes: !back.includes(best) };
    },
  },
  {
    id: 'team', name: 'Gang up', verb: 'gang up', does: 'attacks the same enemy tile as a friend on the same day', ban: 'solo', hides: 'teamwork', together: true,
    ask: () => null,
  },
  {
    id: 'unit', name: 'Right unit for the job', verb: 'use the right unit for the job', does: 'attacks as raiders and holds as a wall', ban: 'line', hides: 'the choice of unit',
    ask: (looks, { best, role }) => {
      const options = rivals(looks);
      if (!options.length) return null;
      const attacks = options.includes(best);
      return { yes: role === (attacks ? RAIDER : WALL), group: attacks ? 1 : 0 };
    },
    halves: true,
  },
  {
    id: 'reserve', name: 'Keep a reserve', verb: 'keep a reserve', base: 0.2, does: 'keeps more troops at home in the front line than it does inland', ban: 'share', hides: 'the choice of how many to send', inland: true, amount: true,
    ask: (looks, { best, share }) => (best < 0 ? null : { value: share, group: rivals(looks).length ? 1 : 0 }),
  },
];

/** The typical value of every sense, by kind of neighbour. Hiding a sense means always showing this instead. */
export function typicalSenses(all) {
  const sum = [0, 1, 2].map(() => new Float64Array(IN)), count = [0, 0, 0];
  for (const looks of all) for (const x of looks) {
    if (!x) continue;
    const r = relation(x);
    count[r]++;
    for (let i = 0; i < IN; i++) sum[r][i] += x[i];
  }
  return sum.map((s, r) => Array.from(s, (v) => (count[r] ? v / count[r] : 0)));
}

const EXAM_YEARS = 10;        // one exam a year; a report pools this many
const REPORT_EVERY = 25;      // years
const ENOUGH = 60;            // cases needed, for today's brains and for the ancestors
const CLEAR = 0.15;           // how much more often than its ancestors a side must do it
export const PROOF_DUELS = 40, PROOF_WINS = 28; // luck alone gets this far less than once in 100 tries

export const emptyTally = () => TACTICS.map(() => ({ now: [[0, 0, 0], [0, 0, 0]], then: [[0, 0, 0], [0, 0, 0]], luck: 0, lucky: 0, example: null }));

/** Ask one side everything, today, and add the answers to `tally`. Each count is [cases, yes, the opposite]. */
export function examine(war, side, tally) {
  const { map, owner, frontDistance } = war;
  const seen = [];
  for (const result of tally) result.example = { year: war.year, pairs: [] }; // who did it today, to show on the map
  for (const t of map.tiles) {
    if (owner[t] === side && (frontDistance[t] === 0 || hash(map.key[t], war.day, 51) % 12 === 0)) seen.push([t, war.looks(t)]);
  }
  const means = typicalSenses(seen.map(([, looks]) => looks));
  const { hidden } = war.traits[side], turns = map.compass[side];
  const attacks = { now: new Map(), then: new Map() }; // attackers of each enemy tile, for "Gang up"
  for (const [t, looks] of seen) {
    const ancestor = war.families[war.families[war.family[t]].root].genes;
    for (const [when, genes] of [['now', war.brainAt(t)], ['then', ancestor]]) {
      const brain = (view) => choice(genes, hidden, view, turns);
      const answer = brain(looks);
      if (answer.best >= 0 && looks[answer.best][RIVAL]) {
        const target = map.near[t * 6 + answer.best];
        attacks[when].set(target, [...(attacks[when].get(target) ?? []), t]);
      }
      TACTICS.forEach((tactic, i) => {
        if (!tactic.inland && frontDistance[t] !== 0) return;
        const reply = tactic.ask(looks, answer, brain, means);
        if (!reply) return;
        const result = tally[i], count = result[when][reply.group ?? 0];
        count[0]++;
        if (reply.value) count[1] += reply.value;
        if (reply.yes) count[1]++;
        if (reply.no) count[2]++;
        if (when !== 'now') return;
        if (reply.luck) { result.luck += reply.luck; result.lucky++; }
        if (reply.yes && answer.best >= 0) result.example.pairs.push([t, map.near[t * 6 + answer.best]]);
      });
    }
  }
  const team = tally[TACTICS.findIndex((tactic) => tactic.together)];
  for (const when of ['now', 'then']) for (const [target, from] of attacks[when]) {
    team[when][0][0] += from.length;
    if (from.length < 2) continue;
    team[when][0][1] += from.length;
    if (when === 'now') team.example.pairs.push(...from.map((t) => [t, target]));
  }
  return means;
}

/** Turn counts into rates. Two-sided questions ("attack when strong, hold when weak") weigh both halves equally. */
export function summarise(tally) {
  return tally.map((result, i) => {
    const rate = (counts) => {
      // An amount is compared between inland and the front, not counted as yes or no.
      if (TACTICS[i].amount) return counts[0][0] && counts[1][0] ? counts[0][1] / counts[0][0] - counts[1][1] / counts[1][0] : 0;
      const used = counts.filter((c) => c[0]);
      return used.length ? used.reduce((sum, c) => sum + (c[1] - c[2]) / c[0], 0) / used.length : 0;
    };
    const cases = (counts) => Math.min(...(TACTICS[i].halves || TACTICS[i].amount ? counts : counts.slice(0, 1)).map((c) => c[0]));
    return {
      id: TACTICS[i].id, now: rate(result.now), then: rate(result.then), luck: result.lucky ? result.luck / result.lucky : 0,
      cases: Math.min(cases(result.now), cases(result.then)), example: result.example,
    };
  });
}

/** The handicap that takes a tactic away: senses replaced by typical values, or a choice forbidden. */
export function handicap(tactic, means, tally) {
  if (tactic.ban === 'share') {
    const all = tally.now, sent = all[0][1] + all[1][1], cases = all[0][0] + all[1][0];
    return { share: cases ? sent / cases : 0.5 };
  }
  return tactic.ban ? { [tactic.ban]: true } : { senses: tactic.senses, means };
}

/** Does a side's own brain lose to itself when a tactic is taken away? */
export function proveTactic({ brains, traits, blind }, duels = PROOF_DUELS) {
  let wins = 0;
  for (let i = 0; i < duels; i++) if (duel(brains, traits, brains, traits, 100 + i, blind) > 0.5) wins++;
  return { wins, duels };
}
/** Follows every side through a war, and says when something is worth testing. */
export class TacticsWatch {
  constructor(war) {
    this.war = war;
    this.tally = war.seeds.map(emptyTally);
    this.last = war.seeds.map(() => null);  // what the newest report was based on
    this.known = war.seeds.map(() => TACTICS.map(({ id }) => ({ id, status: '', ups: 0, downs: 0, since: 0, proof: null, now: 0, then: 0, luck: 0, cases: 0, example: null })));
    this.year = 0;                          // of the newest report
  }

  /** Call after every war.step(). Returns null, or { jobs } in a report year. */
  watch() {
    const { war } = this;
    const { year } = war, phase = year % REPORT_EVERY;
    if (war.day % war.daysPerYear !== 0 || year === 0 || war.winner !== null) return null;
    if (phase !== 0 && phase <= REPORT_EVERY - EXAM_YEARS) return null;
    const jobs = [];
    war.seeds.forEach((_, side) => {
      if (!war.alive[side]) return;
      const means = examine(war, side, this.tally[side]);
      if (phase !== 0) return;
      this.last[side] = { means, tally: this.tally[side] };
      this.tally[side] = emptyTally();
      summarise(this.last[side].tally).forEach((result, i) => {
        const known = this.known[side][i];
        Object.assign(known, result);
        if (result.cases < ENOUGH) return;
        const gap = result.now - result.then, base = result.luck || (TACTICS[i].base ?? 0.5);
        known.ups = gap >= CLEAR ? known.ups + 1 : 0;
        known.downs = gap <= -CLEAR ? known.downs + 1 : 0;
        if (known.ups >= 2) {
          if (known.status !== 'learned') { known.status = 'learned'; known.since = year; known.proof = null; jobs.push(this.job(side, known.id)); }
        } else if (known.downs >= 2) {
          if (known.status !== 'lost') { known.status = 'lost'; known.since = year; }
        } else if (Math.abs(gap) < CLEAR / 2) {
          known.status = result.then >= base + 0.15 && result.now >= base + 0.15 ? 'born' : '';
        }
      });
    });
    if (phase !== 0) return null;
    this.year = year;
    return { jobs };
  }

  /** The proof duels for one tactic, with the side's brains as they are now. */
  job(side, id) {
    const { war } = this, i = TACTICS.findIndex((tactic) => tactic.id === id);
    if (i < 0 || !this.last[side] || !war.alive[side]) return null;
    const { means, tally } = this.last[side], { now, then, example } = this.known[side][i];
    return {
      kind: 'tactic', year: war.year, side, id, now, then, example,
      brains: sampleBrains(war, side), traits: war.traits[side], blind: handicap(TACTICS[i], means, tally[i]),
    };
  }

  static run({ year, side, id, now, then, example, ...rest }) {
    return { kind: 'tactic', year, side, id, now, then, example, ...proveTactic(rest) };
  }

  record({ side, id, wins, duels, year }) {
    this.known[side].find((k) => k.id === id).proof = { wins, duels, year };
  }
}

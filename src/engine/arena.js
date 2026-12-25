/**
 * The proof of learning.
 *
 * Territory on a map can look clever by accident. So we take brains from today
 * and brains from year 0 of the same seed, freeze both, and let them fight on
 * fresh small maps neither has seen. If evolution works, today's brains win.
 */
import { War, DAYS_PER_YEAR } from './war.js';
import { hash, hashText } from './random.js';
import { founderBrain } from './brain.js';

export const DUELS = 20;
const DUEL_DAYS = 250;

/** Pick brains from tiles spread evenly over one side's land. */
export function sampleBrains(war, side, amount = 32) {
  const mine = war.map.tiles.filter((t) => war.owner[t] === side)
    .sort((a, b) => hash(war.map.key[a], war.day, 41) - hash(war.map.key[b], war.day, 41));
  return Array.from(mine.slice(0, amount), (t) => war.brainAt(t));
}

/** The untrained brains a seed starts with, even when the side was started from a champion. */
export const originalBrains = (name, traits) =>
  Array.from({ length: 8 }, (_, i) => founderBrain(hashText(name), traits, i));

/** One duel between two frozen groups of brains. Returns the first group's share of the land. */
export function duel(brainsA, traitsA, brainsB, traitsB, number, blindB = null) {
  const war = new War({
    seeds: ['now', 'then'], mapNumber: 9000 + number, size: [30, 20],
    evolve: false, brains: [brainsA, brainsB], traits: [traitsA, traitsB], blind: [null, blindB],
  });
  for (let d = 0; d < DUEL_DAYS && war.winner === null; d++) war.step();
  return war.winner === 0 ? 1 : war.winner === 1 ? 0 : war.land[0] / (war.land[0] + war.land[1] || 1);
}

/**
 * Schedules the tests: at year 50 and then every 100 years, each side meets its
 * founding brains, and also itself from the previous test. The second one is
 * harder, and evolution does not always win it.
 */
export class LearningTests {
  constructor(war) {
    this.war = war;
    this.saved = war.seeds.map((name, side) => ({ year: 0, brains: originalBrains(war.champions[side]?.seed ?? name, war.traits[side]) }));
    this.first = this.saved.map((s) => s.brains);
  }

  /** The tests to run today: usually none. */
  due() {
    const { war } = this, jobs = [];
    const { year } = war;
    if (war.day % DAYS_PER_YEAR !== 0 || war.winner !== null || !(year === 50 || (year > 0 && year % 100 === 0))) return jobs;
    for (let side = 0; side < war.sides; side++) {
      if (!war.alive[side]) continue;
      const brains = sampleBrains(war, side), traits = war.traits[side], last = this.saved[side];
      const rivals = [{ versus: 0, brains: this.first[side] }];
      if (last.year > 0) rivals.push({ versus: last.year, brains: last.brains });
      jobs.push({ year, side, brains, rivals, traits });
      this.saved[side] = { year, brains };
    }
    return jobs;
  }

  /** Holding more land at the end wins a duel. */
  static run({ year, side, brains, rivals, traits }, duels = DUELS) {
    const results = rivals.map(({ versus, brains: old }) => {
      let wins = 0;
      for (let i = 0; i < duels; i++) if (duel(brains, traits, old, traits, i) > 0.5) wins++;
      return { versus, wins, duels };
    });
    return { year, side, results };
  }
}

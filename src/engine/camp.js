/**
 * Training camp: evolution's cure for forgetting.
 *
 * Every 25 years each side sends its three most useful brains to a small
 * practice field, together with the winner of its last camp. They fight past
 * winners: the side's own old ones and the newest rival ones. The best goes
 * home and teaches a small part of the land. If today's brains have forgotten
 * how to win, the old champion keeps its title and teaches them again.
 */
import { hash, chance } from './random.js';
import { War } from './war.js';
import { GENES } from './brain.js';

const CAMP_EVERY = 25;                 // years
const NEWCOMERS = 3, PARTNERS = 3;
const TAUGHT = 0.08;                   // share of the side's land that learns from the winner
const FIELD = { width: 18, height: 14, days: 70 };

export class Camp {
  constructor(war) {
    this.war = war;
    this.winners = war.seeds.map(() => []);  // each side's past camp winners, oldest first
    this.sessions = war.seeds.map(() => null);
  }

  /** Runs one practice duel per side per day, so the war never has to wait. */
  step() {
    const { war } = this;
    const { daysPerYear } = war;
    if (war.day > 0 && war.day % (CAMP_EVERY * daysPerYear) === 0) {
      this.sessions = war.seeds.map((_, side) => (war.alive[side] ? this.open(side) : null));
    }
    const finished = [];
    this.sessions.forEach((session, side) => {
      if (!session) return;
      const duel = session.duels[session.done++];
      if (duel) session.scores[duel.candidate] += practise(session, duel, war.traits[side]);
      if (session.done >= session.duels.length) { finished.push([side, session]); this.sessions[side] = null; }
    });
    for (const [side, session] of finished) if (war.alive[side]) this.graduate(side, session);
  }

  open(side) {
    const { war, winners } = this;
    const { map, merit, family, genes, owner } = war;
    // The most useful brain from each of the most useful families.
    const best = new Map();
    for (const t of map.tiles) {
      if (owner[t] !== side) continue;
      const other = best.get(family[t]);
      if (other === undefined || merit[t] > merit[other] || (merit[t] === merit[other] && map.key[t] > map.key[other])) best.set(family[t], t);
    }
    const chosen = [...best.values()].sort((a, b) => merit[b] - merit[a] || map.key[b] - map.key[a]).slice(0, NEWCOMERS);
    const candidates = chosen.map((t) => genes.slice(t * GENES, (t + 1) * GENES));

    const own = winners[side], partners = [];
    if (own.length) candidates.push(own[own.length - 1]);
    if (own.length > 1) partners.push({ side, genes: own[hash(war.homes[side], war.day, 71) % (own.length - 1)] });
    const rivals = winners.map((list, s) => ({ s, list })).filter(({ s, list }) => s !== side && list.length)
      .sort((a, b) => hash(war.homes[a.s], war.day, 72) - hash(war.homes[b.s], war.day, 72));
    for (const { s, list } of rivals) if (partners.length < PARTNERS) partners.push({ side: s, genes: list[list.length - 1] });
    // Candidates also fight each other, which is all they can do at the first camp.
    const duels = [];
    candidates.forEach((_, candidate) => {
      const against = [...partners, ...candidates.filter((_, i) => i !== candidate).map((g) => ({ side, genes: g }))];
      against.slice(0, PARTNERS + 1).forEach((partner, field) => duels.push({ candidate, field, genes: partner.genes, traits: war.traits[partner.side] }));
    });
    return { candidates, duels, done: 0, scores: candidates.map(() => 0) };
  }

  graduate(side, { candidates, scores }) {
    const { war } = this;
    const winner = candidates[scores.indexOf(Math.max(...scores))];
    if (this.winners[side].at(-1) !== winner) this.winners[side].push(winner);
    const pupils = [];
    for (const t of war.map.tiles) {
      if (war.owner[t] === side && chance(war.map.key[t], war.day, 73) < TAUGHT) pupils.push(t);
    }
    war.teach(pupils, winner, side);
  }
}

/** One short fight on a small field. The score is the candidate's share of the land the two hold. */
function practise({ candidates }, { candidate, field, genes, traits }, ownTraits) {
  const game = new War({
    seeds: ['now', 'then'], mapNumber: 7000 + field, size: [FIELD.width, FIELD.height],
    evolve: false, brains: [[candidates[candidate]], [genes]], traits: [ownTraits, traits],
  });
  for (let d = 0; d < FIELD.days && game.winner === null; d++) game.step();
  return game.land[0] / (game.land[0] + game.land[1] || 1);
}

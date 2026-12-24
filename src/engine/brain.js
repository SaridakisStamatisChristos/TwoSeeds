/**
 * The brain: one small neural network on every tile.
 *
 * Each day a tile looks at its six neighbours one at a time. For each look the
 * network gets 18 numbers and answers how much it wants to go there and how
 * many troops it would send. The tile acts on its strongest wish, or stays put
 * if every wish is below zero.
 *
 * Averaged over all its looks, the same network also decides what to say to
 * its friends (a signal they read tomorrow) and what kind of unit to be.
 *
 * Nobody wrote the tactics. The weights start random and only evolution
 * changes them.
 */
import { hash, Stream } from './random.js';

export const INPUTS = [
  { name: 'always on', about: 'a constant, so the brain can have habits' },
  { name: 'my troops', about: 'how strong this tile is' },
  { name: 'my supply', about: 'how well food and orders reach this tile' },
  { name: 'front is near', about: 'how close this tile is to land it could capture' },
  { name: 'my last signal', about: 'its own message from yesterday: a tiny memory' },
  { name: 'hard times', about: 'whether there is winter, or plague on this tile' },
  { name: 'rival there', about: 'whether that neighbour belongs to a rival' },
  { name: 'wild land there', about: 'whether nobody owns that neighbour' },
  { name: 'friend troops', about: 'troops on that tile, if friendly' },
  { name: 'their troops', about: 'troops on that tile, if not friendly' },
  { name: 'we outnumber', about: 'my troops compared with theirs' },
  { name: 'hard ground', about: 'how well that ground protects a defender' },
  { name: 'their supply', about: 'how well supplied that tile is' },
  { name: 'toward front', about: 'whether that friend is closer to the front' },
  { name: 'our grip on it', about: 'how many of our tiles touch it (for a friend: how few others do)' },
  { name: 'friend signal', about: 'the message that friend sent yesterday' },
  { name: 'toward middle', about: 'whether that way leads to the middle of the map' },
  { name: 'seen behind it', about: 'troops waiting behind that tile. Only scouts can see this' },
];

export const OUTPUTS = ['go', 'how many', 'signal', 'be a wall', 'be a raider', 'be a scout'];

/** What a tile can be. Line troops are the default when no other wish is above zero. */
export const LINE = 0, WALL = 1, RAIDER = 2, SCOUT = 3;
export const ROLES = [
  { name: 'line troops', attack: 1, defend: 1, wild: 1 },
  { name: 'wall', attack: 0.5, defend: 1.45, wild: 0.5 },
  { name: 'raiders', attack: 1.35, defend: 0.65, wild: 1 },
  { name: 'scouts', attack: 0.85, defend: 0.8, wild: 1.6 },
];

/** The first inputs describe the tile itself; the rest describe the neighbour. */
export const SELF_INPUTS = 6;
export const IN = INPUTS.length;
export const OUT = OUTPUTS.length;
export const MAX_HIDDEN = 12;

/** Weights per brain: every input to every hidden cell, then hidden cells and a bias to every output. */
export const OUT_START = IN * MAX_HIDDEN;
export const GENES = OUT_START + (MAX_HIDDEN + 1) * OUT;

/**
 * In wars longer than 300 years brains can grow. Each new cell is stored after
 * the original weights: its links from every input, then to every output.
 */
export const CELL_GENES = IN + OUT;
export const MAX_GROWN = 20;
export const grownCells = (genes) => (genes.length - GENES) / CELL_GENES;

/** Squash any number to between -1 and 1. Exact on every device, unlike tanh. */
export const squash = (x) => x / (1 + (x < 0 ? -x : x));

/**
 * What a seed decides forever. Evolution changes the weights, but never these,
 * so the character of a seed is not washed out during a long war.
 */
export function traitsFromSeed(seed) {
  const s = new Stream(hash(seed, 77));
  const hidden = 7 + s.int(MAX_HIDDEN - 6);
  const density = 0.65 + s.next() * 0.35;
  const wired = new Uint8Array(GENES);
  for (let g = 0; g < GENES; g++) {
    const cell = g < OUT_START ? Math.floor(g / IN) : (g - OUT_START) % (MAX_HIDDEN + 1);
    const bias = g >= OUT_START && cell === MAX_HIDDEN;
    wired[g] = bias || (cell < hidden && s.next() < density) ? 1 : 0;
  }
  return {
    hidden,
    wired,
    links: wired.reduce((a, b) => a + b, 0),
    /** Share of weights changed when a brain is copied, and by how much. */
    mutationRate: 0.03 + s.next() * 0.09,
    mutationSize: 0.25 + s.next() * 0.35,
    /** How often a tile looks around for a more successful friend to learn from. */
    curiosity: 0.01 + s.next() * 0.02,
  };
}

/** One of a seed's founding brains: random weights on the seed's own wiring. */
export function founderBrain(seed, traits, index) {
  const s = new Stream(hash(seed, 1000 + index));
  const genes = new Float32Array(GENES);
  for (let g = 0; g < GENES; g++) {
    const weight = s.bell() * (g < OUT_START ? 1 : 0.8);
    if (traits.wired[g]) genes[g] = weight;
  }
  return genes;
}

/**
 * The small mistakes made while copying a brain. This is where new ideas come from.
 */
export function mutateBrain(genes, at, traits, randomSeed, grown = 0) {
  const s = new Stream(randomSeed);
  for (let g = 0; g < GENES; g++) {
    if (traits.wired[g] && s.next() < traits.mutationRate) genes[at + g] += s.bell() * traits.mutationSize;
  }
  for (let g = GENES; g < GENES + grown * CELL_GENES; g++) {
    if (s.next() < traits.mutationRate) genes[at + g] += s.bell() * traits.mutationSize;
  }
}

const DIVIDE = 0.04, DIE = 0.012; // chance per copy

/**
 * Now and then a copied brain gains or loses a cell. A cell divides into two
 * that each do half its work, so the brain behaves the same at first but has
 * room to specialise. The grown cell that matters least can also die.
 * Returns the new number of grown cells.
 */
export function growBrain(genes, at, hidden, grown, randomSeed) {
  const s = new Stream(randomSeed);
  const chance = s.next();
  const start = (e) => at + GENES + e * CELL_GENES;
  if (chance < DIVIDE && grown < MAX_GROWN) {
    const cell = s.int(hidden + grown), fresh = start(grown);
    if (cell < hidden) {
      for (let i = 0; i < IN; i++) genes[fresh + i] = genes[at + cell * IN + i];
      for (let o = 0; o < OUT; o++) {
        const g = at + OUT_START + o * (MAX_HIDDEN + 1) + cell;
        genes[g] /= 2;
        genes[fresh + IN + o] = genes[g];
      }
    } else {
      const old = start(cell - hidden);
      for (let o = 0; o < OUT; o++) genes[old + IN + o] /= 2;
      genes.copyWithin(fresh, old, old + CELL_GENES);
    }
    return grown + 1;
  }
  if (chance > 1 - DIE && grown) {
    let least = 0, low = Infinity;
    for (let e = 0; e < grown; e++) {
      let sum = 0;
      for (let o = 0; o < OUT; o++) sum += Math.abs(genes[start(e) + IN + o]);
      if (sum < low) { low = sum; least = e; }
    }
    genes.copyWithin(start(least), start(grown - 1), start(grown));
    genes.fill(0, start(grown - 1), start(grown));
    return grown - 1;
  }
  return grown;
}

/** The weights of cell h, whether original or grown. */
export const inLink = (genes, hidden, h, i) => genes[h < hidden ? h * IN + i : GENES + (h - hidden) * CELL_GENES + i];
export const outLink = (genes, hidden, h, o) => genes[h < hidden ? OUT_START + o * (MAX_HIDDEN + 1) + h : GENES + (h - hidden) * CELL_GENES + IN + o];

/**
 * One complete thought, step by step. `looks` holds the 18 inputs for each
 * direction, or null for sea. The war uses a faster, unrolled version of this
 * in War.decide(); a test checks that both always agree.
 */
export function think(genes, hidden, looks) {
  const total = hidden + grownCells(genes);
  const output = (o, cells) => {
    let sum = genes[OUT_START + o * (MAX_HIDDEN + 1) + MAX_HIDDEN];
    for (let h = 0; h < total; h++) sum += outLink(genes, hidden, h, o) * cells[h];
    return sum;
  };
  const mean = new Array(total).fill(0);
  let seen = 0;
  const wishes = looks.map((inputs) => {
    if (!inputs) return null;
    const cells = [];
    for (let h = 0; h < total; h++) {
      let sum = 0;
      for (let i = 0; i < IN; i++) sum += inLink(genes, hidden, h, i) * inputs[i];
      cells.push(squash(sum));
      mean[h] += cells[h];
    }
    seen++;
    return { cells, go: output(0, cells), share: 0.5 + 0.45 * squash(output(1, cells)) };
  });
  for (let h = 0; h < total; h++) mean[h] /= Math.max(1, seen);
  const kinds = [0, output(3, mean), output(4, mean), output(5, mean)];
  return { wishes, mean, signal: squash(output(2, mean)), kinds, role: kinds.indexOf(Math.max(...kinds)) };
}

/** How different two brains are: the typical gap between matching weights. */
export function brainDistance(a, aAt, b, bAt, links, aGrown = 0, bGrown = 0) {
  let sum = 0;
  const most = Math.max(aGrown, bGrown);
  for (let g = 0; g < GENES; g++) {
    const gap = a[aAt + g] - b[bAt + g];
    sum += gap * gap;
  }
  for (let g = 0; g < most * CELL_GENES; g++) {
    const gap = (g < aGrown * CELL_GENES ? a[aAt + GENES + g] : 0) - (g < bGrown * CELL_GENES ? b[bAt + GENES + g] : 0);
    sum += gap * gap;
  }
  return Math.sqrt(sum / (links + most * CELL_GENES));
}

/**
 * The brain: one small neural network on every tile.
 *
 * Each day a tile looks at its six neighbours one at a time. For each look the
 * network gets 15 numbers and answers with three: how much it wants to go
 * there, how many troops it would send, and a signal its friends can read
 * tomorrow. The tile acts on its strongest wish, or stays put if every wish is
 * below zero.
 *
 * Nobody wrote the tactics. The weights start random and only evolution
 * changes them.
 */
import { hash, Stream } from './random.js';

export const INPUTS = [
  { name: 'always on', about: 'a constant, so the brain can have habits' },
  { name: 'my troops', about: 'how strong this tile is' },
  { name: 'my supply', about: 'how well food and orders reach this tile' },
  { name: 'front is near', about: 'how close this tile is to the enemy' },
  { name: 'my last signal', about: 'its own message from yesterday: a tiny memory' },
  { name: 'enemy there', about: 'whether that neighbour is an enemy' },
  { name: 'friend troops', about: 'troops on that tile, if friendly' },
  { name: 'enemy troops', about: 'troops on that tile, if hostile' },
  { name: 'we outnumber', about: 'my troops compared with theirs' },
  { name: 'hard ground', about: 'how well that ground protects a defender' },
  { name: 'their supply', about: 'how well supplied that tile is' },
  { name: 'toward front', about: 'whether that friend is closer to the enemy' },
  { name: 'our grip on it', about: 'how many of our tiles touch it (for a friend: how few enemies do)' },
  { name: 'friend signal', about: 'the message that friend sent yesterday' },
  { name: 'toward enemy land', about: 'whether that way leads to the enemy homeland' },
];
export const OUTPUTS = ['go', 'how many', 'signal'];

/** Inputs 0-4 describe the tile itself; the rest describe the neighbour. */
export const SELF_INPUTS = 5;
export const IN = INPUTS.length;
export const OUT = OUTPUTS.length;
export const MAX_HIDDEN = 12;

/** Weights per brain: every input to every hidden cell, then hidden cells and a bias to every output. */
export const GENES = IN * MAX_HIDDEN + (MAX_HIDDEN + 1) * OUT;
export const OUT_START = IN * MAX_HIDDEN;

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
    density,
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

/** The small mistakes made while copying a brain. This is where new ideas come from. */
export function mutateBrain(genes, at, traits, randomSeed) {
  const s = new Stream(randomSeed);
  for (let g = 0; g < GENES; g++) {
    if (traits.wired[g] && s.next() < traits.mutationRate) genes[at + g] += s.bell() * traits.mutationSize;
  }
}

/**
 * One complete thought, step by step: 15 numbers in, 3 numbers out.
 * The war uses a faster, unrolled version of this in War.decide(); a test
 * checks that both always agree.
 */
export function think(genes, at, hidden, inputs) {
  const cells = [];
  for (let h = 0; h < hidden; h++) {
    let sum = 0;
    for (let i = 0; i < IN; i++) sum += genes[at + h * IN + i] * inputs[i];
    cells.push(squash(sum));
  }
  const outputs = OUTPUTS.map((_, o) => {
    const start = at + OUT_START + o * (MAX_HIDDEN + 1);
    let sum = genes[start + MAX_HIDDEN];
    for (let h = 0; h < hidden; h++) sum += genes[start + h] * cells[h];
    return sum;
  });
  return { cells, go: outputs[0], share: 0.5 + 0.45 * squash(outputs[1]), signal: squash(outputs[2]) };
}

/** How different two brains are: the typical gap between matching weights. */
export function brainDistance(a, aAt, b, bAt, links) {
  let sum = 0;
  for (let g = 0; g < GENES; g++) {
    const gap = a[aAt + g] - b[bAt + g];
    sum += gap * gap;
  }
  return Math.sqrt(sum / links);
}

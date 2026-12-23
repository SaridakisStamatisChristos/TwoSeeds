/**
 * Randomness you can replay.
 *
 * Nothing in the game calls Math.random(). Every "random" number is a hash of
 * where, when and why it is needed, so the same two seeds always give the same
 * war, on any device. For the same reason the engine only uses + - * / and
 * integer maths: functions such as Math.exp may differ between browsers.
 */

/** Mix up to four integers into one well-scrambled unsigned 32-bit integer. */
export function hash(a, b = 0, c = 0, d = 0) {
  let h = 0x9e3779b9 ^ a;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) ^ b;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) ^ c;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) ^ d;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  return (h ^ (h >>> 15)) >>> 0;
}

/** The same hash as a fraction: 0 <= result < 1. */
export const chance = (a, b, c, d) => hash(a, b, c, d) / 4294967296;

/** Turn typed text into a number. "Athens" and " athens " are the same seed. */
export function hashText(text) {
  const clean = text.normalize('NFC').trim().toLowerCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < clean.length; i++) h = Math.imul(h ^ clean.charCodeAt(i), 0x01000193);
  return hash(h, clean.length);
}

/** A stream of random numbers (mulberry32) for jobs that need many in a row. */
export class Stream {
  constructor(seed) { this.state = seed | 0; }

  next() {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Roughly bell-shaped, mean 0, spread 1 (six uniforms added together). */
  bell() {
    let sum = -3;
    for (let i = 0; i < 6; i++) sum += this.next();
    return sum * 1.4142135623730951;
  }

  int(n) { return Math.floor(this.next() * n); }
}

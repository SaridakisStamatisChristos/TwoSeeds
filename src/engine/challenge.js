/**
 * Links that hold a whole war, or a champion. A war needs only its seeds, its
 * map number, any champions, and the moves its leader made: replaying them
 * gives exactly the same war, so nothing is stored on a server.
 */
import { GENES, CELL_GENES, MAX_GROWN } from './brain.js';
import { LENGTHS } from './war.js';

const KINDS = { f: 'fort', r: 'road', s: 'supplies', b: 'bless' };
const STEPS = 2048; // genes are rounded to this many steps, so a shared champion is identical everywhere
export const MAX_NAME = 24;

export const cleanName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
export const cleanMap = (value) => Math.max(1, Math.min(99999, Math.floor(Number(value)) || 1));

export const roundGenes = (genes) => Float32Array.from(genes, (g) => Math.max(-32767, Math.min(32767, Math.round(g * STEPS))) / STEPS);

export function packGenes(genes) {
  let text = '';
  for (const g of genes) { const n = Math.round(g * STEPS) & 0xffff; text += String.fromCharCode(n >> 8, n & 255); }
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export const sameGenes = (a, b) => a.length === b.length && a.every((g, i) => g === b[i]);

/** Returns null for anything that is not a complete brain. */
export function unpackGenes(text) {
  try {
    const bytes = atob(String(text).replaceAll('-', '+').replaceAll('_', '/'));
    const grown = (bytes.length / 2 - GENES) / CELL_GENES; // a champion of a long war may have grown extra cells
    if (!Number.isInteger(grown) || grown < 0 || grown > MAX_GROWN) return null;
    return Float32Array.from({ length: bytes.length / 2 }, (_, i) => (((bytes.charCodeAt(i * 2) << 8 | bytes.charCodeAt(i * 2 + 1)) << 16) >> 16) / STEPS);
  } catch { return null; }
}

/** @param {{seeds: string[], mapNumber: number, champions?: object[], lead?: number, moves?: object[], years?: number, endDay?: number}} war */
export function packWar({ seeds, mapNumber, champions = [], lead = -1, moves = [], years = LENGTHS[0], endDay = 0 }) {
  const link = new URLSearchParams();
  seeds.forEach((name) => link.append('s', name));
  link.set('map', mapNumber);
  if (years !== LENGTHS[0]) link.set('years', years);
  if (!years && endDay) link.set('end', endDay);
  champions.forEach((champion, side) => {
    if (champion) { link.set(`c${side}`, packGenes(champion.genes)); link.set(`from${side}`, champion.seed); }
  });
  if (lead >= 0) {
    link.set('lead', lead);
    const letter = (kind) => Object.keys(KINDS).find((k) => KINDS[k] === kind);
    link.set('moves', moves.filter((m) => m.side === lead).map((m) => `${letter(m.kind)}${m.day.toString(36)}.${m.tile.toString(36)}`).join('-'));
  }
  return link.toString();
}

/** Read a link. Returns null if it does not describe a war. Everything in it is checked, because links come from strangers. */
export function unpackWar(text) {
  const link = new URLSearchParams(text);
  // Links from version 1 used a and b.
  const seeds = (link.has('s') ? link.getAll('s') : [link.get('a'), link.get('b')]).map(cleanName).filter(Boolean).slice(0, 4);
  if (seeds.length < 2) return null;
  const champions = seeds.map((_, side) => {
    const genes = link.has(`c${side}`) ? unpackGenes(link.get(`c${side}`)) : null;
    const seed = cleanName(link.get(`from${side}`));
    return genes && seed ? { seed, genes } : null;
  });
  const lead = /^[0-3]$/.test(link.get('lead') ?? '') && Number(link.get('lead')) < seeds.length ? Number(link.get('lead')) : -1;
  const moves = lead < 0 ? [] : (link.get('moves') ?? '').split('-').slice(0, 2000).flatMap((part) => {
    const m = /^([frsb])([0-9a-z]{1,4})\.([0-9a-z]{1,4})$/.exec(part);
    return m ? [{ side: lead, kind: KINDS[m[1]], day: parseInt(m[2], 36), tile: parseInt(m[3], 36) }] : [];
  });
  const years = LENGTHS.find((length) => String(length) === link.get('years')) ?? LENGTHS[0];
  const endDay = !years && /^[1-9]\d{0,6}$/.test(link.get('end') ?? '') ? Number(link.get('end')) : 0;
  return { seeds, mapNumber: cleanMap(link.get('map')), champions, lead, moves, years, endDay };
}

export function packChampion({ name, seed, genes }) {
  return new URLSearchParams({ champion: name, seed, genes: packGenes(genes) }).toString();
}

/** Accepts a whole link or only the part after the #. */
export function unpackChampion(text) {
  const link = new URLSearchParams(String(text).trim().split('#').pop());
  const name = cleanName(link.get('champion')), seed = cleanName(link.get('seed')), genes = unpackGenes(link.get('genes') ?? '');
  return name && seed && genes ? { name, seed, genes } : null;
}

/**
 * The daily war: the same rival and map for everyone on the same date (UTC).
 * The puzzle is to find the seed that beats it best.
 */
const RIVALS = ['Carthage', 'Leviathan', 'Winter', 'Basilisk', 'Midnight', 'Babylon', 'Thunder', 'Obsidian', 'Kraken', 'Avalanche',
  'Nineveh', 'Scorpion', 'Eclipse', 'Goliath', 'Tempest', 'Cinder', 'Minotaur', 'Glacier', 'Jericho', 'Hornet'];
export function dailyWar(date) {
  const day = Math.floor(date.getTime() / 86400000);
  const label = new Date(day * 86400000).toISOString().slice(0, 10);
  return { label, rival: RIVALS[(day * 7) % RIVALS.length], mapNumber: 10000 + day % 80000 };
}

/**
 * What a leader can do. A leader never commands soldiers. Every 20 years they
 * get one move, which changes the world the brains live and evolve in.
 */
import { hash } from './random.js';
import { SEA, CITY } from './map.js';
import { DROPPED_SUPPLY } from './war.js';

export const MOVES = {
  fort: { name: 'Fort', about: 'Land within three steps becomes twice as hard to capture, for the rest of the war.' },
  road: { name: 'Road', about: 'Builds a fast road from your capital to this tile. Supplies reach further, and land beside it feeds more troops.' },
  supplies: { name: 'Supplies', about: 'Drops a small army here. For six years the area is fed and raises troops faster, even if it is surrounded.' },
  bless: { name: 'Bless', about: 'Copies this tile’s brain to its neighbours. For ten years the land around it fights twice as hard and raises troops faster, and so does land it captures.' },
};
export const FIRST_MOVE = 5, MOVE_GAP = 20, MOVE_BANK = 3; // years, years, unused moves you can keep
const FORT_RADIUS = 3, DROP_RADIUS = 5, DROP_TROOPS = 200, DROP_DAYS = 60, BLESS_RADIUS = 4, BLESS_DAYS = 100, BLESS_MERIT = 400;

/** All of `side`'s tiles within some steps of a tile. */
function around(war, tile, steps, side) {
  const found = new Map([[tile, 0]]);
  for (const [t, step] of found) {
    if (step === steps) continue;
    for (let d = 0; d < 6; d++) {
      const n = war.map.near[t * 6 + d];
      if (n >= 0 && war.map.terrain[n] !== SEA && war.owner[n] === side && !found.has(n)) found.set(n, step + 1);
    }
  }
  return [...found.keys()];
}

/** Why a move is not possible, or '' if it is. */
export function whyNot(war, side, kind, tile) {
  if (!MOVES[kind]) return 'There is no such move.';
  if (war.winner !== null) return 'The war is over.';
  if (!(war.bank[side] > 0)) return 'You have no moves left.';
  if (!(tile >= 0) || war.owner[tile] !== side) return 'Choose a tile of your own land.';
  if (kind === 'fort' && war.fort[tile] && around(war, tile, FORT_RADIUS, side).every((t) => war.fort[t])) return 'There is already a fort here.';
  if (kind === 'road' && war.supplyDistance[tile] === 0xffff) return 'No road can reach land that is surrounded.';
  if (kind === 'road' && war.road[tile]) return 'There is already a road here.';
  return '';
}

export function makeMove(war, side, kind, tile) {
  if (whyNot(war, side, kind, tile)) return false;
  war.bank[side]--;
  const { map } = war;
  if (kind === 'fort') for (const t of around(war, tile, FORT_RADIUS, side)) war.fort[t] = 1;
  if (kind === 'supplies') {
    for (const t of around(war, tile, DROP_RADIUS, side)) {
      war.troops[t] = Math.min(400, war.troops[t] + DROP_TROOPS);
      war.dropped[t] = DROP_DAYS;
      war.supply[t] = Math.max(DROPPED_SUPPLY, war.supply[t]);
    }
  }
  if (kind === 'bless') {
    const copies = [];
    for (const t of around(war, tile, BLESS_RADIUS, side)) war.blessed[t] = BLESS_DAYS;
    for (const t of around(war, tile, 1, side)) if (t !== tile) copies.push(t, tile, side);
    war.copyAll(copies);
    for (let i = 0; i < copies.length; i += 3) war.merit[copies[i]] += BLESS_MERIT;
    war.merit[tile] += BLESS_MERIT;
  }
  if (kind === 'road') {
    // Follow the supply route home, always stepping to the closest neighbour.
    for (let t = tile; ;) {
      war.road[t] = 1;
      if (t === war.capitals[side]) break;
      let next = -1;
      for (let d = 0; d < 6; d++) {
        const n = map.near[t * 6 + d];
        if (n < 0 || war.owner[n] !== side) continue;
        if (war.supplyDistance[n] >= war.supplyDistance[t]) continue;
        if (next < 0 || war.supplyDistance[n] < war.supplyDistance[next]
          || (war.supplyDistance[n] === war.supplyDistance[next] && map.key[n] > map.key[next])) next = n;
      }
      if (next < 0) break;
      t = next;
    }
    war.measureSupply();
  }
  war.moveLog.push({ day: war.day, side, kind, tile });
  war.newMoves.push({ day: war.day, side, kind, tile });
  return true;
}

/**
 * The simple adviser that leads a rival when you lead a side, so nobody has an
 * unfair advantage. Unlike the brains, these few rules are written by hand.
 * Returns the move without making it, so advisers cannot react to each other on the same day.
 */
export function advise(war, side) {
  const { kind, tile } = choose(war, side);
  return () => { if (tile >= 0 && !makeMove(war, side, kind, tile) && kind !== 'supplies') makeMove(war, side, 'supplies', tile); };
}

function choose(war, side) {
  const { map, owner, troops, merit, frontDistance } = war;
  const kind = ['supplies', 'fort', 'bless', 'road'][hash(map.seed, war.homes[side], war.day) % 4];
  let best = -1, most = -Infinity;
  for (const t of map.tiles) {
    if (owner[t] !== side) continue;
    let score = -Infinity;
    if (kind === 'bless') score = merit[t];
    if (kind === 'bless' && frontDistance[t] > 2) score = -Infinity;
    else if (kind !== 'bless' && frontDistance[t] === 0) {
      let threat = 0;
      for (let d = 0; d < 6; d++) {
        const n = map.near[t * 6 + d];
        if (n >= 0 && owner[n] >= 0 && owner[n] !== side) threat += troops[n];
      }
      score = kind === 'road' ? (war.supply[t] > 0 ? -war.supply[t] * 1000 + threat : -Infinity) : threat - troops[t] + (map.terrain[t] === CITY ? 200 : 0);
    }
    if (score > most || (score === most && best >= 0 && map.key[t] > map.key[best])) { most = score; best = t; }
  }
  return { kind, tile: best };
}

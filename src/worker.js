/** Runs the war away from the page, so the map stays smooth however hard the brains are thinking. */
import { War, DAYS_PER_YEAR } from './engine/war.js';
import { Chronicle } from './engine/chronicle.js';
import { LearningTests } from './engine/arena.js';
import { GENES } from './engine/brain.js';

const FRAME_MS = 33;
let war, chronicle, tests, told = 0, pace = 0, owed = 0, last = 0, timer = 0, round = 0;

/** Four bytes per tile: owner, troops, family colour, and flags for the drawing code. */
function picture() {
  const { count, tiles } = war.map;
  const bytes = new Uint8Array(count * 4);
  for (const t of tiles) {
    bytes[t * 4] = war.owner[t] + 1;
    bytes[t * 4 + 1] = Math.min(255, war.troops[t]);
    bytes[t * 4 + 2] = Math.imul(war.family[t], 97) & 255;
    bytes[t * 4 + 3] = war.fought[t] | (war.supply[t] === 0 ? 2 : 0);
  }
  return bytes;
}

function send(type, data, transfer) { postMessage({ type, round, ...data }, transfer ?? []); }

function sendLog() {
  if (told < chronicle.entries.length) send('log', { entries: chronicle.entries.slice(told) });
  told = chronicle.entries.length;
}

function sendYear() {
  const bytes = picture();
  send('year', { row: chronicle.years[chronicle.years.length - 1], capitals: [...war.capitals], bytes }, [bytes.buffer]);
}

function sendFrame() {
  const bytes = picture();
  send('frame', { day: war.day, bytes }, [bytes.buffer]);
}

function start({ seeds, mapNumber }) {
  war = new War({ seeds, mapNumber });
  chronicle = new Chronicle(war);
  tests = new LearningTests(war);
  told = 0;
  const { width, height, terrain, cities, names } = war.map;
  send('ready', {
    map: { width, height, terrain, cities, names },
    traits: war.traits.map(({ hidden, links, mutationRate, mutationSize }) => ({ hidden, links, mutationRate, mutationSize })),
  });
  sendYear();
  sendFrame();
  sendLog();
}

function day() {
  war.step();
  chronicle.watch();
  if (war.day % DAYS_PER_YEAR === 0 || war.winner !== null) sendYear();
  for (const job of tests.due()) send('test', { job });
  sendLog();
  if (war.winner !== null) {
    send('over', { winner: war.winner, reason: war.reason, year: war.year, fingerprint: war.fingerprint() });
  }
}

function run() {
  timer = 0;
  if (!war || !pace || war.winner !== null) return;
  const now = performance.now();
  // Owe at most a short burst, so returning to a sleeping tab does not cause a jump.
  owed = pace === Infinity ? Infinity : Math.min(owed + (now - last) * pace / 1000, Math.max(2, pace / 10));
  last = now;
  let moved = false;
  while (owed >= 1 && war.winner === null && performance.now() - now < FRAME_MS) { day(); owed--; moved = true; }
  if (moved) sendFrame();
  timer = setTimeout(run, pace === Infinity ? 0 : Math.max(0, FRAME_MS - (performance.now() - now)));
}

function inspect(tile) {
  const side = war.owner[tile];
  if (side < 0) return;
  const family = war.families[war.family[tile]];
  const root = war.families[family.root];
  send('brain', {
    tile, side, day: war.day,
    hidden: war.traits[side].hidden,
    genes: war.genes.slice(tile * GENES, (tile + 1) * GENES),
    ancestor: root.genes,
    family: chronicle.familyName(family.id), familyBorn: Math.floor(family.born / DAYS_PER_YEAR),
    root: chronicle.familyName(root.id),
    copies: war.copies[tile], troops: war.troops[tile], supply: war.supply[tile],
    terrain: war.map.terrain[tile], near: chronicle.cityNear(tile),
    looks: war.looks(tile),
    owners: Array.from({ length: 6 }, (_, d) => { const n = war.map.near[tile * 6 + d]; return n < 0 ? -1 : war.owner[n]; }),
  });
}

onmessage = ({ data }) => {
  if (data.type === 'start') { round = data.round; owed = 0; start(data); }
  if (data.type === 'pace') { pace = data.daysPerSecond; owed = 0; last = performance.now(); }
  if (data.type === 'inspect' && data.round === round) inspect(data.tile);
  if (data.type === 'tested' && data.round === round) send('log', { entries: [chronicle.addTest(data.result)] }), told = chronicle.entries.length;
  if (!timer) run();
};

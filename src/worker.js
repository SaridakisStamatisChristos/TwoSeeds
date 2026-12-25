/** Runs the war away from the page, so the map stays smooth however hard the brains are thinking. */
import { War, DAYS_PER_YEAR } from './engine/war.js';
import { Chronicle } from './engine/chronicle.js';
import { LearningTests } from './engine/arena.js';
import { TacticsWatch } from './engine/tactics.js';
import { FIRST_MOVE, MOVE_GAP, whyNot } from './engine/moves.js';
import { roundGenes } from './engine/challenge.js';

const FRAME_MS = 33;
let war, chronicle, tests, tactics, told = 0, pace = 0, owed = 0, last = 0, timer = 0, round = 0, player = -1;

/** Four bytes per tile: owner, troops, family colour, and flags for the drawing code. */
function picture() {
  const { count, tiles } = war.map;
  const bytes = new Uint8Array(count * 4);
  for (const t of tiles) {
    bytes[t * 4] = war.owner[t] + 2;                         // 0 sea, 1 wild, 2 and up the sides
    bytes[t * 4 + 1] = Math.min(255, war.troops[t]);
    bytes[t * 4 + 2] = Math.imul(war.family[t], 97) & 255;
    bytes[t * 4 + 3] = war.fought[t]
      | (war.owner[t] >= 0 && war.supply[t] === 0 ? 2 : 0)
      | (war.sick[t] > 0 && war.sick[t] < 255 ? 4 : 0)
      | war.fort[t] << 3 | war.road[t] << 4 | war.role[t] << 5
      | (war.blessed[t] || war.dropped[t] ? 128 : 0);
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
  send('year', { row: chronicle.years.at(-1), capitals: [...war.capitals], winter: war.winterLeft > 0, bytes }, [bytes.buffer]);
}

function sendFrame() {
  const bytes = picture();
  send('frame', { day: war.day, winter: war.winterLeft > 0, bytes }, [bytes.buffer]);
}

function sendBank() {
  if (player < 0) return;
  const next = war.year < FIRST_MOVE ? FIRST_MOVE : FIRST_MOVE + (Math.floor((war.year - FIRST_MOVE) / MOVE_GAP) + 1) * MOVE_GAP;
  send('bank', { moves: war.bank[player], next, alive: war.alive[player] });
}

function sendTactics() { send('tactics', { year: tactics.year, sides: tactics.known }); }

function start(setup) {
  war = new War(setup);
  player = war.leaders.indexOf('player');
  chronicle = new Chronicle(war);
  tests = new LearningTests(war);
  tactics = new TacticsWatch(war);
  told = 0;
  const { width, height, terrain, cities, names } = war.map;
  send('ready', { map: { width, height, terrain, cities, names } });
  sendYear();
  sendFrame();
  sendLog();
  sendBank();
}

function day() {
  war.step();
  chronicle.watch();
  if (war.day % DAYS_PER_YEAR === 0 || war.winner !== null) { sendYear(); sendBank(); }
  for (const job of tests.due()) send('test', { job });
  const report = tactics.watch();
  if (report) {
    for (const job of report.jobs) send('test', { job });
    sendTactics();
  }
  sendLog();
  if (war.winner !== null) {
    const side = war.winner === 'draw' ? war.land.indexOf(Math.max(...war.land)) : war.winner;
    send('over', {
      winner: war.winner, reason: war.reason, year: war.year, land: war.land, tiles: war.map.tiles.length,
      moves: war.moveLog, endDay: war.reason === 'ended' ? war.day : 0, champion: { side, genes: roundGenes(war.champion(side)) },
    });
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
  if (side === undefined || side < 0) return send('brain', { tile, side: -1 });
  const family = war.families[war.family[tile]];
  const root = war.families[family.root];
  send('brain', {
    tile, side, day: war.day,
    hidden: war.traits[side].hidden,
    turns: [...war.map.compass[side]],
    genes: war.brainAt(tile),
    ancestor: root.genes,
    family: chronicle.familyName(family.id), familyBorn: Math.floor(family.born / DAYS_PER_YEAR),
    copies: war.copies[tile], troops: war.troops[tile], supply: war.supply[tile], role: war.role[tile],
    terrain: war.map.terrain[tile], near: chronicle.cityNear(tile),
    looks: war.looks(tile),
    owners: Array.from({ length: 6 }, (_, d) => {
      const n = war.map.near[tile * 6 + d];
      return n < 0 || !war.map.terrain[n] ? -2 : war.owner[n]; // -2 sea, -1 wild
    }),
  });
}

function move({ kind, tile }) {
  const problem = player < 0 ? 'You are not leading a side.' : whyNot(war, player, kind, tile);
  if (!problem) war.move(player, kind, tile);
  send('moved', { problem, kind, tile });
  if (!problem) { sendFrame(); sendBank(); }
}

onmessage = ({ data }) => {
  if (data.type === 'start') { round = data.round; owed = 0; start(data.setup); }
  if (data.type === 'pace') { pace = data.daysPerSecond; owed = 0; last = performance.now(); }
  if (data.type === 'inspect' && data.round === round) inspect(data.tile);
  if (data.type === 'move' && data.round === round) move(data);
  if (data.type === 'end' && data.round === round && war.winner === null) { war.endSoon(); day(); sendFrame(); }
  if (data.type === 'tested' && data.round === round) {
    if (data.result.kind === 'tactic') { tactics.record(data.result); sendTactics(); }
    // A test the player asked for updates the tactics page, but is not news.
    if (!data.asked) {
      const entry = data.result.kind === 'tactic' ? chronicle.addTactic(data.result) : chronicle.addTest(data.result);
      if (entry) send('log', { entries: [entry] });
      told = chronicle.entries.length;
    }
  }
  if (data.type === 'prove' && data.round === round) {
    const job = tactics.job(data.side, data.id);
    if (job) send('test', { job: { ...job, asked: true } });
  }
  if (!timer) run();
};

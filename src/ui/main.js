/** The page: connects the war (in a worker) to the map, the timeline, the log and the brain viewer. */
import { MapView } from './renderer.js';
import { decide, describe, drawNetwork, wayName } from './brainview.js';
import { Film, drawLand, pictureAt } from './film.js';
import { Sound } from './sound.js';
import { logAsText } from '../engine/chronicle.js';
import { TERRAIN_NAMES } from '../engine/map.js';
import { brainDistance, grownCells, GENES } from '../engine/brain.js';
import { TACTICS, PROOF_WINS, PROOF_DUELS } from '../engine/tactics.js';
import { WAR_YEARS, DAYS_PER_YEAR } from '../engine/war.js';
import { MOVES } from '../engine/moves.js';
import { cleanMap, cleanName, MAX_NAME, packWar, unpackWar, packChampion, unpackChampion, dailyWar, packGenes, unpackGenes, sameGenes } from '../engine/challenge.js';

const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const make = (tag, className = '', text = '') => { const el = document.createElement(tag); el.className = className; el.textContent = text; return el; };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const framed = window.self !== window.top;
const SPEEDS = { slow: 10, normal: 40, fast: Infinity }; // days per second
const REPLAY_YEARS_PER_SECOND = 5;
const PICTURES = 1000; // a longer war keeps every second year, then every fourth, to save memory
const WORDS = ['Athens', 'Sparta', 'Fire', 'Ice', 'Rome', 'Carthage', 'Tea', 'Coffee', 'Sun', 'Moon', 'Wolf', 'Bear', 'Chaos', 'Order',
  'Troy', 'Mycenae', 'North', 'South', 'Alpha', 'Omega', 'Salt', 'Honey', 'Owl', 'Raven', 'Iron', 'Silk', 'Thunder', 'Whisper'];

/** What to fight: names, map, champions, and who leads. */
const state = {
  setup: { seeds: ['Troy', 'Mycenae'], mapNumber: 1, champions: [], lead: -1, moves: [], daily: null, years: WAR_YEARS, endDay: 0 },
  round: 0, playing: true, speed: 'normal', over: null, detail: 'story', map: null,
  film: [], rows: [], entries: [],       // one picture and one row of numbers per year
  live: null, liveYear: 0, winter: false,
  past: null,                            // { year, until } while looking at history
  brain: null, look: 0, brainMode: 'now',
  bank: null, move: null, moveLog: [],   // the leader's moves
};

let view = null, war, tester, film = null;
const sound = new Sound();

/** Small things this browser remembers. The game works without them. */
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`two-seeds-${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`two-seeds-${key}`, JSON.stringify(value)); return true; } catch { return false; } },
};
/** Champions kept only for this visit if the browser cannot store them. */
let champions = store.get('champions', []).flatMap((c) => {
  const genes = unpackGenes(c?.genes), name = cleanName(c?.name), seed = cleanName(c?.seed);
  return genes && name && seed ? [{ name, seed, genes }] : [];
});

// Starting a war --------------------------------------------------------------

const warName = ({ seeds, mapNumber }) => `${seeds.join(' against ')}, map ${mapNumber}`;

function startWar(setup) {
  state.setup = { champions: [], lead: -1, moves: [], daily: null, years: WAR_YEARS, endDay: 0, ...setup };
  const { seeds, mapNumber, lead, moves, years, endDay } = state.setup;
  Object.assign(state, {
    round: state.round + 1, playing: true, over: null, map: null, film: [], rows: [], entries: [], live: null, liveYear: 0,
    winter: false, past: null, brain: null, tactics: null, testing: new Set(), side: 0, bank: null, move: null, moveLog: [...moves],
  });
  showScore.last = '';
  $('shares').replaceChildren();
  $('when').textContent = '';
  $('entries').replaceChildren();
  $('rows').replaceChildren();
  $('result').hidden = true;
  $('end-war').hidden = years > 0 || endDay > 0;
  $('end-war').textContent = 'End war';
  $('leader').hidden = lead < 0 || moves.length > 0;
  $('rivals').replaceChildren(...seeds.flatMap((name, side) => {
    const label = make('span', `name side${side}`, name);
    return side ? [' against ', label] : [label];
  }));
  if (view) { view.selected = -1; view.spot = null; }
  if (!framed) history.replaceState(null, '', `#${packWar(state.setup)}`);
  store.set('last', packWar({ ...state.setup, lead: -1, moves: [], endDay: 0 }));
  // A fresh worker drops any unfinished tests of the last war.
  tester?.terminate();
  tester = new Worker(new URL('../tester.js', import.meta.url), { type: 'module' });
  tester.onmessage = ({ data }) => war.postMessage({ type: 'tested', ...data });
  // When you lead, simple advisers lead everybody else.
  const leaders = seeds.map((_, side) => (lead < 0 ? null : side === lead ? 'player' : 'adviser'));
  war.postMessage({ type: 'start', round: state.round, setup: { seeds, mapNumber, champions: state.setup.champions, leaders, moves, years, endDay } });
  showLeader();
  setPace();
}

const busy = () => ['inside', 'setup', 'film'].some((id) => $(id).open);

/** The war waits while you pause it, look at the past or open a window. */
function setPace() {
  const run = state.playing && !state.move && !state.past && !state.over && !busy() && !document.hidden;
  war.postMessage({ type: 'pace', daysPerSecond: run ? SPEEDS[state.speed] : 0 });
  $('play').textContent = state.past ? (state.over ? 'Back to the end' : 'Back to live') : state.over ? 'Watch again' : state.playing ? 'Pause' : 'Continue';
  if (!run) sound.mood(0, false, false);
}

// Messages from the war ---------------------------------------------------------

function listen({ data }) {
  if (data.round !== state.round) return;
  switch (data.type) {
    case 'ready':
      state.map = data.map;
      view?.setMap(data.map);
      break;
    case 'frame':
      state.live = data.bytes;
      state.winter = data.winter;
      state.liveYear = data.day / DAYS_PER_YEAR;
      if (!state.past) view?.show(data.bytes, data.winter);
      showScore();
      break;
    case 'year':
      // The final picture replaces an unfinished year.
      if (state.rows.at(-1)?.year === data.row.year) { state.rows.pop(); state.film.pop(); $('rows').firstChild?.remove(); }
      state.rows.push(data.row);
      state.film.push({ bytes: data.bytes, capitals: data.capitals, winter: data.winter });
      thinFilm();
      if (view && !state.past) view.capitals = data.capitals;
      $('scrub').max = state.rows.length - 1;
      if (!state.past) $('scrub').value = state.rows.length - 1;
      addRow(data.row);
      drawChart();
      sound.mood(Math.min(1, data.row.battles / 220), data.winter, state.playing && !state.past && !busy());
      break;
    case 'log':
      for (const entry of data.entries) addEntry(entry);
      break;
    case 'test':
      tester.postMessage({ round: state.round, job: data.job });
      break;
    case 'tactics':
      for (const [side, list] of data.sides.entries()) for (const t of list) if (t.proof) state.testing.delete(`${side} ${t.id} ${t.proof.year}`);
      state.tactics = data;
      if ($('inside').open && !$('page-tactics').hidden) showTactics();
      break;
    case 'bank':
      state.bank = data;
      showLeader();
      break;
    case 'moved':
      showLeader(data.problem || `${MOVES[data.kind].name} done. It will be in the log tomorrow.`);
      break;
    case 'brain':
      if (data.side < 0) { $('inside').close(); note('That land is wild. Nobody has a brain there yet.'); break; }
      state.brain = data;
      showBrain(true);
      break;
    case 'over':
      finish(data);
      break;
  }
}

function finish(over) {
  state.over = over;
  state.setup.endDay = over.endDay;
  $('end-war').hidden = true;
  state.moveLog = over.moves.filter((m) => m.side === state.setup.lead);
  const { seeds, lead, daily } = state.setup;
  const name = over.winner === 'draw' ? null : seeds[over.winner];
  $('result-text').textContent = !name ? `A draw after ${over.year} years`
    : over.winner === lead ? `You led ${name} to victory in year ${over.year}` : `${name} wins in year ${over.year}`;
  let more = '';
  if (daily) {
    const land = Math.round(over.land[0] / over.tiles * 100);
    const attempt = { seed: seeds[0], won: over.winner === 0, year: over.year, land };
    const saved = store.get('daily', {}), tries = saved.label === daily ? saved.tries : [];
    if (!tries.some((t) => t.seed.toLowerCase() === attempt.seed.toLowerCase())) tries.push(attempt);
    tries.sort(byResult);
    store.set('daily', { label: daily, tries: tries.slice(0, 50) });
    more = tries[0].seed.toLowerCase() === attempt.seed.toLowerCase() ? `${attempt.seed} is your best seed today.` : `Your best seed today is still ${tries[0].seed}.`;
  }
  $('result-more').textContent = more;
  $('keep-champion').hidden = false;
  $('keep-champion').disabled = false;
  $('keep-champion').textContent = 'Keep champion';
  $('next-map').textContent = daily ? 'Try another seed' : 'Next map';
  $('result').hidden = false;
  $('leader').hidden = true;
  if (!framed) history.replaceState(null, '', `#${packWar({ ...state.setup, moves: state.moveLog })}`);
  setPace();
  showScore();
}

/** Winning is better than losing, then sooner is better, then more land. */
const byResult = (a, b) => b.won - a.won || (a.won ? a.year - b.year : b.year - a.year) || b.land - a.land;

// Leading a side --------------------------------------------------------------------

function showLeader(message = '') {
  const { lead, moves, seeds } = state.setup;
  if (lead < 0 || moves.length || !state.bank) return;
  const bank = { ...state.bank, moves: state.bank.alive ? state.bank.moves : 0 };
  if (!bank.moves) state.move = null;
  $('end-war').onclick = () => {
    if ($('end-war').textContent === 'End war') { // ask once, because it cannot be undone
      $('end-war').textContent = 'End it now?';
      setTimeout(() => { $('end-war').textContent = 'End war'; }, 4000);
      return;
    }
    if (state.past) goLive();
    war.postMessage({ type: 'end', round: state.round });
  };
  for (const b of all('[data-move]')) {
    b.setAttribute('aria-pressed', b.dataset.move === state.move);
    b.disabled = !bank.moves;
  }
  if (state.choosing !== Boolean(state.move)) { state.choosing = Boolean(state.move); setPace(); } // the war waits while you choose
  const count = `${bank.moves} ${bank.moves === 1 ? 'move' : 'moves'}`;
  $('leader-text').textContent = !bank.alive ? `${seeds[lead]} is out of the war.`
    : message || (state.move ? `${MOVES[state.move].about} Now tap a tile of ${seeds[lead]}.`
      : bank.moves ? `You lead ${seeds[lead]}. ${count} ready.` : `You lead ${seeds[lead]}. ${bank.next < (state.setup.years || Infinity) ? `Your next move comes in year ${bank.next}.` : 'You have made your last move.'}`);
}

function useMove(tile) {
  if (state.past) goLive();
  war.postMessage({ type: 'move', round: state.round, kind: state.move, tile });
  state.move = null;
  setPace();
}

// The timeline --------------------------------------------------------------------

const yearShown = () => (state.past ? Math.floor(state.past.year) : Math.floor(state.liveYear));

function showScore() {
  const row = state.rows[Math.min(yearShown(), state.rows.length - 1)];
  if (!row) return;
  const total = row.land.reduce((a, b) => a + b, row.wild);
  const key = row.land.join() + yearShown() + Boolean(state.past);
  if (showScore.last === key) return;
  showScore.last = key;
  $('shares').replaceChildren(...row.land.map((land, side) => {
    const share = make('span', `name side${side}${land ? '' : ' out'}`, land ? `${Math.round(land / total * 100)}%` : 'Out');
    share.title = state.setup.seeds[side];
    share.setAttribute('aria-label', `${state.setup.seeds[side]} ${share.textContent}`);
    share.setAttribute('role', 'img');
    return share;
  }));
  $('when').textContent = state.past ? `Looking back at year ${yearShown()}` : `Year ${yearShown()}${state.setup.years ? ` of ${state.setup.years}` : ''}`;
  $('scrub').setAttribute('aria-valuetext', `Year ${yearShown()}`);
}

function drawChart() {
  const canvas = $('chart');
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !state.rows.length) return;
  const ratio = Math.min(2.5, devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const pen = canvas.getContext('2d');
  pen.scale(ratio, ratio);
  drawLand(pen, state.rows, 0, 0, width, height);
  const last = Math.max(1, state.rows.length - 1);
  const cursor = state.past ? state.past.year / last * width : width;
  pen.fillStyle = 'rgb(28 18 64)';
  pen.fillRect(Math.max(0, Math.min(width - 4, cursor - 2)), 0, 4, height);
}

/** Keep about a thousand pictures, however long the war lasts. */
function thinFilm() {
  const last = state.film.length - 1;
  let step = 1;
  while (last / step > PICTURES) step *= 2;
  if (step === 1) return;
  if (last / (step / 2) <= PICTURES + 2) { // the step has just doubled: thin everything once
    for (let i = 0; i < last; i++) if (i % step) state.film[i] = null;
  } else if (last && (last - 1) % step) state.film[last - 1] = null;
}

function goTo(year, until = year) {
  const last = state.rows.length - 1;
  state.past = { year: Math.max(0, Math.min(last, year)), until: Math.min(last, until) };
  showPast();
  setPace();
}

function showPast() {
  const year = Math.floor(state.past.year), shot = pictureAt(state.film, year);
  if (!shot || state.past.shown === year) return;
  state.past.shown = year;
  if (view) { view.capitals = shot.capitals; view.show(shot.bytes, shot.winter); view.selected = -1; }
  $('scrub').value = year;
  showScore();
  drawChart();
}

function goLive() {
  state.past = null;
  if (view) {
    view.spot = null;
    view.capitals = state.film.at(-1).capitals;
    view.show(state.live, state.winter);
  }
  $('scrub').value = state.rows.length - 1;
  showScore();
  drawChart();
  setPace();
}

/** Replay the years around a line of the log, and circle the place. */
function replay(entry) {
  const still = calm.matches;
  const year = entry.at ?? entry.year; // an example may be from a few years before the news
  if (entry.at) goTo(year); else goTo(still ? year : year - 8, year + (still ? 0 : 2));
  if (view) view.spot = entry.tile >= 0 || entry.pairs?.length ? { tile: entry.tile, pairs: entry.pairs, until: performance.now() + (still ? 1e9 : 4500), still } : null;
  if (innerWidth < 940) $('map').scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
}

// The log -----------------------------------------------------------------------------

function addEntry(entry) {
  let at = state.entries.length;
  while (at > 0 && state.entries[at - 1].year > entry.year) at--;
  state.entries.splice(at, 0, entry);
  const list = $('entries');
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `side${entry.side}${['capital', 'comeback', 'end', 'lead', 'settled', 'discovery'].includes(entry.kind) ? ' big' : ''}`;
  if (entry.year > 0) sound.call(entry.kind);
  const year = document.createElement('b'), text = document.createElement('span');
  year.textContent = entry.year;
  year.setAttribute('aria-label', `Year ${entry.year}`);
  text.textContent = entry.text;
  button.append(year, text);
  button.onclick = () => replay(entry);
  item.append(button);
  // Newest first, so the latest news is always at the top. Keep the reader's place if they scrolled.
  const reading = list.scrollTop > 8, before = list.scrollHeight;
  list.insertBefore(item, list.children[state.entries.length - 1 - at] ?? null);
  if (reading) list.scrollTop += list.scrollHeight - before;
}

function addRow(row) {
  const line = document.createElement('tr');
  const cell = (...values) => {
    const td = document.createElement('td');
    if (values.length === 1) td.textContent = values[0];
    else values.forEach((v, side) => { const i = document.createElement('i'); i.className = `side${side}`; i.textContent = v; td.append(i); });
    line.append(td);
  };
  const count = (n) => n.toLocaleString('en');
  cell(row.year);
  cell(...row.land.map(count));
  cell(...row.troops.map(count));
  cell(...row.attack.map((r) => `${Math.round(r * 100)}%`));
  cell(...row.copies.map((c) => c.toFixed(1)));
  cell(row.battles);
  $('rows').prepend(line);
  if ($('rows').children.length > 1000) $('rows').lastChild.remove(); // the saved log still has every year
}

function note(text) {
  $('note').textContent = text;
  clearTimeout(note.timer);
  note.timer = setTimeout(() => { $('note').textContent = ''; }, 5000);
}

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); note(done); return true; } catch { note('This browser blocked copying. Allow clipboard access and try again.'); return false; }
}

const fullLog = () => logAsText(state.setup.seeds, state.setup.mapNumber, state.entries, state.rows);

// Look inside ---------------------------------------------------------------------------

function openInside(page) {
  showTab(['brain', 'tactics', 'rules', 'code'], page);
  if (!$('inside').open) $('inside').showModal();
  setPace();
  if (page === 'code') loadCode();
  if (page === 'tactics') showTactics();
  if (page === 'brain' && !state.brain) inspect(busiestTile());
}

/** What each side has learned, compared with its own ancestors in the same places. */
function showTactics() {
  const { seeds } = state.setup, report = state.tactics;
  $('tactic-sides').replaceChildren(...seeds.map((name, side) => {
    const button = make('button', `side${side}`, name);
    button.type = 'button';
    button.setAttribute('aria-pressed', side === state.side);
    button.onclick = () => { state.side = side; showTactics(); };
    return button;
  }));
  $('tactic-when').textContent = report ? `From the exam of year ${report.year}.${state.over ? '' : ` The next one comes in year ${report.year + 25}.`}` : 'The first exam takes place in year 25. Let the war run a little longer.';
  if (!report) return $('tactic-list').replaceChildren();

  const verdict = (t) => {
    const { proof } = t, proven = proof && proof.wins >= proof.duels * PROOF_WINS / PROOF_DUELS;
    const bad = proof && proof.wins <= proof.duels - proof.duels * PROOF_WINS / PROOF_DUELS;
    const [rank, label] = t.status === 'learned' ? (proven ? [0, `Learned by year ${t.since}, and it helps`] : proof ? [1, `Learned by year ${t.since}, but no proof it helps`] : [1, `Learned by year ${t.since}`])
      : t.status === 'born' ? [2, 'Its ancestors already did this'] : t.status === 'lost' ? [3, `Unlearned by year ${t.since}`] : t.cases < 60 ? [5, 'Too few cases to tell'] : [4, 'No clear change'];
    const tactic = TACTICS.find((x) => x.id === t.id);
    const test = !proof ? '' : proven ? `Without ${tactic.hides} it loses to itself ${proof.duels - proof.wins} to ${proof.wins}.`
      : bad ? `Without ${tactic.hides} it beats itself ${proof.duels - proof.wins} to ${proof.wins}, so this may hold it back.`
        : `Without ${tactic.hides} it scores ${proof.duels - proof.wins} to ${proof.wins} against itself, which proves nothing.`;
    return { rank, label, test, proven, tactic };
  };
  const items = report.sides[state.side].map((t) => ({ t, ...verdict(t) })).sort((a, b) => a.rank - b.rank || Math.abs(b.t.now - b.t.then) - Math.abs(a.t.now - a.t.then));
  $('tactic-list').replaceChildren(...items.map(({ t, label, test, proven, tactic, rank }) => {
    const item = make('li', `side${state.side}${proven && rank === 0 ? ' proven' : ''}`);
    item.append(make('h3', '', tactic.name), make('p', 'does', `It ${tactic.does}.`));
    for (const [who, value] of [['Today', t.now], ['Ancestors', t.then]]) {
      const row = make('div', 'rate'), track = make('span', 'track'), bar = make('span', 'bar');
      bar.style.width = `${Math.max(0, Math.min(1, value)) * 100}%`;
      track.append(bar);
      if (t.luck) { const mark = make('span', 'luck'); mark.style.left = `${t.luck * 100}%`; track.append(mark); }
      row.append(make('span', '', who), track, make('b', '', `${Math.round(value * 100)}${tactic.amount ? '' : '%'}`));
      item.append(row);
    }
    item.append(make('p', 'verdict', `${label}. ${test}`));
    const buttons = make('div', 'row');
    if (t.example?.pairs.length) {
      const show = make('button', '', 'Show me');
      show.type = 'button';
      show.onclick = () => { $('inside').close(); replay({ year: t.example.year, at: t.example.year, tile: -1, pairs: t.example.pairs }); };
      buttons.append(show);
    }
    const key = `${state.side} ${t.id} ${Math.floor(state.liveYear)}`, waiting = state.testing.has(key);
    const tested = t.proof?.year === Math.floor(state.liveYear);
    if (t.cases >= 60 && !tested && state.rows.at(-1).land[state.side]) {
      const prove = make('button', '', waiting ? 'Testing' : t.proof ? 'Test again' : 'Does it help?');
      prove.type = 'button';
      prove.disabled = waiting;
      const side = state.side;
      prove.onclick = () => { state.testing.add(key); war.postMessage({ type: 'prove', round: state.round, side, id: t.id }); showTactics(); };
      buttons.append(prove);
    }
    item.append(buttons);
    return item;
  }));
}

function inspect(tile) {
  if (tile < 0) return;
  if (state.past) goLive();
  if (view) view.selected = tile;
  war.postMessage({ type: 'inspect', round: state.round, tile });
}

/** With no tile chosen, show one that is fighting right now. */
function busiestTile() {
  const b = state.live;
  let best = -1, most = -1;
  for (let i = 0; b && i < b.length; i += 4) {
    const interest = b[i] > 1 ? b[i + 1] + (b[i + 3] & 1) * 1000 : -1;
    if (interest > most) { most = interest; best = i / 4; }
  }
  return best;
}

function showBrain(fresh) {
  const { brain } = state;
  const thought = decide(brain);
  const turned = view?.turned ?? false;
  if (fresh) state.look = thought.best >= 0 ? thought.best : brain.looks.findIndex(Boolean);

  $('brain-name').textContent = `${TERRAIN_NAMES[brain.terrain][0].toUpperCase()}${TERRAIN_NAMES[brain.terrain].slice(1)} tile near ${brain.near}`;
  $('brain-order').textContent = describe(brain, thought, turned);
  const old = decide(brain, brain.ancestor);
  const grown = grownCells(brain.genes);
  $('brain-facts').textContent = `Family ${brain.family}, which began in year ${brain.familyBorn}. This brain is ${brain.copies} ${brain.copies === 1 ? 'copy' : 'copies'} away from its year 0 ancestor${grown ? ` and has grown ${grown} new ${grown === 1 ? 'cell' : 'cells'}` : ''}. Supply here is ${Math.round(brain.supply * 100)}%.`;

  const links = brain.genes.slice(0, GENES).reduce((n, w, i) => n + (w !== 0 || brain.ancestor[i] !== 0 ? 1 : 0), 0);
  const gap = brainDistance(brain.genes, 0, brain.ancestor, 0, links, grown, grownCells(brain.ancestor));
  $('brain-change').textContent = brain.copies === 0
    ? 'This brain has never been copied, so it is still exactly as the seed made it.'
    : `Its links have typically moved by ${gap.toFixed(2)}. In the same place today, its ancestor would ${old.best === thought.best ? 'choose the same direction.' : old.best < 0 ? 'stay where it is.' : `go ${wayName(old.best, turned)} instead.`}`;

  const box = $('looks');
  box.replaceChildren();
  box.classList.toggle('turned', turned);
  const hex = (x, y, className, top, bottom) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.style.left = `${x}px`;
    button.style.top = `${y}px`;
    const small = document.createElement('small');
    small.textContent = bottom;
    button.append(top, small);
    box.append(button);
    return button;
  };
  const self = hex(116, 106, `self side${brain.side}`, String(brain.troops), 'this tile');
  self.disabled = true;
  self.style.opacity = 1;
  // Direction 0 points right on a wide map and down on a tall one.
  for (let d = 0; d < 6; d++) {
    const angle = -d * Math.PI / 3 + (turned ? Math.PI / 2 : 0);
    const x = 116 + Math.cos(angle) * (turned ? 74 : 76), y = 106 + Math.sin(angle) * (turned ? 73 : 74);
    const owner = brain.owners[d], sea = owner === -2;
    const kind = sea ? 'sea' : owner < 0 ? 'wild' : owner === brain.side ? 'friend' : 'enemy';
    const button = hex(x, y, sea ? 'none' : owner < 0 ? 'wild' : `side${owner}`, sea ? '' : thought.wishes[d].go.toFixed(2), kind);
    button.setAttribute('aria-label', `${wayName(d, turned)}: ${sea ? 'sea' : `${kind}, wish ${thought.wishes[d].go.toFixed(2)}`}`);
    button.setAttribute('aria-pressed', d === state.look);
    if (sea) { button.disabled = true; button.style.opacity = 1; } else button.onclick = () => { state.look = d; showBrain(false); $('looks').querySelector('[aria-pressed="true"]').focus(); };
  }
  drawNetwork($('network'), brain, state.brainMode, state.look);
}

async function loadCode() {
  const file = $('file').value, code = $('code');
  try {
    const answer = await fetch(new URL(`../${file}`, import.meta.url));
    if (!answer.ok) throw new Error(answer.status);
    const text = await answer.text();
    if (file !== $('file').value) return;
    code.replaceChildren(...colourCode(text));
    code.parentElement.scrollTop = 0;
  } catch {
    code.textContent = 'This file could not be loaded. Check your connection, then choose it again.';
  }
}

/** Just enough colouring to make the code pleasant to read. */
function colourCode(text) {
  const pattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|('(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(import|export|from|const|let|class|function|return|for|of|in|if|else|while|do|new|this|continue|break|true|false|null|get|static|extends)\b/g;
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(end, match.index));
    const span = document.createElement('span');
    span.className = match[1] ? 'comment' : match[2] ? 'string' : 'word';
    span.textContent = match[0];
    parts.push(span);
    end = match.index + match[0].length;
  }
  return [...parts, text.slice(end)];
}

// Buttons, fingers and keys -----------------------------------------------------------------

function press(group, key, value) {
  for (const b of all(`[data-${group}]`)) b.setAttribute('aria-pressed', b.dataset[group] === value);
  if (key) state[key] = value;
}

function connectControls() {
  $('sound').onclick = () => $('sound').setAttribute('aria-pressed', sound.toggle());
  $('new-war').onclick = $('rivals').onclick = () => openSetup('war');
  $('next-map').onclick = () => {
    if (state.setup.daily) return openSetup('daily');
    startWar({ ...state.setup, mapNumber: cleanMap(state.setup.mapNumber + 1), moves: [], endDay: 0 });
  };
  $('play').onclick = () => {
    if (state.past) return goLive();
    if (state.over) { goTo(0, state.rows.length - 1); state.past.whole = true; return; }
    state.playing = !state.playing;
    setPace();
  };
  for (const b of all('[data-move]')) b.onclick = () => { state.move = state.move === b.dataset.move ? null : b.dataset.move; if (state.past) goLive(); showLeader(); };
  for (const b of all('[data-speed]')) b.onclick = () => { press('speed', 'speed', b.dataset.speed); setPace(); };
  for (const b of all('[data-view]')) b.onclick = () => { press('view', null, b.dataset.view); if (view) view.families = b.dataset.view === 'families'; };
  for (const b of all('[data-brain]')) b.onclick = () => { press('brain', 'brainMode', b.dataset.brain); if (state.brain) showBrain(false); };
  for (const b of all('[data-detail]')) {
    b.onclick = () => {
      press('detail', 'detail', b.dataset.detail);
      $('entries').hidden = state.detail !== 'story';
      $('numbers').hidden = state.detail !== 'numbers';
    };
  }
  $('scrub').oninput = (e) => {
    const year = Number(e.target.value);
    if (view) view.spot = null;
    if (year >= state.rows.length - 1) goLive(); else goTo(year);
  };

  $('share').onclick = () => {
    const link = packWar({ ...state.setup, moves: state.moveLog });
    if (state.setup.lead >= 0 && !state.over && !state.setup.moves.length) return note('Finish this war first, so the link can include all your moves.');
    if (state.setup.daily) return copy(dailyBoast(), 'Result copied, without giving away your seed.');
    if (framed) return copy(`Two Seeds: ${warName(state.setup)}\nhttps://saridakisstamatischristos.github.io/TwoSeeds/#${link}`, 'Challenge copied. The link replays exactly this war.');
    copy(`${location.origin}${location.pathname}#${link}`, 'Link copied. It replays exactly this war.');
  };
  $('copy-log').onclick = () => copy(fullLog(), 'Log copied, with every year’s numbers.');
  $('save-log').hidden = framed; // embedded pages are not allowed to download files
  $('save-log').onclick = () => { save(new Blob([fullLog()], { type: 'text/plain' }), 'txt'); note('Log saved.'); };

  $('look').onclick = () => openInside('brain');
  for (const b of all('[data-close]')) b.onclick = () => b.closest('dialog').close();
  $('inside').onclose = () => { state.brain = null; if (view) view.selected = -1; setPace(); };
  $('setup').onclose = setPace;
  tabKeys(['brain', 'tactics', 'rules', 'code'], openInside);
  tabKeys(['war', 'daily', 'champions'], openSetup);
  $('file').onchange = loadCode;
  document.addEventListener('visibilitychange', setPace);
  addEventListener('resize', drawChart);
  addEventListener('hashchange', () => { if (!framed) openLink(location.hash.slice(1)); });
}

function tabKeys(tabs, open) {
  tabs.forEach((name, i) => {
    $(`tab-${name}`).onclick = () => open(name);
    $(`tab-${name}`).onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { const next = tabs[(i + step + tabs.length) % tabs.length]; open(next); $(`tab-${next}`).focus(); }
    };
  });
}

function showTab(tabs, page) {
  for (const name of tabs) {
    $(`tab-${name}`).setAttribute('aria-selected', name === page);
    $(`tab-${name}`).tabIndex = name === page ? 0 : -1;
    $(`page-${name}`).hidden = name !== page;
  }
}

function save(blob, ending) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `two-seeds-${state.setup.seeds.join('-')}-map${state.setup.mapNumber}.${ending}`.replace(/[^\p{L}\p{N}._-]/gu, '_');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function connectMap() {
  const canvas = $('map');
  const fingers = new Map();
  let moved = 0, spread = 0;
  const point = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const zoomed = () => canvas.classList.toggle('zoomed', view.zoom > 1.001);
  const pair = () => {
    const [p, q] = [...fingers.values()];
    return { middle: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], gap: Math.hypot(p[0] - q[0], p[1] - q[1]) };
  };
  canvas.onpointerdown = (e) => {
    if (!view.map) return;
    if (!fingers.size) moved = 0;
    fingers.set(e.pointerId, point(e));
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size === 2) { spread = pair().gap; moved = 99; }
  };
  canvas.onpointermove = (e) => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const now = point(e);
    fingers.set(e.pointerId, now);
    moved += Math.hypot(now[0] - was[0], now[1] - was[1]);
    if (fingers.size === 2) {
      const { middle, gap } = pair();
      view.zoomBy(gap / (spread || gap), middle);
      spread = gap;
      zoomed();
    } else if (view.zoom > 1.001 && moved > 6) view.panBy(now[0] - was[0], now[1] - was[1]);
  };
  canvas.onpointerup = (e) => {
    if (fingers.delete(e.pointerId) && !fingers.size && moved < 8) {
      if (state.past) goLive();
      const tile = view.tileAt(point(e));
      if (tile >= 0 && state.move) useMove(tile);
      else if (tile >= 0) { state.brain = { waiting: true }; inspect(tile); openInside('brain'); }
    }
  };
  canvas.onpointercancel = (e) => fingers.delete(e.pointerId);
  canvas.addEventListener('wheel', (e) => {
    if (!view.map || (innerWidth < 940 && !e.ctrlKey)) return;
    e.preventDefault();
    view.zoomBy(Math.exp(-e.deltaY * 0.0015), point(e));
    zoomed();
  }, { passive: false });
  $('zoom-in').onclick = () => { view.zoomBy(1.6); zoomed(); };
  $('zoom-out').onclick = () => { view.zoomBy(1 / 1.6); zoomed(); };
}

// New war, daily war and champions ----------------------------------------------------------------

let rows = []; // the seeds being typed: { name, champion: index or -1 }

function openSetup(page) {
  showTab(['war', 'daily', 'champions'], page);
  $('setup-note').textContent = '';
  if (!$('setup').open) {
    rows = state.setup.daily ? [{ name: 'Troy', champion: -1 }, { name: 'Mycenae', champion: -1 }] : state.setup.seeds.map((name, side) => {
      const saved = state.setup.champions[side];
      return { name, champion: saved ? champions.findIndex((c) => sameGenes(c.genes, saved.genes)) : -1 };
    });
    $('map-number').value = state.setup.daily ? 1 : state.setup.mapNumber;
    $('page-war').elements.years.value = state.setup.years;
    $('setup').showModal();
    setPace();
  }
  if (page === 'war') showSides();
  if (page === 'daily') showDaily();
  if (page === 'champions') showChampions();
}

function showSides() {
  $('sides').replaceChildren(...rows.map((row, side) => {
    const line = make('div', `side-row side${side}`);
    const input = make('input');
    input.id = `seed-${side}`;
    input.value = row.name;
    input.maxLength = MAX_NAME;
    input.required = true;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', `Seed ${side + 1}`);
    input.oninput = () => { row.name = input.value; if (!side) $('lead-name').textContent = cleanName(input.value) || 'the first seed'; };
    const pick = make('select');
    pick.setAttribute('aria-label', `Start seed ${side + 1} from`);
    pick.append(new Option('Fresh seed', -1), ...champions.map((c, i) => new Option(`Champion ${c.name}`, i)));
    pick.value = row.champion;
    pick.disabled = !champions.length;
    pick.onchange = () => { row.champion = Number(pick.value); if (row.champion >= 0) { row.name = champions[row.champion].name; showSides(); } };
    const remove = make('button', '', '×');
    remove.type = 'button';
    remove.disabled = rows.length < 3;
    remove.setAttribute('aria-label', `Remove seed ${side + 1}`);
    remove.onclick = () => { rows.splice(side, 1); showSides(); };
    line.append(input, pick, remove);
    return line;
  }));
  $('add-side').disabled = rows.length > 3;
  $('lead-name').textContent = cleanName(rows[0].name) || 'the first seed';
}

const randomWords = (count) => {
  const left = [...WORDS];
  return Array.from({ length: count }, () => left.splice(Math.floor(Math.random() * left.length), 1)[0]);
};

function dailyBoast() {
  const today = store.get('daily', {}), best = today.tries?.[0];
  const { rival, label } = dailyWar(new Date());
  if (!best || today.label !== label) return `Two Seeds daily war ${label}`;
  return `Two Seeds daily war ${label}: ${best.won ? `I beat ${rival} in year ${best.year}` : `${rival} still stands`} after ${today.tries.length} ${today.tries.length === 1 ? 'seed' : 'seeds'}.\nhttps://saridakisstamatischristos.github.io/TwoSeeds/`;
}

function showDaily() {
  const today = dailyWar(new Date());
  $('daily-title').textContent = `Today’s rival is ${today.rival}`;
  const saved = store.get('daily', {}), tries = saved.label === today.label ? saved.tries : [];
  const table = make('table');
  if (tries.length) {
    const cells = (tag, values) => { const tr = make('tr'); values.forEach((v) => tr.append(make(tag, '', String(v)))); return tr; };
    table.append(cells('th', ['', 'Your seeds today', 'Result']), ...tries.slice(0, 8).map((t, i) => cells('td', [i + 1, t.seed, t.won ? `Won in ${t.year}` : `Lost, ${t.land}%`])));
  }
  $('daily-tries').replaceChildren(...(tries.length ? [table] : []));
}

function saveChampions() {
  if (!store.set('champions', champions.map((c) => ({ ...c, genes: packGenes(c.genes) })))) {
    $('setup-note').textContent = 'This browser cannot store champions, so they last until you close the page. Copy their links to keep them.';
  }
}

function addChampion(champion) {
  if (champions.some((c) => sameGenes(c.genes, champion.genes))) return false;
  let name = champion.name;
  for (let i = 2; champions.some((c) => c.name === name); i++) name = `${champion.name.slice(0, MAX_NAME - 4)} ${i}`;
  champions.unshift({ ...champion, name });
  champions = champions.slice(0, 40);
  saveChampions();
  return true;
}

function showChampions() {
  const list = $('champion-list');
  if (!champions.length) return list.replaceChildren(make('li', '', 'You have no champions yet. Finish a war and choose “Keep champion”.'));
  list.replaceChildren(...champions.map((champion, i) => {
    const item = make('li'), about = make('p'), buttons = make('div', 'row');
    about.append(make('span', 'name', champion.name), ` from the seed ${champion.seed}`);
    const button = (text, act) => { const b = make('button', '', text); b.type = 'button'; b.onclick = act; buttons.append(b); return b; };
    button('Fight with it', () => { rows[0] = { name: champion.name, champion: i }; openSetup('war'); });
    button('Copy link', async () => {
      const page = framed ? 'https://saridakisstamatischristos.github.io/TwoSeeds/' : `${location.origin}${location.pathname}`;
      const done = await copy(`${page}#${packChampion(champion)}`, '');
      $('setup-note').textContent = done ? `Link to ${champion.name} copied.` : 'This browser blocked copying. Allow clipboard access and try again.';
    });
    const remove = button('Delete', () => {
      if (remove.dataset.sure) { champions.splice(i, 1); saveChampions(); showChampions(); } else { remove.dataset.sure = 1; remove.textContent = 'Delete for good?'; }
    });
    item.append(about, buttons);
    return item;
  }));
}

function connectSetup() {
  $('add-side').onclick = () => { rows.push({ name: randomWords(4).find((w) => !rows.some((r) => r.name === w)), champion: -1 }); showSides(); };
  $('random').onclick = () => {
    rows = randomWords(rows.length).map((name) => ({ name, champion: -1 }));
    $('map-number').value = 1 + Math.floor(Math.random() * 999);
    showSides();
  };
  $('page-war').onsubmit = (e) => {
    e.preventDefault();
    const seeds = rows.map((r) => cleanName(r.name));
    const empty = seeds.findIndex((s) => !s);
    if (empty >= 0) return $(`seed-${empty}`).focus();
    const picked = rows.map((r) => (r.champion >= 0 ? { seed: champions[r.champion].seed, genes: champions[r.champion].genes } : null));
    const choices = new FormData($('page-war'));
    const lead = choices.get('part') === 'lead' ? 0 : -1;
    $('setup').close();
    startWar({ seeds, mapNumber: cleanMap($('map-number').value), champions: picked, lead, years: Number(choices.get('years')) });
  };
  $('page-daily').onsubmit = (e) => {
    e.preventDefault();
    const seed = cleanName($('daily-seed').value), today = dailyWar(new Date());
    if (!seed) return;
    $('setup').close();
    startWar({ seeds: [seed, today.rival], mapNumber: today.mapNumber, daily: today.label });
  };
  $('import').onsubmit = (e) => {
    e.preventDefault();
    const champion = unpackChampion($('import-text').value);
    if (!champion) { $('setup-note').textContent = 'That is not a champion link. Copy the whole link and try again.'; return; }
    $('setup-note').textContent = addChampion(champion) ? `${champion.name} is ready to fight.` : 'You already have this champion.';
    $('import-text').value = '';
    showChampions();
  };
  $('keep-champion').onclick = () => {
    const { side, genes } = state.over.champion;
    const fresh = addChampion({ name: state.setup.seeds[side], seed: state.setup.champions[side]?.seed ?? state.setup.seeds[side], genes });
    $('keep-champion').disabled = true;
    $('keep-champion').textContent = 'Champion kept';
    note(fresh ? 'Kept. Find it under Choose seeds, Champions.' : 'You already have this champion.');
  };
}

/** Open a link that holds a war or a champion. Returns false if it holds neither. */
function openLink(text) {
  const champion = unpackChampion(text);
  if (champion) {
    if (!state.round) startWar(state.setup);
    addChampion(champion);
    history.replaceState(null, '', location.pathname);
    openSetup('champions');
    $('setup-note').textContent = `${champion.name} is ready to fight.`;
    return true;
  }
  const setup = unpackWar(text);
  if (!setup) return false;
  if (state.round && packWar(setup) === packWar({ ...state.setup, moves: state.moveLog })) return true;
  startWar(setup);
  return true;
}

// The film ------------------------------------------------------------------------------------------

function connectFilm() {
  const close = () => { film?.close(); film = null; setPace(); };
  const buttons = (off) => { for (const id of ['film-again', 'film-save', 'picture-save']) $(id).disabled = off; };
  $('watch-film').onclick = async () => {
    await document.fonts?.load('800 60px "Sofia Sans Extra Condensed"');
    try {
      film = new Film($('screen'), { ...state, seeds: state.setup.seeds, mapNumber: state.setup.mapNumber });
    } catch { return note('This browser cannot draw the film, because WebGL 2 is off.'); }
    buttons(false);
    $('film-note').textContent = '';
    $('film').showModal();
    setPace();
    if (calm.matches) film.draw(film.length - 0.01); else film.play();
  };
  $('film').onclose = close;
  $('film-again').onclick = () => film.play();
  $('film-save').hidden = framed || !Film.videoType();
  $('picture-save').hidden = framed;
  $('film-save').onclick = async () => {
    buttons(true);
    const length = Math.round(film.length);
    $('film-note').textContent = `Recording. This takes ${length} seconds. Keep this page open.`;
    try {
      const video = await film.record();
      save(video, video.type.includes('mp4') ? 'mp4' : 'webm');
      $('film-note').textContent = 'Film saved.';
    } catch { $('film-note').textContent = 'The film could not be recorded. Keep the page in view and try again.'; }
    buttons(false);
  };
  $('picture-save').onclick = async () => {
    film.stop();
    save(await film.picture(), 'png');
    $('film-note').textContent = 'Picture saved.';
  };
}

// The drawing loop ------------------------------------------------------------------------------

let lastTime = 0;
function loop(time) {
  const passed = Math.min(0.1, (time - lastTime) / 1000);
  lastTime = time;
  if (state.past && state.past.year < state.past.until) {
    const pace = state.past.until > 40 && state.past.whole ? Math.max(25, state.past.until / 25) : REPLAY_YEARS_PER_SECOND;
    state.past.year = Math.min(state.past.until, state.past.year + passed * pace);
    showPast();
  }
  if (view && !document.hidden) view.draw(time, calm.matches ? 0 : state.past ? 160 : state.speed === 'slow' ? 100 : 40);
  requestAnimationFrame(loop);
}

war = new Worker(new URL('../worker.js', import.meta.url), { type: 'module' });
war.onmessage = listen;
war.onerror = () => {
  $('map-message').textContent = 'The war engine could not start. This game needs a browser from 2023 or later.';
  $('map-message').hidden = false;
};
connectControls();
connectSetup();
connectFilm();
try {
  view = new MapView($('map'), $('labels'));
  connectMap();
} catch (error) {
  console.error(`The map cannot be drawn: ${error.message}`);
  $('map-message').textContent = 'This browser cannot draw the map, because WebGL 2 is off. The war still runs, and the log works.';
  $('map-message').hidden = false;
}
document.fonts?.load('700 16px "Sofia Sans Extra Condensed"');
if (!(location.hash.length > 1 && openLink(location.hash.slice(1))) && !openLink(store.get('last', ''))) {
  startWar(state.setup);
  openSetup('war'); // a first visit begins with the seeds
}
requestAnimationFrame(loop);

/** The page: connects the war (in a worker) to the map, the timeline, the log and the brain viewer. */
import { MapView, COLOURS } from './renderer.js';
import { decide, describe, drawNetwork, wayName } from './brainview.js';
import { logAsText } from '../engine/chronicle.js';
import { TERRAIN_NAMES } from '../engine/map.js';
import { brainDistance } from '../engine/brain.js';
import { WAR_YEARS, DAYS_PER_YEAR } from '../engine/war.js';

const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const framed = window.self !== window.top;
const SPEEDS = { slow: 10, normal: 40, fast: Infinity }; // days per second
const REPLAY_YEARS_PER_SECOND = 5;
const PAIRS = [['Athens', 'Sparta'], ['Fire', 'Ice'], ['Rome', 'Carthage'], ['Tea', 'Coffee'], ['Sun', 'Moon'],
  ['Wolf', 'Bear'], ['Chaos', 'Order'], ['Troy', 'Mycenae'], ['North', 'South'], ['Alpha', 'Omega'], ['Salt', 'Honey'], ['Owl', 'Raven']];

const state = {
  seeds: ['Athens', 'Sparta'], mapNumber: 1, round: 0,
  playing: true, speed: 'normal', over: null, detail: 'story',
  film: [], rows: [], entries: [],       // one picture and one row of numbers per year
  live: null, liveYear: 0,
  past: null,                            // { year, until } while looking at history
  brain: null, look: 0, brainMode: 'now',
};

let view = null;
let war, tester;

// Starting a war --------------------------------------------------------------

function readChallenge() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('two-seeds') ?? 'null'); } catch { /* storage may be blocked */ }
  const link = new URLSearchParams(location.hash.slice(1));
  const a = link.get('a') ?? saved?.a, b = link.get('b') ?? saved?.b, map = link.get('map') ?? saved?.map;
  if (a?.trim() && b?.trim()) state.seeds = [a.trim().slice(0, 24), b.trim().slice(0, 24)];
  state.mapNumber = cleanMap(map);
}

const cleanMap = (value) => Math.max(1, Math.min(99999, Math.floor(Number(value)) || 1));

function challengeHash() {
  return new URLSearchParams({ a: state.seeds[0], b: state.seeds[1], map: state.mapNumber }).toString();
}

function startWar(seeds, mapNumber) {
  Object.assign(state, {
    seeds, mapNumber, round: state.round + 1, playing: true, over: null,
    film: [], rows: [], entries: [], live: null, liveYear: 0, past: null, brain: null,
  });
  $('seed-a').value = seeds[0];
  $('seed-b').value = seeds[1];
  $('map-number').value = mapNumber;
  $('entries').replaceChildren();
  $('rows').replaceChildren();
  $('result').hidden = true;
  if (view) { view.selected = -1; view.spot = null; }
  if (!framed) history.replaceState(null, '', `#${challengeHash()}`);
  try { localStorage.setItem('two-seeds', JSON.stringify({ a: seeds[0], b: seeds[1], map: mapNumber })); } catch { /* fine without it */ }
  // A fresh worker drops any unfinished tests of the last war.
  tester?.terminate();
  tester = new Worker(new URL('../tester.js', import.meta.url), { type: 'module' });
  tester.onmessage = ({ data }) => war.postMessage({ type: 'tested', ...data });
  war.postMessage({ type: 'start', seeds, mapNumber, round: state.round });
  setPace();
}

/** The war waits while you pause it, look at the past or look inside. */
function setPace() {
  const run = state.playing && !state.past && !state.over && !$('inside').open && !document.hidden;
  war.postMessage({ type: 'pace', daysPerSecond: run ? SPEEDS[state.speed] : 0 });
  const play = $('play');
  play.textContent = state.past ? (state.over ? 'Back to the end' : 'Back to live') : state.over ? 'Watch again' : state.playing ? 'Pause' : 'Continue';
}

// Messages from the war ---------------------------------------------------------

function listen({ data }) {
  if (data.round !== state.round) return;
  switch (data.type) {
    case 'ready':
      view?.setMap({ ...data.map });
      break;
    case 'frame':
      state.live = data.bytes;
      state.liveYear = data.day / DAYS_PER_YEAR;
      if (!state.past) view?.show(data.bytes);
      showScore();
      break;
    case 'year':
      // The final picture replaces an unfinished year.
      if (state.rows.at(-1)?.year === data.row.year) { state.rows.pop(); state.film.pop(); $('rows').firstChild?.remove(); }
      state.rows.push(data.row);
      state.film.push({ bytes: data.bytes, capitals: data.capitals });
      if (view && !state.past) view.capitals = data.capitals;
      $('scrub').max = state.rows.length - 1;
      if (!state.past) $('scrub').value = state.rows.length - 1;
      addRow(data.row);
      drawChart();
      break;
    case 'log':
      for (const entry of data.entries) addEntry(entry);
      break;
    case 'test':
      tester.postMessage({ round: state.round, job: data.job });
      break;
    case 'brain':
      state.brain = data;
      showBrain(true);
      break;
    case 'over': {
      state.over = data;
      const name = data.winner === 'draw' ? null : state.seeds[data.winner];
      $('result-text').textContent = name ? `${name} wins in year ${data.year}` : `A draw after ${data.year} years`;
      $('result').hidden = false;
      setPace();
      showScore();
      break;
    }
  }
}

// The timeline --------------------------------------------------------------------

const yearShown = () => (state.past ? Math.floor(state.past.year) : Math.floor(state.liveYear));

function showScore() {
  const row = state.rows[Math.min(yearShown(), state.rows.length - 1)];
  if (!row) return;
  const total = row.land[0] + row.land[1];
  const a = Math.round(row.land[0] / total * 100);
  $('share-a').textContent = `${a}%`;
  $('share-b').textContent = `${100 - a}%`;
  $('when').textContent = state.past ? `Looking back at year ${yearShown()}` : `Year ${yearShown()} of ${WAR_YEARS}`;
  $('scrub').setAttribute('aria-valuetext', `Year ${yearShown()}`);
}

function drawChart() {
  const canvas = $('chart');
  const { width, height } = canvas.getBoundingClientRect();
  if (!width) return;
  const ratio = Math.min(2.5, devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const pen = canvas.getContext('2d');
  pen.scale(ratio, ratio);
  const rgb = (c) => `rgb(${c.join(' ')})`;
  const last = Math.max(1, state.rows.length - 1);
  const x = (i) => i / last * width;
  const y = (row) => row.land[0] / (row.land[0] + row.land[1]) * height;
  pen.fillStyle = rgb(COLOURS.b);
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = rgb(COLOURS.a);
  pen.beginPath();
  pen.moveTo(0, 0);
  state.rows.forEach((row, i) => pen.lineTo(x(i), y(row)));
  pen.lineTo(width, y(state.rows.at(-1)));
  pen.lineTo(width, 0);
  pen.fill();
  pen.fillStyle = rgb(COLOURS.paper);
  pen.fillRect(0, height / 2 - 0.5, width, 1);
  const cursor = state.past ? x(state.past.year) : width;
  pen.fillStyle = rgb(COLOURS.line);
  pen.fillRect(Math.max(0, Math.min(width - 4, cursor - 2)), 0, 4, height);
}

function goTo(year, until = year) {
  const last = state.rows.length - 1;
  state.past = { year: Math.max(0, Math.min(last, year)), until: Math.min(last, until) };
  showPast();
  setPace();
}

function showPast() {
  const year = Math.floor(state.past.year), shot = state.film[year];
  if (!shot) return;
  if (state.past.shown !== year) {
    state.past.shown = year;
    if (view) { view.capitals = shot.capitals; view.show(shot.bytes); view.selected = -1; }
    $('scrub').value = year;
    showScore();
    drawChart();
  }
}

function goLive() {
  state.past = null;
  if (view) {
    view.spot = null;
    view.capitals = state.film.at(-1).capitals;
    view.show(state.live);
  }
  $('scrub').value = state.rows.length - 1;
  showScore();
  drawChart();
  setPace();
}

/** Replay the years around a line of the log, and circle the place. */
function replay(entry) {
  const still = calm.matches;
  goTo(still ? entry.year : entry.year - 8, entry.year + (still ? 0 : 2));
  if (view) view.spot = entry.tile >= 0 ? { tile: entry.tile, until: performance.now() + (still ? 1e9 : 4500), still } : null;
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
  button.className = `side${entry.side}${['capital', 'comeback', 'end', 'lead'].includes(entry.kind) ? ' big' : ''}`;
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
    else values.forEach((v, side) => { const i = document.createElement('i'); i.className = 'ab'[side]; i.textContent = v; td.append(i); });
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
}

function note(text) {
  $('note').textContent = text;
  clearTimeout(note.timer);
  note.timer = setTimeout(() => { $('note').textContent = ''; }, 5000);
}

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); note(done); } catch { note('This browser blocked copying. Allow clipboard access and try again.'); }
}

const fullLog = () => logAsText(state.seeds, state.mapNumber, state.entries, state.rows);

// Look inside ---------------------------------------------------------------------------

function openInside(page) {
  for (const name of ['brain', 'rules', 'code']) {
    $(`tab-${name}`).setAttribute('aria-selected', name === page);
    $(`tab-${name}`).tabIndex = name === page ? 0 : -1;
    $(`page-${name}`).hidden = name !== page;
  }
  if (!$('inside').open) $('inside').showModal();
  setPace();
  if (page === 'code') loadCode();
  if (page === 'brain' && !state.brain) inspect(busiestTile());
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
    const interest = b[i] ? b[i + 1] + (b[i + 3] & 1) * 1000 : -1;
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
  $('brain-facts').textContent = `Family ${brain.family}, which began in year ${brain.familyBorn}. This brain is ${brain.copies} ${brain.copies === 1 ? 'copy' : 'copies'} away from its year 0 ancestor. Supply here is ${Math.round(brain.supply * 100)}%.`;

  const links = brain.genes.reduce((n, w, i) => n + (w !== 0 || brain.ancestor[i] !== 0 ? 1 : 0), 0);
  const gap = brainDistance(brain.genes, 0, brain.ancestor, 0, links);
  const old = decide(brain, brain.ancestor);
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
  const self = hex(116, 106, `self ${'ab'[brain.side]}`, String(brain.troops), 'this tile');
  self.disabled = true;
  self.style.opacity = 1;
  // Direction 0 points right on a wide map and down on a tall one.
  for (let d = 0; d < 6; d++) {
    const angle = -d * Math.PI / 3 + (turned ? Math.PI / 2 : 0);
    const x = 116 + Math.cos(angle) * (turned ? 74 : 76), y = 106 + Math.sin(angle) * (turned ? 73 : 74);
    const owner = brain.owners[d];
    const button = hex(x, y, owner < 0 ? 'none' : 'ab'[owner], owner < 0 ? '' : thought.thoughts[d].go.toFixed(2), owner < 0 ? 'sea' : owner === brain.side ? 'friend' : 'enemy');
    button.setAttribute('aria-label', `${wayName(d, turned)}: ${owner < 0 ? 'sea' : `${owner === brain.side ? 'friend' : 'enemy'}, wish ${thought.thoughts[d].go.toFixed(2)}`}`);
    button.setAttribute('aria-pressed', d === state.look);
    if (owner < 0) { button.disabled = true; button.style.opacity = 1; } else button.onclick = () => { state.look = d; showBrain(false); $('looks').querySelector('[aria-pressed="true"]').focus(); };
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
  $('setup').onsubmit = (e) => {
    e.preventDefault();
    const seeds = [$('seed-a').value.trim(), $('seed-b').value.trim()];
    if (!seeds[0] || !seeds[1]) { $(seeds[0] ? 'seed-b' : 'seed-a').focus(); return; }
    document.activeElement?.blur();
    startWar(seeds, cleanMap($('map-number').value));
  };
  $('random').onclick = () => startWar(PAIRS[Math.floor(Math.random() * PAIRS.length)], 1 + Math.floor(Math.random() * 999));
  $('next-map').onclick = () => startWar(state.seeds, cleanMap(state.mapNumber + 1));
  $('play').onclick = () => {
    if (state.past) return goLive();
    if (state.over) return goTo(0, state.rows.length - 1);
    state.playing = !state.playing;
    setPace();
  };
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
    const words = `${state.seeds[0]} against ${state.seeds[1]}, map ${state.mapNumber}`;
    if (framed) copy(`Two Seeds: ${words}`, 'Challenge copied. Your friend types the same seeds and map number.');
    else copy(`${location.origin}${location.pathname}#${challengeHash()}`, 'Link copied. It replays exactly this war.');
  };
  $('copy-log').onclick = () => copy(fullLog(), 'Log copied, with every year’s numbers.');
  $('save-log').hidden = framed; // embedded pages are not allowed to download files
  $('save-log').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([fullLog()], { type: 'text/plain' }));
    link.download = `two-seeds-${state.seeds.join('-')}-map${state.mapNumber}.txt`.replace(/[^\p{L}\p{N}._-]/gu, '_');
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    note('Log saved.');
  };

  $('look').onclick = () => openInside('brain');
  $('close').onclick = () => $('inside').close();
  $('inside').onclose = () => { state.brain = null; if (view) view.selected = -1; setPace(); };
  const tabs = ['brain', 'rules', 'code'];
  tabs.forEach((name, i) => {
    $(`tab-${name}`).onclick = () => openInside(name);
    $(`tab-${name}`).onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { const next = tabs[(i + step + 3) % 3]; openInside(next); $(`tab-${next}`).focus(); }
    };
  });
  $('file').onchange = loadCode;
  document.addEventListener('visibilitychange', setPace);
  addEventListener('resize', drawChart);
  addEventListener('hashchange', () => {
    if (framed || location.hash.slice(1) === challengeHash()) return;
    readChallenge();
    startWar(state.seeds, state.mapNumber);
  });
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
      if (tile >= 0) { inspect(tile); openInside('brain'); }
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

// The drawing loop ------------------------------------------------------------------------------

let lastTime = 0;
function loop(time) {
  const passed = Math.min(0.1, (time - lastTime) / 1000);
  lastTime = time;
  if (state.past && state.past.year < state.past.until) {
    const pace = state.past.until - state.past.year > 40 ? 25 : REPLAY_YEARS_PER_SECOND;
    state.past.year = Math.min(state.past.until, state.past.year + passed * pace);
    showPast();
  }
  if (view && !document.hidden) view.draw(time, calm.matches ? 0 : state.past ? 160 : state.speed === 'slow' ? 100 : 40);
  requestAnimationFrame(loop);
}

readChallenge();
war = new Worker(new URL('../worker.js', import.meta.url), { type: 'module' });
war.onmessage = listen;
war.onerror = () => {
  $('map-message').textContent = 'The war engine could not start. This game needs a browser from 2023 or later.';
  $('map-message').hidden = false;
};
connectControls();
try {
  view = new MapView($('map'), $('labels'));
  connectMap();
} catch (error) {
  console.error(`The map cannot be drawn: ${error.message}`);
  $('map-message').textContent = 'This browser cannot draw the map, because WebGL 2 is off. The war still runs, and the log works.';
  $('map-message').hidden = false;
}
document.fonts?.load('700 16px "Sofia Sans Extra Condensed"');
startWar(state.seeds, state.mapNumber);
requestAnimationFrame(loop);

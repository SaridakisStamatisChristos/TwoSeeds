/**
 * The war film: at most a minute, cut automatically from the turning points in
 * the log. It draws every frame onto one canvas, so the same film can be
 * watched, saved as a video, or turned into a picture.
 */
import { MapView, COLOURS } from './renderer.js';

const TITLE = 3, SCENE = 5.5, ENDING = 7; // seconds
const MOST_SCENES = 8;
const YEARS_BEFORE = 9;
/** How much each kind of news matters when there is not room for everything. */
const WEIGHT = { capital: 9, discovery: 8.5, comeback: 8, settled: 7, lead: 6, move: 5, event: 4, cutoff: 3, family: 3, push: 2, habit: 2 };
const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';
const rgb = (c) => `rgb(${c.join(' ')})`;

/** Choose the best moments, but never two within a few years of each other. */
export function chooseScenes(entries) {
  const seen = new Map();
  const ranked = entries.filter((e) => WEIGHT[e.kind]).map((e) => {
    const times = (seen.get(e.kind + e.side) ?? 0) + 1; // repeated news matters less
    seen.set(e.kind + e.side, times);
    return { entry: e, worth: WEIGHT[e.kind] + (/Rebellion/.test(e.text) ? 2 : 0) - times * 0.8 };
  }).sort((a, b) => b.worth - a.worth);
  const chosen = [];
  for (const { entry } of ranked) {
    if (chosen.length < MOST_SCENES && chosen.every((c) => Math.abs(c.year - entry.year) >= 7)) chosen.push(entry);
  }
  return chosen.sort((a, b) => a.year - b.year);
}

function wrap(pen, text, width) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (pen.measureText(longer).width > width && lines.at(-1)) lines.push(word); else lines[lines.length - 1] = longer;
  }
  return lines;
}

export class Film {
  /** @param {{map, seeds, mapNumber, film, rows, entries, over}} war everything the page recorded */
  constructor(canvas, war) {
    this.canvas = canvas;
    this.war = war;
    const tall = innerHeight > innerWidth;
    [this.width, this.height] = tall ? [720, 1280] : [1280, 720];
    canvas.width = this.width;
    canvas.height = this.height;
    this.pen = canvas.getContext('2d');
    this.mapHeight = this.height - (tall ? 330 : 170);
    this.view = new MapView(document.createElement('canvas'), document.createElement('canvas'), [this.width, this.mapHeight]);
    this.view.setMap(war.map);
    this.scenes = chooseScenes(war.entries);
    this.length = TITLE + this.scenes.length * SCENE + ENDING;
    this.shown = -1;
  }

  /** Draw the film as it looks at `time` seconds. */
  draw(time) {
    const { pen, width, height } = this;
    pen.fillStyle = rgb(COLOURS.sea);
    pen.fillRect(0, 0, width, height);
    if (time < TITLE) return this.title();
    const index = Math.floor((time - TITLE) / SCENE);
    if (index >= this.scenes.length) return this.ending();
    const part = (time - TITLE - index * SCENE) / SCENE;
    this.scene(this.scenes[index], part);
  }

  names(y, size) {
    const { pen, width, war } = this;
    // Shrink until every line fits.
    const pieces = war.seeds.flatMap((name, i) => (i ? [['against', null], [name, i]] : [[name, 0]]));
    pen.textAlign = 'center';
    const step = size * 1.02;
    let line = y - (pieces.length - 1) * step / 2;
    for (const [text, side] of pieces) {
      let fit = side === null ? size * 0.42 : size;
      do pen.font = `800 ${fit}px ${FONT}`; while (pen.measureText(text).width > width * 0.9 && (fit -= 4) > 20);
      pen.fillStyle = side === null ? rgb(COLOURS.line) : rgb(COLOURS.sides[side]);
      pen.fillText(text, width / 2, line + fit * 0.35);
      line += step;
    }
  }

  title() { this.names(this.height / 2, Math.min(170, this.height / (this.war.seeds.length * 2.2))); }

  map(year) {
    const { view, war, pen } = this;
    const shot = pictureAt(war.film, year);
    if (this.shown !== year) {
      this.shown = year;
      view.capitals = shot.capitals;
      view.show(shot.bytes, shot.winter);
    }
    view.draw(performance.now(), 0);
    pen.drawImage(view.canvas, 0, 0);
    pen.drawImage(view.overlay, 0, 0);
  }

  scene(entry, part) {
    const { pen, width, height, mapHeight, war } = this;
    const last = war.film.length - 1, end = Math.min(last, entry.at ?? entry.year + 1), begin = Math.max(0, end - YEARS_BEFORE);
    // Reach the moment itself at 70% of the scene, then hold.
    const year = Math.round(begin + (end - begin) * Math.min(1, part / 0.7));
    this.view.spot = part > 0.55 && (entry.tile >= 0 || entry.pairs?.length) ? { tile: entry.tile, pairs: entry.pairs, until: Infinity, still: true } : null;
    this.map(year);
    const top = mapHeight;
    this.chart(0, top, width, 14, year);
    pen.textAlign = 'left';
    pen.fillStyle = rgb(COLOURS.line);
    pen.font = `800 64px ${FONT}`;
    pen.fillText(`Year ${year}`, 36, top + 82);
    const tall = height > width, x = tall ? 36 : 250;
    pen.font = `700 ${tall ? 42 : 38}px ${FONT}`;
    pen.fillStyle = entry.side >= 0 ? rgb(COLOURS.sides[entry.side]) : rgb(COLOURS.line);
    wrap(pen, entry.text, width - x - 36).slice(0, tall ? 5 : 3).forEach((line, i) => pen.fillText(line, x, top + (tall ? 140 : 64) + i * 42));
  }

  /** Land over time, up to one year. */
  chart(x, y, width, height, until) {
    drawLand(this.pen, this.war.rows, x, y, width, height, until);
  }

  ending() {
    const { pen, width, height, war } = this;
    const { over } = war, tall = height > width;
    this.view.spot = null;
    pen.save();
    const scale = tall ? 0.8 : 0.76;
    pen.translate(tall ? width * (1 - scale) / 2 : width * (0.68 - scale / 2), tall ? 270 : 60);
    pen.scale(scale, scale);
    this.map(war.film.length - 1);
    pen.restore();
    const winner = over?.winner, name = winner === 'draw' ? 'Nobody' : war.seeds[winner];
    pen.textAlign = 'left';
    pen.fillStyle = winner === 'draw' ? rgb(COLOURS.line) : rgb(COLOURS.sides[winner]);
    let size = 150;
    const room = tall ? width - 80 : width * 0.36;
    do pen.font = `800 ${size}px ${FONT}`; while (pen.measureText(name).width > room && (size -= 6) > 30);
    pen.fillText(name, 40, tall ? 170 : 210);
    pen.fillStyle = rgb(COLOURS.line);
    pen.font = `700 46px ${FONT}`;
    const family = winner === 'draw' ? null : war.rows.at(-1).topFamily[winner];
    const facts = [`wins in year ${over?.year}`, family && `Largest brain family: ${family.name}`, `${war.seeds.join(' against ')}, map ${war.mapNumber}`].filter(Boolean);
    let line = tall ? 230 : 270;
    if (tall) { pen.fillText(facts[0], 40, line); line = 270 + this.mapHeight * scale + 60; facts.shift(); }
    for (const fact of facts) for (const text of wrap(pen, fact, room)) { pen.fillText(text, 40, line); line += 52; }
    this.chart(0, height - 70, width, 70, war.rows.length - 1);
    pen.textAlign = 'right';
    pen.fillStyle = rgb(COLOURS.line);
    pen.font = `800 40px ${FONT}`;
    pen.fillText('Two Seeds', width - 40, height - 88);
  }

  play(done) {
    this.stop();
    const start = performance.now();
    const frame = (now) => {
      const time = (now - start) / 1000;
      this.draw(Math.min(time, this.length - 0.01));
      if (time < this.length) this.request = requestAnimationFrame(frame); else done?.();
    };
    this.request = requestAnimationFrame(frame);
  }

  stop() { cancelAnimationFrame(this.request); }

  static videoType() {
    return globalThis.MediaRecorder ? ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)) : undefined;
  }

  /** Plays the film once while recording it. Resolves to a video file. */
  record() {
    const type = Film.videoType();
    return new Promise((resolve, reject) => {
      const recorder = new MediaRecorder(this.canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 6e6 });
      const parts = [];
      recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      recorder.onerror = () => reject(new Error('recording failed'));
      recorder.onstop = () => resolve(new Blob(parts, { type: type.split(';')[0] }));
      recorder.start(1000);
      this.play(() => recorder.stop());
      this.cancel = () => { if (recorder.state !== 'inactive') { recorder.onstop = () => reject(new Error('stopped')); recorder.stop(); } };
    });
  }

  picture() {
    this.draw(this.length - 0.01);
    return new Promise((resolve) => { this.canvas.toBlob(resolve, 'image/png'); });
  }

  close() {
    this.stop();
    this.cancel?.();
    this.view.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** The picture for a year. Very long wars keep only some years, so use the nearest one before. */
export function pictureAt(film, year) {
  let i = Math.max(0, Math.min(film.length - 1, year));
  while (!film[i]) i--;
  return film[i];
}

/** Everybody's share of the land, year by year, stacked; wild land stays paper. */
export function drawLand(pen, rows, x, y, width, height, until = rows.length - 1) {
  const last = Math.max(1, rows.length - 1), end = Math.min(until, rows.length - 1);
  const at = (i) => x + i / last * width;
  const total = rows[0].land.reduce((a, b) => a + b, rows[0].wild);
  pen.fillStyle = rgb(COLOURS.paper);
  pen.fillRect(x, y, width, height);
  // First side from the top, last side from the bottom, others between, wild in the gap.
  const sides = rows[0].land.length;
  const edges = (row) => {
    const parts = [];
    let up = 0;
    for (let s = 0; s < sides; s++) {
      if (s === sides - 1) parts.push([1 - row.land[s] / total, 1]);
      else { parts.push([up, up + row.land[s] / total]); up += row.land[s] / total; }
    }
    return parts;
  };
  // No need for more points than there are pixels.
  const step = Math.max(1, Math.floor(rows.length / width));
  const picks = [];
  for (let i = 0; i < end; i += step) picks.push(i);
  picks.push(end);
  const all = picks.map((i) => edges(rows[i]));
  for (let s = 0; s < sides; s++) {
    pen.fillStyle = rgb(COLOURS.sides[s]);
    pen.beginPath();
    all.forEach((e, i) => pen.lineTo(at(picks[i]), y + e[s][0] * height));
    if (end === 0) pen.lineTo(x + 2, y + all[0][s][0] * height);
    for (let i = all.length - 1; i >= 0; i--) pen.lineTo(at(picks[i]), y + all[i][s][1] * height);
    pen.fill();
  }
}

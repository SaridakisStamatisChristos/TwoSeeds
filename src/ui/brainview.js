/** Draws one tile's network: what it sees, how it thinks, what it decides. */
import { INPUTS, OUTPUTS, IN, OUT_START, MAX_HIDDEN, GENES, think } from '../engine/brain.js';

const SVG = 'http://www.w3.org/2000/svg';
const node = (name, attributes, text) => {
  const el = document.createElementNS(SVG, name);
  for (const k in attributes) el.setAttribute(k, attributes[k]);
  if (text !== undefined) el.textContent = text;
  return el;
};

/** Which way each direction points on screen; tall screens show the map on its side. */
export function wayName(d, turned) {
  const flat = ['right', 'up and right', 'up and left', 'left', 'down and left', 'down and right'];
  const tall = ['down', 'right and down', 'right and up', 'up', 'left and up', 'left and down'];
  return (turned ? tall : flat)[d];
}

/** The strongest wish over all six looks, by the same rule the war uses. */
export function decide(brain, genes = brain.genes) {
  let best = -1, bestGo = 0;
  const thoughts = brain.looks.map((x) => x && think(genes, 0, brain.hidden, x));
  for (let turn = 0; turn < 6; turn++) {
    const d = brain.side ? (turn + 3) % 6 : turn;
    if (thoughts[d] && thoughts[d].go > bestGo) { best = d; bestGo = thoughts[d].go; }
  }
  if (best >= 0 && Math.min(brain.troops - 1, Math.floor(brain.troops * thoughts[best].share)) <= 0) best = -1;
  return { best, thoughts };
}

export function describe(brain, { best, thoughts }, turned) {
  if (best < 0) return 'It stays where it is.';
  const share = Math.round(thoughts[best].share * 100);
  const enemy = brain.owners[best] !== brain.side;
  return `It ${enemy ? 'attacks' : 'sends help'} ${wayName(best, turned)} with ${share}% of its ${brain.troops} troops.`;
}

/** mode: 'now', 'then' (the ancestor) or 'change' (the difference between them). */
export function drawNetwork(svg, brain, mode, look) {
  const { hidden } = brain;
  const genes = mode === 'then' ? brain.ancestor : mode === 'now' ? brain.genes
    : Float32Array.from({ length: GENES }, (_, g) => brain.genes[g] - brain.ancestor[g]);
  const x = brain.looks[look];
  const active = mode === 'change' || !x ? null : think(genes, 0, hidden, x);

  const width = 360, height = 400, left = 122, middle = 218, right = 286;
  const spread = (i, n) => 14 + (i + 0.5) * (height - 28) / n;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.replaceChildren();

  const links = [];
  for (let h = 0; h < hidden; h++) {
    for (let i = 0; i < IN; i++) links.push([left, spread(i, IN), middle, spread(h, hidden), genes[h * IN + i]]);
    OUTPUTS.forEach((_, o) => links.push([middle, spread(h, hidden), right, spread(o, 3), genes[OUT_START + o * (MAX_HIDDEN + 1) + h]]));
  }
  links.sort((a, b) => Math.abs(a[4]) - Math.abs(b[4]));
  for (const [x1, y1, x2, y2, weight] of links) {
    const size = Math.abs(weight);
    if (size < 0.02) continue;
    svg.append(node('line', {
      x1, y1, x2, y2, class: weight > 0 ? 'push' : 'hold',
      'stroke-width': Math.min(5, 0.3 + size * 1.1).toFixed(2), opacity: Math.min(0.95, 0.12 + size * 0.28).toFixed(2),
    }));
  }
  const dot = (cx, cy, value) => {
    const size = value === null ? 4 : 3.5 + Math.min(1, Math.abs(value)) * 6;
    svg.append(node('circle', { cx, cy, r: size.toFixed(1), class: value === null ? 'cell' : value >= 0 ? 'cell push' : 'cell hold' }));
  };
  INPUTS.forEach((input, i) => {
    const y = spread(i, IN);
    const label = node('text', { x: left - 14, y: y + 4.5, 'text-anchor': 'end' }, input.name);
    label.append(node('title', {}, input.about));
    svg.append(label);
    dot(left, y, active ? x[i] : null);
  });
  for (let h = 0; h < hidden; h++) dot(middle, spread(h, hidden), active ? active.cells[h] : null);
  OUTPUTS.forEach((name, o) => {
    const y = spread(o, 3);
    const value = active ? [active.go, active.share, active.signal][o] : null;
    dot(right, y, value);
    svg.append(node('text', { x: right + 14, y: y + 4.5 }, name));
    if (active) svg.append(node('text', { x: right + 14, y: y + 23, class: 'value' }, o === 1 ? `${Math.round(value * 100)}%` : value.toFixed(2)));
  });
}

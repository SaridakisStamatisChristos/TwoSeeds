import test from 'node:test';
import assert from 'node:assert/strict';
import { War, HOLD, ATTACK, HELP } from '../src/engine/war.js';
import { createMap, SEA } from '../src/engine/map.js';
import { think, mutateBrain, founderBrain, traitsFromSeed, GENES } from '../src/engine/brain.js';
import { hashText } from '../src/engine/random.js';
import { Chronicle, logAsText } from '../src/engine/chronicle.js';
import { GOLDEN } from './golden.js';
import { LearningTests } from '../src/engine/arena.js';

const run = (setup, days) => { const war = new War(setup); for (let i = 0; i < days; i++) war.step(); return war; };

test('the same seeds always give exactly the same war', () => {
  const a = run({ seeds: ['Athens', 'Sparta'] }, 400), b = run({ seeds: ['Athens', 'Sparta'] }, 400);
  assert.equal(a.fingerprint(), b.fingerprint());
  // Known result. If you change the rules on purpose, update tests/golden.js.
  assert.equal(a.fingerprint(), GOLDEN.fingerprint);
});

test('seeds ignore case and outer spaces, and different maps give different wars', () => {
  assert.equal(run({ seeds: [' ATHENS ', 'sparta'] }, 60).fingerprint(), run({ seeds: ['Athens', 'Sparta'] }, 60).fingerprint());
  assert.notEqual(run({ seeds: ['Athens', 'Sparta'], mapNumber: 2 }, 60).fingerprint(), run({ seeds: ['Athens', 'Sparta'] }, 60).fingerprint());
});

test('swapping the seeds gives the same war turned by half a turn', () => {
  const a = run({ seeds: ['Fire', 'Ice'] }, 700), b = run({ seeds: ['Ice', 'Fire'] }, 700);
  const last = a.map.count - 1;
  assert.deepEqual(a.land, [...b.land].reverse());
  for (const t of a.map.tiles) {
    assert.equal(a.owner[t], 1 - b.owner[last - t]);
    assert.equal(a.troops[t], b.troops[last - t]);
    for (let g = 0; g < GENES; g++) assert.equal(a.genes[t * GENES + g], b.genes[(last - t) * GENES + g]);
  }
  assert.deepEqual(a.map.names.toSorted(), b.map.names.toSorted());
});

test('every map is one connected landmass and identical from both ends', () => {
  for (let n = 1; n <= 40; n++) {
    const map = createMap(84, 56, [hashText('a'), hashText('b')], n);
    assert.ok(map.tiles.length > map.count * 0.68);
    assert.ok(map.cities.length >= 4);
    assert.equal(new Set(map.names).size, map.names.length);
    for (let t = 0; t < map.count; t++) assert.equal(map.terrain[t], map.terrain[map.count - 1 - t]);
    const seen = new Set([map.tiles[0]]), queue = [map.tiles[0]];
    for (const t of queue) for (let d = 0; d < 6; d++) {
      const next = map.near[t * 6 + d];
      if (next < 0) continue;
      assert.equal(map.near[next * 6 + (d + 3) % 6], t);
      if (map.terrain[next] !== SEA && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
    assert.equal(seen.size, map.tiles.length);
  }
});

test('the fast brain in the war agrees with the readable one', () => {
  const war = run({ seeds: ['Tea', 'Coffee'] }, 120);
  const plan = [...war.map.tiles].map((t) => {
    const side = war.owner[t], looks = war.looks(t);
    let best = -1, go = 0, share = 0, voice = 0, count = 0;
    for (let turn = 0; turn < 6; turn++) {
      const d = side ? (turn + 3) % 6 : turn;
      if (!looks[d]) continue;
      const thought = think(war.genes, t * GENES, war.traits[side].hidden, looks[d]);
      voice += thought.signal; count++;
      if (thought.go > go) ({ go, share } = thought), best = d;
    }
    const force = best < 0 ? 0 : Math.min(war.troops[t] - 1, Math.floor(war.troops[t] * share));
    return { t, order: force > 0 ? best : -1, force: Math.max(0, force), signal: Math.fround(count ? voice / count : 0) };
  });
  war.decide();
  for (const p of plan) {
    assert.equal(war.order[p.t], p.order);
    assert.equal(war.sent[p.t], p.force);
    assert.ok(Math.abs(war.signal[p.t] - p.signal) < 1e-6);
  }
});

test('a long war never reaches an impossible state', () => {
  for (const seeds of [['1', '2'], ['Αθήνα', 'Σπάρτη'], ['same', 'same'], ['🌱', '🌵']]) {
    const war = new War({ seeds });
    for (let i = 0; i < 600 && war.step(); i++) {
      if (i % 50) continue;
      assert.equal(war.land[0] + war.land[1], war.map.tiles.length);
      for (const t of war.map.tiles) {
        assert.ok(war.owner[t] === 0 || war.owner[t] === 1);
        assert.ok(war.troops[t] >= 1 && war.troops[t] <= 400);
        assert.ok([HOLD, ATTACK, HELP].includes(war.action[t]));
        assert.equal(war.families[war.family[t]].side, war.owner[t]);
      }
      for (const side of [0, 1]) if (war.winner === null) assert.equal(war.owner[war.capitals[side]], side);
    }
    assert.ok(war.genes.every(Number.isFinite));
  }
});

test('mutation changes only links the seed wired', () => {
  const seed = hashText('Rome'), traits = traitsFromSeed(seed);
  const before = founderBrain(seed, traits, 0), after = before.slice();
  for (let i = 0; i < 200; i++) mutateBrain(after, 0, traits, i);
  let changed = 0;
  for (let g = 0; g < GENES; g++) if (after[g] !== before[g]) { changed++; assert.equal(traits.wired[g], 1); }
  assert.ok(changed > traits.links * 0.9);
});

test('evolution works: year 100 brains beat their year 0 ancestors', () => {
  const war = new War({ seeds: ['Athens', 'Sparta'] }), tests = new LearningTests(war);
  let wins = 0, duels = 0;
  while (war.year < 100 && war.step()) {
    for (const job of tests.due()) {
      if (job.year !== 100) continue;
      const { results } = LearningTests.run(job);
      wins += results[0].wins; duels += results[0].duels;
    }
  }
  assert.equal(duels, 40);
  assert.ok(wins >= 34, `${wins} of ${duels}`);
});

test('the log matches the war and watching does not change it', () => {
  const plain = run({ seeds: ['Rome', 'Carthage'] }, 500);
  const war = new War({ seeds: ['Rome', 'Carthage'] }), log = new Chronicle(war);
  for (let i = 0; i < 500 && war.step(); i++) log.watch();
  assert.equal(war.fingerprint(), plain.fingerprint());
  assert.ok(log.entries.every((e, i) => i === 0 || e.year >= log.entries[i - 1].year));
  assert.ok(log.entries.every((e) => !/NaN|undefined|null|Infinity/.test(e.text)));
  assert.deepEqual(log.years.at(-1).land, war.land);
  assert.match(logAsText(war.seeds, 1, log.entries, log.years), /^Two Seeds: Rome against Carthage, map 1\n/);
});

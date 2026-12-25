import test from 'node:test';
import assert from 'node:assert/strict';
import { War, HOLD, ATTACK, HELP, WILD } from '../src/engine/war.js';
import { createMap, SIZES, SEA } from '../src/engine/map.js';
import { think, growBrain, grownCells, CELL_GENES, MAX_GROWN, mutateBrain, founderBrain, traitsFromSeed, GENES, OUTPUTS, INPUTS } from '../src/engine/brain.js';
import { hashText } from '../src/engine/random.js';
import { Chronicle, logAsText } from '../src/engine/chronicle.js';
import { whyNot } from '../src/engine/moves.js';
import { packWar, unpackWar, packChampion, unpackChampion, roundGenes, dailyWar } from '../src/engine/challenge.js';
import { TacticsWatch, TACTICS, examine, summarise, emptyTally, proveTactic } from '../src/engine/tactics.js';
import { sampleBrains } from '../src/engine/arena.js';
import { GOLDEN } from './golden.js';
import { LearningTests } from '../src/engine/arena.js';

const run = (setup, days) => { const war = new War(setup); for (let i = 0; i < days; i++) war.step(); return war; };
const DUEL = { seeds: ['Athens', 'Sparta'] };

test('the same seeds always give exactly the same war', () => {
  const a = run(DUEL, GOLDEN.days), b = run(DUEL, GOLDEN.days);
  assert.equal(a.fingerprint(), b.fingerprint());
  // Known result. If you change the rules on purpose, update tests/golden.js.
  assert.equal(a.fingerprint(), GOLDEN.fingerprint);
});

test('seeds ignore case and outer spaces, and different maps give different wars', () => {
  assert.equal(run({ seeds: [' ATHENS ', 'sparta'] }, 60).fingerprint(), run(DUEL, 60).fingerprint());
  assert.notEqual(run({ ...DUEL, mapNumber: 2 }, 60).fingerprint(), run(DUEL, 60).fingerprint());
});

test('changing seats gives the same war turned or mirrored, for 2, 3 and 4 sides', () => {
  // seats[i] = which seat of the second war holds the first war's side i
  const cases = [
    [['Fire', 'Ice'], [1, 0], 700],
    [['Fire', 'Ice', 'Wind'], [1, 2, 0], 500],
    [['w', 'x', 'y', 'z'], [3, 2, 1, 0], 500],
  ];
  for (const [seeds, seats, days] of cases) {
    const moved = [];
    seeds.forEach((s, i) => { moved[seats[i]] = s; });
    const leaders = seeds.map(() => 'adviser');
    const a = run({ seeds, leaders }, days), b = run({ seeds: moved, leaders }, days);
    const image = a.map.images[seats[0]];
    assert.deepEqual(a.land, seats.map((s) => b.land[s]));
    for (const t of a.map.tiles) {
      const u = image[t];
      assert.equal(a.owner[t] < 0 ? WILD : seats[a.owner[t]], b.owner[u]);
      assert.equal(a.troops[t], b.troops[u]);
      assert.equal(a.role[t], b.role[u]);
      if (a.owner[t] >= 0) assert.deepEqual(a.brainAt(t), b.brainAt(u));
    }
    assert.deepEqual(a.map.names.toSorted(), b.map.names.toSorted());
  }
});

test('every map is one connected landmass and the same from every homeland', () => {
  for (const sides of [2, 3, 4]) {
    for (let n = 1; n <= 25; n++) {
      const map = createMap(...SIZES[sides], ['a', 'b', 'c', 'd'].slice(0, sides).map(hashText), n);
      assert.ok(map.tiles.length > 3300);
      assert.ok(map.cities.length >= sides * 2);
      assert.equal(new Set(map.names).size, map.names.length);
      const seen = new Set([map.tiles[0]]);
      for (const t of seen) for (let d = 0; d < 6; d++) {
        const next = map.near[t * 6 + d];
        if (next < 0) continue;
        assert.equal(map.near[next * 6 + (d + 3) % 6], t);
        if (map.terrain[next] !== SEA) seen.add(next);
      }
      assert.equal(seen.size, map.tiles.length);
      for (const t of map.tiles) for (let s = 0; s < sides; s++) {
        assert.equal(map.terrain[map.images[s][t]], map.terrain[t]);
        assert.equal(map.homeCost[map.images[s][t]], map.homeCost[t]);
      }
    }
  }
});

test('the fast brain in the war agrees with the readable one', () => {
  const war = run({ seeds: ['Tea', 'Coffee', 'Milk'] }, 120);
  const plan = [...war.map.tiles].filter((t) => war.owner[t] >= 0).map((t) => {
    const side = war.owner[t];
    const thought = think(war.brainAt(t), war.traits[side].hidden, war.looks(t));
    let best = -1, go = 0, share = 0;
    for (const d of war.map.compass[side]) if (thought.wishes[d] && thought.wishes[d].go > go) ({ go, share } = thought.wishes[d]), best = d;
    const force = best < 0 ? 0 : Math.min(war.troops[t] - 1, Math.floor(war.troops[t] * share));
    return { t, order: force > 0 ? best : -1, force: Math.max(0, force), signal: thought.signal, role: thought.role, before: war.role[t] };
  });
  war.decide();
  let changed = 0;
  for (const p of plan) {
    assert.equal(war.order[p.t], p.order);
    assert.equal(war.sent[p.t], p.force);
    assert.ok(Math.abs(war.signal[p.t] - p.signal) < 1e-6);
    if (war.role[p.t] !== p.before) { changed++; assert.equal(war.role[p.t], p.role); }
  }
  assert.ok(changed > 0);
});

test('a long war never reaches an impossible state', () => {
  for (const seeds of [['1', '2'], ['Αθήνα', 'Σπάρτη', 'Κόρινθος'], ['same', 'same', 'same', 'same'], ['🌱', '🌵']]) {
    const war = new War({ seeds, leaders: seeds.map(() => 'adviser') });
    for (let i = 0; i < 900 && war.step(); i++) {
      if (i % 50) continue;
      let wild = 0;
      for (const t of war.map.tiles) {
        if (war.owner[t] < 0) { wild++; continue; }
        assert.ok(war.owner[t] < seeds.length && war.alive[war.owner[t]]);
        assert.ok(war.troops[t] >= 1 && war.troops[t] <= 400);
        assert.ok([HOLD, ATTACK, HELP].includes(war.action[t]));
        assert.equal(war.families[war.family[t]].side, war.owner[t]);
      }
      assert.equal(war.land.reduce((a, b) => a + b, wild), war.map.tiles.length);
      war.alive.forEach((alive, side) => assert.ok(alive ? war.owner[war.capitals[side]] === side : war.land[side] === 0));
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
  assert.equal(INPUTS.length * 12 + 13 * OUTPUTS.length, GENES);
});

test('evolution works: year 100 brains beat their year 0 ancestors', () => {
  const war = new War({ seeds: ['sun', 'moon'] }), tests = new LearningTests(war);
  let wins = 0, duels = 0;
  while (war.year < 101 && war.step()) {
    for (const job of tests.due()) {
      if (job.year !== 100) continue;
      const { results } = LearningTests.run(job);
      wins += results[0].wins; duels += results[0].duels;
    }
  }
  assert.equal(duels, 40);
  assert.ok(wins >= 34, `${wins} of ${duels}`);
});

test('every kind of event happens, and only a rebellion picks a side', () => {
  const seen = new Set();
  for (const seeds of [['1', '2'], ['Troy', 'Mycenae'], ['Fire', 'Ice', 'Wind']]) {
    const war = new War({ seeds, camps: false });
    while (war.year < 130 && war.step()) {
      if (!war.happened) continue;
      seen.add(war.happened.kind);
      assert.equal(war.happened.side >= 0, war.happened.kind === 'rebellion');
    }
  }
  assert.deepEqual([...seen].sort(), ['flood', 'plague', 'rebellion', 'winter']);
});

test('a leader gets moves, each move works, and the link replays the whole war', () => {
  const setup = { seeds: ['Troy', 'Mycenae'], leaders: ['player', 'adviser'] };
  const war = new War(setup);
  assert.match(whyNot(war, 0, 'fort', war.capitals[0]), /no moves/);
  const kinds = ['fort', 'supplies', 'bless', 'road'];
  let used = 0;
  while (war.year < 100 && war.step()) {
    if (!war.bank[0]) continue;
    const kind = kinds[used % 4];
    assert.notEqual(whyNot(war, 0, kind, war.map.tiles.find((t) => war.owner[t] !== 0)), '');
    const tile = [...war.map.tiles].reverse().find((t) => whyNot(war, 0, kind, t) === '');
    const before = war.troops[tile];
    assert.ok(war.move(0, kind, tile));
    if (kind === 'fort') assert.equal(war.fort[tile], 1);
    if (kind === 'supplies') assert.ok(war.troops[tile] > before);
    if (kind === 'road') assert.equal(war.road[tile], 1);
    used++;
  }
  assert.equal(used, 5); // years 5, 25, 45, 65 and 85
  const link = unpackWar(packWar({ seeds: setup.seeds, mapNumber: 1, lead: 0, moves: war.moveLog }));
  assert.equal(link.moves.length, 5);
  const again = new War({ seeds: link.seeds, leaders: ['player', 'adviser'], moves: link.moves });
  while (again.day < war.day) again.step();
  assert.equal(again.fingerprint(), war.fingerprint());
  assert.notEqual(war.fingerprint(), run({ seeds: setup.seeds }, war.day).fingerprint());
});

test('the length only matters at the end, and it travels in the link', () => {
  const seeds = ['north', 'south'];
  assert.equal(run({ seeds, years: 0 }, 500).fingerprint(), run({ seeds }, 500).fingerprint());

  const long = new War({ seeds, years: 0, camps: false }), log = new Chronicle(long);
  while (long.year < 302 && long.step()) log.watch();
  assert.equal(long.winner, null); // a normal war would have stopped by now
  assert.ok(log.entries.some((e) => /Three centuries/.test(e.text)));

  // Ending it by hand is part of the war, so the link ends it on the same day.
  const war = run({ seeds, years: 0 }, 400), notes = new Chronicle(war);
  war.endSoon(); war.step(); notes.watch();
  assert.equal(war.reason, 'ended');
  assert.match(notes.entries.at(-1).text, /called off/);
  const link = unpackWar(packWar({ seeds, mapNumber: 1, years: 0, endDay: war.day }));
  assert.deepEqual([link.years, link.endDay], [0, war.day]);
  const again = new War(link);
  while (again.step());
  assert.equal(again.fingerprint(), war.fingerprint());
  assert.equal(unpackWar('s=a&s=b&years=1000').years, 1000);
  assert.equal(unpackWar('s=a&s=b&years=77&end=5').years, 300);
});

test('a 1,000-year war has no siege guns, and is the same as a normal war until they arrive', () => {
  const setup = { seeds: ['north', 'south'], camps: false };
  const normal = new War(setup), natural = new War({ ...setup, years: 1000 });
  while (normal.year < 90) { normal.step(); natural.step(); }
  assert.equal(normal.fingerprint(), natural.fingerprint());
  while (normal.year < 95) { normal.step(); natural.step(); }
  assert.notEqual(normal.fingerprint(), natural.fingerprint());
});

test('a dividing cell changes nothing at first, and brains stay within their limits', () => {
  const seed = hashText('Rome'), { hidden } = traitsFromSeed(seed);
  const war = run({ seeds: ['Rome', 'Carthage'] }, 50);
  const looks = war.looks(war.map.tiles.find((t) => war.owner[t] === 0));
  const room = new Float32Array(GENES + MAX_GROWN * CELL_GENES);
  room.set(founderBrain(seed, traitsFromSeed(seed), 0));
  let grown = 0, births = 0, deaths = 0;
  for (let i = 0; i < 6000; i++) {
    const before = think(room.slice(0, GENES + grown * CELL_GENES), hidden, looks);
    const next = growBrain(room, 0, hidden, grown, i);
    if (next > grown) {
      births++;
      const after = think(room.slice(0, GENES + next * CELL_GENES), hidden, looks);
      before.wishes.forEach((w, d) => { if (w) assert.ok(Math.abs(w.go - after.wishes[d].go) < 1e-4); });
      assert.equal(before.role, after.role);
    } else if (next < grown) deaths++;
    grown = next;
    assert.ok(grown >= 0 && grown <= MAX_GROWN);
    assert.ok(room.subarray(GENES + grown * CELL_GENES).every((g) => g === 0));
  }
  assert.ok(births > 20 && deaths > 5);
});

test('brains grow, and grown brains replay, stay fair, agree with the readable brain and travel in links', () => {
  const a = run({ seeds: ['iron', 'silk'], years: 1000 }, 1200), b = run({ seeds: ['silk', 'iron'], years: 1000 }, 1200);
  const image = a.map.images[1];
  let cells = 0;
  for (const t of a.map.tiles) {
    assert.equal(a.owner[t] < 0 ? WILD : 1 - a.owner[t], b.owner[image[t]]);
    assert.deepEqual(a.brainAt(t), b.brainAt(image[t]));
    cells += a.grown[t];
  }
  assert.ok(cells > a.map.tiles.length * 0.2, `${cells} cells`);
  const plan = [...a.map.tiles].filter((t) => a.owner[t] >= 0).map((t) => ({ t, ...think(a.brainAt(t), a.traits[a.owner[t]].hidden, a.looks(t)) }));
  a.decide();
  for (const p of plan) assert.ok(Math.abs(a.signal[p.t] - p.signal) < 1e-6);

  const grown = a.brainAt([...a.map.tiles].sort((x, y) => a.grown[y] - a.grown[x])[0]);
  assert.ok(grownCells(grown) > 0);
  const champion = { name: 'Ferrum', seed: 'iron', genes: roundGenes(grown) };
  assert.deepEqual(unpackChampion(packChampion(champion)), champion);
  // It starts a new war with the cells it grew.
  const war = new War({ seeds: ['Ferrum', 'moon'], champions: [champion, null] });
  assert.ok(war.map.tiles.every((t) => war.owner[t] < 0 || war.grown[t] === (war.owner[t] ? 0 : grownCells(grown))));
});

test('a champion survives a trip through a link and beats a fresh seed', () => {
  const war = run({ seeds: ['sun', 'moon'] }, 900);
  const champion = { name: 'Helios', seed: 'sun', genes: roundGenes(war.champion(0)) };
  const copy = unpackChampion(`https://example.com/#${packChampion(champion)}`);
  assert.deepEqual(copy, champion);
  const setup = { seeds: ['Helios', 'moon'], mapNumber: 3, champions: [{ seed: copy.seed, genes: copy.genes }, null] };
  const link = unpackWar(packWar(setup));
  assert.deepEqual(link.champions[0].genes, champion.genes);
  const a = run(setup, 300), b = run(link, 300);
  assert.equal(a.fingerprint(), b.fingerprint());
  // A head start, not a guaranteed win: compare the land over several maps and rivals.
  let ours = 0, theirs = 0;
  for (const [rival, mapNumber] of [['Zed', 3], ['Kite', 4], ['Omen', 5], ['Lark', 6]]) {
    const { land } = run({ ...setup, seeds: ['Helios', rival], mapNumber }, 400);
    ours += land[0]; theirs += land[1];
  }
  assert.ok(ours > theirs * 1.1, `${ours} to ${theirs}`);
});

test('broken links are refused or cleaned, never trusted', () => {
  assert.equal(unpackWar(''), null);
  assert.equal(unpackWar('s=only'), null);
  assert.equal(unpackChampion('champion=x&seed=y&genes=AAAA'), null);
  assert.equal(unpackChampion('hello'), null);
  const odd = unpackWar(`s=a&s=${'b'.repeat(500)}&map=-9&lead=7&moves=zz&c0=!!`);
  assert.deepEqual([odd.seeds[1].length, odd.mapNumber, odd.lead, odd.moves.length, odd.champions[0]], [24, 1, -1, 0, null]);
  assert.deepEqual(unpackWar('a=Athens&b=Sparta&map=7').seeds, ['Athens', 'Sparta']);
  const wild = new War({ seeds: ['a', 'b'], leaders: ['player'], moves: [{ day: 60, side: 0, kind: 'fort', tile: 46655 }] });
  for (let i = 0; i < 80; i++) wild.step();
  assert.equal(wild.moveLog.length, 0);
});

test('the daily war is the same all day and changes the next', () => {
  const morning = dailyWar(new Date('2026-12-24T00:00:01Z')), night = dailyWar(new Date('2026-12-24T23:59:59Z'));
  assert.deepEqual(morning, night);
  assert.equal(morning.label, '2026-12-24');
  assert.notDeepEqual(morning, dailyWar(new Date('2026-12-25T00:00:01Z')));
});

test('the log matches the war and watching does not change it', () => {
  for (const seeds of [['Rome', 'Carthage'], ['a', 'b', 'c'], ['w', 'x', 'y', 'z']]) {
    const leaders = seeds.map(() => 'adviser');
    const plain = run({ seeds, leaders }, 700);
    const war = new War({ seeds, leaders }), log = new Chronicle(war);
    for (let i = 0; i < 700 && war.step(); i++) log.watch();
    assert.equal(war.fingerprint(), plain.fingerprint());
    assert.ok(log.entries.every((e, i) => i === 0 || e.year >= log.entries[i - 1].year));
    assert.ok(log.entries.every((e) => e.text && !/NaN|undefined|null|Infinity|\{/.test(e.text)));
    assert.deepEqual(log.years.at(-1).land, war.land);
    assert.match(logAsText(war.seeds, 1, log.entries, log.years), /^Two Seeds: .+ against .+, map 1\n/);
  }
});

test('each tactic question gives the right answer in a situation made by hand', () => {
  const ask = (id, looks, answer) => TACTICS.find((t) => t.id === id).ask(looks, answer);
  const tile = (changes) => { const x = new Array(INPUTS.length).fill(0); x[0] = 1; x[1] = 0.5; for (const k in changes) x[k] = changes[k]; return x; };
  // Two rivals (6 = rival): direction 0 is weak but well fed, direction 1 is strong, starving and surrounded.
  const front = [tile({ 6: 1, 9: 0.2, 10: 0.4, 12: 0.9, 14: 0.2 }), tile({ 6: 1, 9: 0.9, 10: -0.3, 12: 0.1, 14: 0.8 }), null, tile({ 8: 0.3, 13: -1 }), null, null];
  assert.equal(ask('weak', front, { best: 0 }).yes, true);
  assert.equal(ask('weak', front, { best: 1 }).yes, false);
  assert.equal(ask('hungry', front, { best: 1 }).yes, true);
  assert.equal(ask('pocket', front, { best: 1 }).yes, true);
  assert.equal(ask('odds', front, { best: 0 }).yes, true);
  assert.equal(ask('stay', front, { best: 3 }).yes, false);
  assert.equal(ask('weak', front, { best: 3 }), null, 'helping a friend says nothing about choosing a target');
  assert.equal(ask('weak', [front[0], front[0], null, null, null, null], { best: 0 }), null, 'equal targets are no choice');
  const inland = [tile({ 8: 0.9, 13: 1 }), tile({ 8: 0.1, 13: 0 }), null, null, null, null];
  assert.equal(ask('feed', inland, { best: 0 }).yes, true);
  assert.equal(ask('feed', inland, { best: 0 }).luck, 0.5);
  assert.equal(ask('rescue', inland, { best: 1 }).yes, true);
});

test('looking for tactics never changes the war, and does not depend on the seat', () => {
  const plain = run({ seeds: ['north', 'south'] }, 300);
  const war = new War({ seeds: ['north', 'south'] }), watch = new TacticsWatch(war);
  let reports = 0;
  while (war.day < 300) { war.step(); if (watch.watch()) reports++; }
  assert.equal(war.fingerprint(), plain.fingerprint());
  assert.equal(reports, 1); // year 25
  const swapped = run({ seeds: ['south', 'north'] }, 300);
  const rates = (w, side) => { const tally = emptyTally(); examine(w, side, tally); return summarise(tally).map(({ now, then, cases }) => [now.toFixed(9), then.toFixed(9), cases]); };
  assert.deepEqual(rates(war, 0), rates(swapped, 1));
});

test('Carthage really learns to feed the front, and a useless handicap proves nothing', () => {
  const war = new War({ seeds: ['Rome', 'Carthage'] }), watch = new TacticsWatch(war);
  let found = null;
  while (!found && war.year < 80 && war.step()) found = watch.watch()?.jobs.find((job) => job.side === 1 && job.id === 'feed') ?? null;
  assert.equal(found.year, 75);
  assert.ok(found.now - found.then > 0.15);
  const result = TacticsWatch.run(found), log = new Chronicle(war);
  assert.ok(result.wins >= 34);
  assert.match(log.addTactic(result).text, /^Discovery: Carthage has learned to feed the front\./);
  assert.match(log.addTactic({ ...result, wins: 5 }).text, /bad habit/);
  assert.equal(log.addTactic({ ...result, wins: 20 }), null);
  // Forbidding nothing at all must look like luck.
  const { wins } = proveTactic({ brains: sampleBrains(war, 1), traits: war.traits[1], blind: {} });
  assert.ok(wins > 9 && wins < 31, `${wins} of 40`);
});

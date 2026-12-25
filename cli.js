#!/usr/bin/env node
/** Run a whole war in the terminal: node cli.js Athens Sparta [Rome] [Troy] [--map=1] [--years=300|1000|0] [--numbers] [--no-tests] */
import { War, LENGTHS } from './src/engine/war.js';
import { Chronicle, logAsText } from './src/engine/chronicle.js';
import { LearningTests } from './src/engine/arena.js';
import { TacticsWatch } from './src/engine/tactics.js';
import { cleanMap, cleanName } from './src/engine/challenge.js';

const words = process.argv.slice(2);
const flags = words.filter((w) => w.startsWith('--'));
let seeds = words.filter((w) => !w.startsWith('--')).map(cleanName).filter(Boolean).slice(0, 4);
if (seeds.length === 0) seeds = ['Athens', 'Sparta'];
if (seeds.length === 1) { console.error('Give at least two seeds: node cli.js Athens Sparta'); process.exit(1); }

const years = LENGTHS.find((l) => flags.includes(`--years=${l}`)); // 0 = until one side wins
const war = new War({ seeds, years, mapNumber: cleanMap(flags.find((f) => f.startsWith('--map='))?.slice(6)) });
const chronicle = new Chronicle(war);
const tests = flags.includes('--no-tests') ? null : new LearningTests(war);
const tactics = tests && new TacticsWatch(war);
while (war.step()) {
  chronicle.watch();
  for (const job of tests?.due() ?? []) chronicle.addTest(LearningTests.run(job));
  const report = tactics?.watch();
  for (const job of report?.jobs ?? []) chronicle.addTactic(TacticsWatch.run(job));
}
process.stdout.write(logAsText(war.seeds, war.mapNumber, chronicle.entries, flags.includes('--numbers') ? chronicle.years : null));
console.log(`\nFingerprint ${war.fingerprint().toString(16).padStart(8, '0')}`);

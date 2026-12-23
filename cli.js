#!/usr/bin/env node
/** Run a whole war in the terminal: node cli.js Athens Sparta [map number] [--numbers] */
import { War } from './src/engine/war.js';
import { Chronicle, logAsText } from './src/engine/chronicle.js';
import { LearningTests } from './src/engine/arena.js';

const words = process.argv.slice(2).filter((w) => !w.startsWith('--'));
const [a = 'Athens', b = 'Sparta', map = '1'] = words;
const war = new War({ seeds: [a, b], mapNumber: Number(map) || 1 });
const chronicle = new Chronicle(war);
const tests = new LearningTests(war);

while (war.step()) {
  chronicle.watch();
  for (const job of tests.due()) chronicle.addTest(LearningTests.run(job));
}
process.stdout.write(logAsText(war.seeds, war.mapNumber, chronicle.entries, process.argv.includes('--numbers') ? chronicle.years : null));
console.log(`\nFingerprint ${war.fingerprint().toString(16).padStart(8, '0')}`);

/** Runs the learning tests beside the war, so testing never slows it down. */
import { LearningTests } from './engine/arena.js';
import { TacticsWatch } from './engine/tactics.js';

onmessage = ({ data: { round, job } }) => {
  postMessage({ round, asked: job.asked, result: job.kind === 'tactic' ? TacticsWatch.run(job) : LearningTests.run(job) });
};

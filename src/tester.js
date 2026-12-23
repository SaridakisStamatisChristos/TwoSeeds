/** Runs the learning tests beside the war, so testing never slows it down. */
import { LearningTests } from './engine/arena.js';

onmessage = ({ data }) => postMessage({ round: data.round, result: LearningTests.run(data.job) });

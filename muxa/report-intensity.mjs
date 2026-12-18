import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MOOD_LABELS, projectReaction } from '../src/lib/narrator-mode.ts';

const trials = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const scenes = new Map();
for (const trial of trials) {
  const key = [trial.reward, trial.warning].join('/');
  if (!scenes.has(key)) scenes.set(key, []);
  scenes.get(key).push(trial);
  assert.deepEqual(trial.readings.map(r => r.size), [32, 64, 128]);
  for (const [i, reading] of trial.readings.entries()) {
    for (const field of ['rewardCount', 'warningCount']) {
      assert.ok(reading[field] >= (trial.readings[i - 1]?.[field] ?? 0));
      assert.ok(reading[field] <= reading.size);
    }
    // Independent first turns, so there is no previous tension.
    reading.reaction = projectReaction(reading, undefined, reading.size);
  }
}
assert.equal(scenes.size, 18);
for (const rows of scenes.values()) {
  assert.deepEqual(rows.map(t => t.seed), [101, 103, 107, 109, 113]);
}

const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
for (const [i, { size }] of trials[0].readings.entries()) {
  console.log('Readout size', size);
  for (const [scene, rows] of scenes) {
    const readings = rows.map(t => t.readings[i]);
    const percent = key => mean(readings.map(r => 100 * r.reaction[key])).toFixed(1);
    const actions = ['approach', 'withdraw', 'wait'].map(a => readings.filter(r => r.action === a).length);
    const moods = {};
    for (const { reaction } of readings) {
      const label = MOOD_LABELS[reaction.mood];
      moods[label] = (moods[label] ?? 0) + 1;
    }
    console.log(scene, mean(rows.map(t => t.active)), percent('interest'), percent('anxiety'),
      actions.join('/'), moods);
  }
  console.log('Changed actions', trials.filter(t => t.readings[i].action !== t.readings[0].action).length);
}

// Counterfactual only: require 30% recruitment for a directional action.
// Keep the game's tie-break and evaluate only the original 32-neuron pools.
const directional = trials.map(t => t.readings[0]).filter(r => r.action !== 'wait');
const belowThreshold = directional.filter(r => Math.max(r.rewardCount, r.warningCount) < 10);
console.log('Directional actions below 10/32', belowThreshold.length, 'of', directional.length);
console.log('Calm among them', belowThreshold.filter(r => r.reaction.mood === 'calm').length);

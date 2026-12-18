// Pass one or more trials.json files produced by compare_history.py.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MOOD_LABELS, projectNarratorSnapshot } from '../src/lib/narrator-mode.ts';

const paths = process.argv.slice(2);
assert.ok(paths.length, 'Usage: node muxa/report-moods.mjs <trials.json> ...');
const counts = Object.fromEntries(Object.values(MOOD_LABELS).map(label => [label, 0]));
let stories = 0;
let total = 0;
let afterRelief = 0;

for (const path of paths) {
  for (const trial of JSON.parse(readFileSync(path, 'utf8'))) {
    const { turns } = projectNarratorSnapshot(trial);
    const labels = [];
    for (const [index, turn] of turns.entries()) {
      const { mood } = turn.reaction;
      if (turns[index - 1]?.reaction.mood === 'relief') {
        assert.notEqual(mood, 'relief');
        afterRelief++;
      }
      const label = MOOD_LABELS[mood];
      assert.ok(label);
      labels.push(label);
      counts[label]++;
    }
    console.log(trial.seed, trial.history + trial.cue, labels.join(' → '));
    stories++;
    total += turns.length;
  }
}
console.log({ stories, total, afterRelief, counts });

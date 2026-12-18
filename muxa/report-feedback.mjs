import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectNarratorSnapshot } from '../src/lib/narrator-mode.ts';

const trials = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.deepEqual(trials.map(t => t.seed), [101, 103, 107, 109, 113]);

function checkTension(turns) {
  const projected = projectNarratorSnapshot({ turns });
  assert.deepEqual(projected.turns.map(t => t.reaction.tension), turns.map(t => t.tension));
}

for (const { calm, prefix, branches } of trials) {
  checkTension(calm);
  assert.deepEqual(branches.map(b => b.gain), [0, 0.1, 0.2]);
  const baseline = branches[0].turns;
  assert.equal(calm.at(-1).sourceSha256, baseline[0].sourceSha256);
  for (const { gain, turns } of branches) {
    checkTension([...prefix, ...turns]);
    assert.equal(turns.map(t => t.cue).join(''), 'MMM-R');
    let previous = prefix.at(-1);
    for (const [i, turn] of turns.entries()) {
      assert.equal(turn.warning, i < 3 ? 1 + gain * previous.tension : 0);
      assert.equal(turn.reward, i === 3 ? 0 : 1);
      if (i >= 3) assert.equal(turn.sourceSha256, baseline[i].sourceSha256);
      previous = turn;
    }
  }
}

function summarize(turns) {
  const counts = { approach: 0, wait: 0, withdraw: 0 };
  for (const turn of turns) counts[turn.action]++;
  return counts;
}

console.log('After silence', summarize(trials.map(t => t.calm.at(-1))));
for (const [index, { gain }] of trials[0].branches.entries()) {
  const paths = trials.map(t => t.branches[index].turns);
  const mixed = paths.flatMap(path => path.slice(0, 3));
  const baseline = trials.flatMap(t => t.branches[0].turns.slice(0, 3));
  console.log({
    gain,
    first: summarize(paths.map(path => path[0])),
    mixed: summarize(mixed),
    changed: mixed.filter((turn, i) => turn.action !== baseline[i].action).length,
    silence: summarize(paths.map(path => path[3])),
    reward: summarize(paths.map(path => path[4])),
  });
}

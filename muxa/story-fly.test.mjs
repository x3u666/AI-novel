import assert from 'node:assert/strict';
import test from 'node:test';
import { MOOD_LABELS } from '../src/lib/narrator-mode.ts';
import { createMotion } from '../src/app/you-narrate/fly/motion.ts';

function play(advance, mood, frames) {
  return Array.from({ length: frames }, () => advance(mood, 1 / 60));
}

test('All eight poses keep moving for a minute without reverting or restarting', () => {
  const poses = new Set();
  for (const mood of Object.keys(MOOD_LABELS)) {
    const advance = createMotion(mood);
    const start = advance(mood, 0);
    poses.add(JSON.stringify(start));
    for (let second = 0; second < 61; second++) {
      const frames = play(advance, mood, 60);
      for (const key of ['y', 'feeler', 'rub', 'wing']) {
        assert.ok(new Set(frames.map(p => p[key])).size > 50, mood + ' ' + key);
      }
      const last = frames.at(-1);
      assert.equal(last.smile, start.smile);
      assert.deepEqual(advance(mood, 0), last);
    }
  }
  assert.equal(poses.size, 8);
});

test('Curiosity leans in, fear recoils and lifts wings, doubt tilts and rubs', () => {
  const rest = createMotion('calm')('calm', 0);
  const approach = play(createMotion('calm'), 'curiosity', 120);
  const fear = play(createMotion('calm'), 'fear', 120);
  const doubt = play(createMotion('calm'), 'doubt', 120);
  assert.ok(approach[26].z > approach.at(-1).z && approach.at(-1).z > rest.z);
  assert.ok(fear[26].z < fear.at(-1).z && fear.at(-1).z < rest.z);
  assert.ok(fear.at(-1).wing > rest.wing);
  assert.ok(doubt.at(-1).tilt > 0.2);
  assert.ok(doubt.some(p => p.rub > 0.25) && doubt.some(p => p.rub < -0.25));
});

test('Even an interrupted reaction continues from its current pose', () => {
  const advance = createMotion('excitement');
  for (const mood of Object.keys(MOOD_LABELS)) {
    const interrupted = play(advance, 'panic', 18).at(-1);
    assert.deepEqual(advance(mood, 0), interrupted);
    play(advance, mood, 90);
  }
});

test('Restoring fear starts in the sustained pose and skips the recoil', () => {
  const restored = play(createMotion('fear'), 'fear', 120);
  assert.ok(restored.every(p => Math.abs(p.z + 0.55) < 0.051));
  assert.notDeepEqual(restored[0], restored.at(-1));
});

test('Reduced motion settles immediately, updates on change and resumes without an accent', () => {
  const advance = createMotion('doubt');
  play(advance, 'panic', 20);
  const still = advance('panic', 0, true);
  assert.deepEqual(advance('panic', 1, true), still);
  const relief = advance('relief', 1, true);
  assert.notDeepEqual(relief, still);
  assert.deepEqual(advance('relief', 0.1, true), relief);
  const resumed = play(advance, 'relief', 60);
  assert.notDeepEqual(resumed[0], resumed.at(-1));
  assert.ok(resumed.every(p => Math.abs(p.z - relief.z) < 0.051));
});

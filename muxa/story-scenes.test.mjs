import assert from 'node:assert/strict';
import test from 'node:test';
import { narrateMove, projectNarratorSnapshot } from '../src/lib/narrator-mode.ts';

test('Selected action opens the paragraph once and keeps literal details', () => {
  const action = 'Вера называет код 4827.';
  const effect = 'На пульте загорается лампа.';
  assert.equal(narrateMove(action, effect), action + ' ' + effect);
  assert.equal(narrateMove(action, action + ' ' + effect), action + ' ' + effect);
  assert.equal(narrateMove(action, 'а'.repeat(1200)), action);
  assert.equal(narrateMove('Вера прислушивается'), 'Вера прислушивается.');
});

const reward = { reward: 1, warning: 0, action: 'approach', rewardCount: 30, warningCount: 0 };
const danger = { reward: 0, warning: 1, action: 'withdraw', rewardCount: 0, warningCount: 28 };
const conflict = { ...reward, warning: 1, warningCount: 26 };
const silence = { reward: 0, warning: 0, action: 'wait', rewardCount: 0, warningCount: 0 };
const escape = { ...danger, exitOpen: 1, escaped: true };

test('Reaction follows measured activity even when the stimulus has stopped', () => {
  const { turns } = projectNarratorSnapshot({ turns: [conflict, { ...silence, warningCount: 4 }] });
  assert.deepEqual(turns[0].reaction, {
    interest: 30 / 32, anxiety: 26 / 32, conflict: 26 / 32, tension: 13 / 32,
  });
  assert.equal(turns[1].reaction.anxiety, 4 / 32);
  assert.equal(turns[1].reaction.conflict, 0);
  assert.equal(turns[1].action, 'wait');
});

test('Tension builds and decays once per committed free-story turn', () => {
  const plan = { withdraw: 'Вера отступает.', wait: 'Вера слушает.' };
  const turns = [danger, danger, danger, silence, silence].map((turn, i) =>
    ({ ...turn, turnId: String(i), plan }));
  const snapshot = { turns, pendingTurnId: '5' };
  const result = projectNarratorSnapshot(snapshot);
  const levels = result.turns.map(t => t.reaction.tension);
  assert.deepEqual(levels, [0.4375, 0.65625, 0.765625, 0.3828125, 0.19140625]);
  assert.deepEqual(projectNarratorSnapshot(structuredClone(snapshot)), result);
  const fresh = projectNarratorSnapshot({ turns: [silence] });
  assert.equal(fresh.turns[0].reaction.tension, 0);
});

test('Free stories use the chosen contextual action even if prose is unavailable', () => {
  const plan = { memory: 'Вера на маяке.', approach: 'Вера отвечает на сигнал.',
    withdraw: 'Вера закрывает ставни.', wait: 'Вера сверяет частоты.' };
  const turns = [reward, danger, silence].map(turn => ({ ...turn, plan }));
  const result = projectNarratorSnapshot({ turns });
  assert.equal(result.turns[0].reaction.interest, 30 / 32);
  assert.deepEqual(result.turns.map(t => t.sceneText), [plan.approach, plan.withdraw, plan.wait]);
  assert.equal(result.world.relic, 'hidden');
  assert.equal(result.world.ending, null);
});

test('A different reward does not grant the relic, and stored prose survives projection', () => {
  const prose = 'Герой подходит к пьедесталу. В свете факела блестят монеты.';
  const snapshot = { turns: [{ ...reward, revealRelic: 0, prose }, danger, escape] };
  const projected = projectNarratorSnapshot(snapshot);
  assert.equal(projected.turns[0].sceneText, prose);
  assert.equal(projected.world.relic, 'hidden');
  assert.equal(projected.world.ending, 'without-relic');
});

test('A mixed signal can leave the hero waiting at the threshold', () => {
  const { world, turns } = projectNarratorSnapshot({
    turns: [silence, silence, danger, { ...conflict, action: 'wait' }],
  });
  assert.equal(world.position, 'threshold');
  assert.equal(world.relic, 'visible');
  assert.match(turns.at(-1).sceneText, /с порога не двигается/);
});

test('A dangerous approach delays pickup until the alarm stops', () => {
  const { turns } = projectNarratorSnapshot({ turns: [conflict, conflict, reward, danger, escape] });
  assert.equal(turns[0].world.relic, 'visible');
  assert.equal(turns[1].world.relic, 'visible');
  assert.notEqual(turns[0].sceneText, turns[1].sceneText);
  assert.equal(turns[2].world.relic, 'carried');
  assert.doesNotMatch(turns[2].sceneText, /подходит/);
  assert.match(turns[3].sceneText, /реликвию/);
  assert.equal(turns[4].world.ending, 'with-relic');
});

test('Repeated alarm, open exit and delayed retreat replay consistently', () => {
  const snapshot = { turns: [danger, danger, { ...silence, exitOpen: 1 }, { ...danger, escaped: true }] };
  const result = projectNarratorSnapshot(snapshot);
  assert.notEqual(result.turns[0].sceneText, result.turns[1].sceneText);
  assert.equal(result.turns[2].world.ending, null);
  assert.equal(result.turns[2].world.exit, 'open');
  assert.equal(result.world.ending, 'without-relic');
  assert.deepEqual(result, projectNarratorSnapshot(snapshot));
});

test('Original three-turn endings remain reachable', () => {
  for (const [first, ending] of [[reward, 'with-relic'], [silence, 'without-relic']]) {
    const snapshot = { turns: [first, danger, escape] };
    const result = projectNarratorSnapshot(snapshot);
    assert.equal(result.world.ending, ending);
    assert.deepEqual(result.turns.map(t => t.action), snapshot.turns.map(t => t.action));
  }
});

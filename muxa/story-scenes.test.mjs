import assert from 'node:assert/strict';
import test from 'node:test';
import { explainAction, firstSentence, narrateMove, projectNarratorSnapshot, projectReaction } from '../src/lib/narrator-mode.ts';

test('Selected action opens the paragraph once and keeps literal details', () => {
  const action = 'Вера называет код 4827.';
  const effect = 'На пульте загорается лампа.';
  assert.equal(narrateMove(action, effect), action + ' ' + effect);
  assert.equal(narrateMove(action, action + ' ' + effect), action + ' ' + effect);
  assert.equal(narrateMove(action, 'а'.repeat(1200)), action);
  assert.equal(narrateMove('Вера прислушивается'), 'Вера прислушивается.');
});

test('Free prose keeps the whole scene while removing echoes anywhere in the paragraph', () => {
  const action = 'Ваня садится и прячет руки в карманы.';
  const detail = 'Пальцы в карманах ещё дрожат.';
  const reaction = 'Учитель бросает на него успокаивающий взгляд.';
  const extra = 'Ваня замечает, как луч света скользит по его ладоням.';
  const scene = [action, detail, reaction, extra].join(' ');
  assert.equal(narrateMove(action, [detail, reaction, extra].join(' ')), scene);
  assert.equal(narrateMove(action, [action, detail, reaction, detail, action, extra].join('\n')), scene);
  assert.equal(narrateMove(action, ''), action);
});

test('The journal limit keeps the last whole sentence and never splits quoted dialogue', () => {
  const action = 'Вера ждёт.';
  const fits = 'А'.repeat(1200 - action.length - 2) + '.';
  assert.equal(narrateMove(action, fits + ' Кто-то входит.'), action + ' ' + fits);
  const reply = 'Он шепчет: «Слышишь? ' + 'А'.repeat(1200) + '».';
  assert.equal(narrateMove(action, 'За дверью шорох. ' + reply), action + ' За дверью шорох.');
});

test('The prince does not take the same step twice when his move is retold in direct speech', () => {
  const move = 'Принц Евгений отступает на шаг и говорит, что вернётся позже.';
  const echo = 'Принц Евгений отступает на шаг и ровно произносит: «Я вернусь позже».';
  const reply = 'Герундий молча кивает.';
  assert.equal(narrateMove(move, echo + ' ' + reply), move + ' ' + reply);
  assert.equal(narrateMove(move, echo), move);
});

test('A repeated line of dialogue with a new attribution does not hide the answer', () => {
  const move = 'Оля окликает капитана: «Здравствуйте, я за посылкой».';
  const echo = '«Здравствуйте, я за посылкой», — говорит Оля.';
  const reply = 'Капитан оборачивается. «Вы одна?»';
  assert.equal(narrateMove(move, echo + ' ' + reply), move + ' ' + reply);
});

test('A continuation can start with a lowercase fragment or quoted speech', () => {
  assert.equal(narrateMove('Лев ждёт.', '«куда ты?»'), 'Лев ждёт. «Куда ты?»');
  assert.equal(narrateMove('Лев ждёт.', 'взгляд скользит по лодке. «Куда ты?»'),
    'Лев ждёт. Взгляд скользит по лодке. «Куда ты?»');
});

test('Only plan candidates stop after the first sentence, preserving quotes and decimals', () => {
  const action = 'Вера ждёт.';
  for (const reply of ['Он шепчет: «Слышишь? Это я».', '«Подожди!» — просит он.', 'На экране 4.82.']) {
    const text = reply + ' Внезапно раздаётся шорох.';
    assert.equal(firstSentence(text), reply);
    assert.equal(narrateMove(action, text), action + ' ' + text);
  }
});

const reward = { reward: 1, warning: 0, action: 'approach', rewardCount: 30, warningCount: 0 };
const danger = { reward: 0, warning: 1, action: 'withdraw', rewardCount: 0, warningCount: 28 };
const conflict = { ...reward, warning: 1, warningCount: 26 };
const silence = { reward: 0, warning: 0, action: 'wait', rewardCount: 0, warningCount: 0 };
const escape = { ...danger, exitOpen: 1, escaped: true };

test('Activity distinguishes old rules, weak groups, close scores and calibrated reversals', () => {
  assert.match(explainAction(silence), /одинаковое/);
  assert.match(explainAction({ ...silence, rewardCount: 1 }), /3 нейрон/);
  assert.match(explainAction(danger), /группе угрозы/);
  const graded = { ...silence, intensity: { reward: 25, warning: 60 } };
  assert.match(explainAction(graded), /Для выбора/);
  const scores = (reward, warning) => ({ scores: { reward, warning } });
  assert.match(explainAction({ ...graded, warningCount: 9, activity: scores(0, 43) }), /Обе группы/);
  assert.match(explainAction({ ...graded, rewardCount: 15, warningCount: 3, activity: scores(26, 16) }), /не превышает/);
  assert.match(explainAction({ ...graded, rewardCount: 12, warningCount: 9, activity: scores(21, 43) }), /меньше 10/);
  // The actual warning score wins even with fewer active cells than reward.
  assert.match(explainAction({ ...graded, action: 'withdraw', rewardCount: 25, warningCount: 19,
    activity: scores(54.17, 72.94) }), /группе угрозы/);
});

test('Experimental pools use their own denominator and leave the game at 32', () => {
  const normal = projectReaction(danger);
  assert.equal(normal.anxiety, 28 / 32);
  assert.deepEqual(projectReaction({ ...danger, warningCount: 56 }, undefined, 64), normal);
  assert.equal(projectReaction(danger, undefined, 128).anxiety, 28 / 128);
  assert.deepEqual(projectReaction(danger), normal);
});

test('Reaction follows measured activity even when the stimulus has stopped', () => {
  const { turns } = projectNarratorSnapshot({ turns: [conflict, { ...silence, warningCount: 4 }] });
  assert.deepEqual(turns[0].reaction, {
    interest: 30 / 32, anxiety: 26 / 32, conflict: 26 / 32, tension: 13 / 32,
    mood: 'doubt', anxietyDelta: 26 / 32, decisiveness: 4 / 32,
  });
  assert.equal(turns[1].reaction.anxietyDelta, -22 / 32);
  assert.equal(turns[1].reaction.anxiety, 4 / 32);
  assert.equal(turns[1].reaction.conflict, 0);
  assert.equal(turns[1].action, 'wait');
});

function moods(turns) {
  return projectNarratorSnapshot({ turns }).turns.map(t => t.reaction.mood);
}

test('FlyWire readouts from seed 101 reach all eight moods in one story', () => {
  const counts = [[0, 0], [30, 2], [14, 0], [0, 0], [30, 24], [6, 7], [0, 0],
    [0, 26], [0, 28], [0, 30], [0, 3], [0, 0], [0, 0]];
  const turns = counts.map(([rewardCount, warningCount]) => ({ ...silence, rewardCount, warningCount }));
  assert.deepEqual(moods(turns), ['calm', 'excitement', 'curiosity', 'calm', 'doubt',
    'vigilance', 'calm', 'fear', 'fear', 'panic', 'relief', 'calm', 'calm']);
});

test('Fear persists above half activity, with doubt and panic taking priority', () => {
  const mild = { ...danger, warningCount: 17 };
  assert.deepEqual(moods([mild, danger, mild, { ...mild, warningCount: 16 }]),
    ['vigilance', 'fear', 'fear', 'vigilance']);
  assert.deepEqual(moods([danger, conflict, conflict]), ['fear', 'doubt', 'panic']);
});

test('Relief survives retries but ends on the next committed turn, even with residual tension', () => {
  const turns = [danger, danger, danger, { ...silence, warningCount: 8 }];
  const snapshot = { turns, pendingTurnId: 'next' };
  const restored = projectNarratorSnapshot(structuredClone(snapshot));
  assert.equal(restored.turns.at(-1).reaction.mood, 'relief');
  assert.deepEqual(projectNarratorSnapshot(snapshot), restored);
  assert.equal(moods([...turns, silence]).at(-1), 'vigilance');
  assert.equal(moods([...turns, danger]).at(-1), 'fear');
  assert.deepEqual(moods([danger, silence, danger, silence]), ['fear', 'relief', 'fear', 'relief']);
});

test('Tension builds and decays once per committed free-story turn', () => {
  const plan = { withdraw: 'Вера отступает.', wait: 'Вера слушает.' };
  const turns = [danger, danger, danger, silence, silence].map((turn, i) =>
    ({ ...turn, turnId: String(i), plan }));
  const snapshot = { turns, pendingTurnId: '5' };
  const result = projectNarratorSnapshot(snapshot);
  const levels = result.turns.map(t => t.reaction.tension);
  assert.deepEqual(result.turns.map(t => t.reaction.mood), ['fear', 'fear', 'panic', 'relief', 'calm']);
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

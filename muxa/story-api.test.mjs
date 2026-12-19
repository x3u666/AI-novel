import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Use the actual Next route and validators with Node's native TypeScript loader.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/narrator-mode' || specifier === './groq') {
      const path = specifier === './groq' ? 'app/api/narrator-mode/groq.ts' : 'lib/narrator-mode.ts';
      return { shortCircuit: true, url: new URL('../src/' + path, import.meta.url).href };
    }
    return next(specifier, context);
  },
});
const { GET, POST } = await import('../src/app/api/narrator-mode/route.ts');
hooks.deregister();

const sessionId = crypto.randomUUID();
const turn = { type: 'turn', sessionId, turnId: crypto.randomUUID(), afterTurn: null, event: 'Сигнал маяка.' };
const post = data => POST(new Request('http://localhost/api/narrator-mode', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
}));

test('Validated network measurements survive projection, including zero and legacy turns', async t => {
  const saved = { turnId: turn.turnId, afterTurn: null, event: turn.event, reward: 0, warning: 0,
    action: 'wait', rewardCount: 0, warningCount: 0, sourceEvents: 0, indirectSpikes: 0,
    startMs: 0, endMs: 100, elapsedMs: 75.24 };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    sessionId, status: 'ready', pendingTurnId: null, turns: [saved],
  }));
  const get = () => GET(new Request('http://localhost/api/narrator-mode?sessionId=' + sessionId));
  assert.equal((await (await get()).json()).turns[0].activity, undefined);
  saved.activity = { activeNeurons: 0, networkSpikes: 0 };
  assert.deepEqual((await (await get()).json()).turns[0].activity, saved.activity);
  Object.assign(saved, { warning: 1, intensity: { reward: 0, warning: 40 }, warningBoost: 0,
    warningCount: 8, indirectSpikes: 120 });
  saved.activity = { activeNeurons: 90, networkSpikes: 148, scores: { reward: 0, warning: 40.36 } };
  assert.deepEqual((await (await get()).json()).turns[0].activity, saved.activity);
  for (const invalid of [{ activeNeurons: 149 }, { activeNeurons: 7 }, { activeNeurons: 12.5 },
    { networkSpikes: 100 }, { scores: undefined }, { scores: { reward: 0, warning: 102 } }]) {
    const valid = saved.activity;
    saved.activity = { ...valid, ...invalid };
    assert.equal((await get()).status, 502);
    saved.activity = valid;
  }
});

function intercept(t, signals, thought) {
  const saved = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'test';
  t.after(() => {
    if (saved === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = saved;
  });
  const snapshot = { sessionId, status: 'ready', pendingTurnId: null, turns: [] };
  const calls = { groq: 0, engine: 0 };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = options.body && JSON.parse(options.body);
    if (url.startsWith('https://api.groq.com/')) {
      calls.groq++;
      const reply = snapshot.turns.length ? { action: 'wait', text: 'В эфире слышен треск.', thought } : signals;
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
    }
    if (url.endsWith('/turn')) {
      calls.engine++;
      snapshot.turns.push({
        ...body, action: 'wait', rewardCount: 0, warningCount: 8, sourceEvents: 100,
        indirectSpikes: 20, startMs: 0, endMs: 100, elapsedMs: 1,
        ...(body.intensity ? { warningBoost: 0 } : {}),
      });
    } else if (url.endsWith('/prose')) {
      snapshot.turns[0].prose = body.prose;
      snapshot.turns[0].thought = body.thought;
    }
    return Response.json(snapshot);
  });
  return calls;
}

test('Free story keeps intermediate percentages and never reruns a committed turn', async t => {
  const plan = { approach: 'Вера отвечает.', withdraw: 'Вера отходит.', wait: 'Вера слушает.', memory: 'Маяк.' };
  const thought = 'Мне показалось или за треском чей-то голос?';
  const calls = intercept(t, { reward: 43, warning: 67, plan }, thought);
  const input = { ...turn, free: true };
  const result = await (await post(input)).json();
  const first = result.turns[0];
  assert.deepEqual(first.intensity, { reward: 43, warning: 67 });
  assert.deepEqual([first.reward, first.warning, first.warningBoost], [1, 1, 0]);
  assert.equal(first.sceneText, 'Вера слушает. В эфире слышен треск.');
  assert.equal(first.thought, thought);
  assert.deepEqual(await (await post(input)).json(), result);
  assert.deepEqual(calls, { engine: 1, groq: 2 });
});

for (const thought of [undefined, 'а'.repeat(141)]) {
  test(`Free story keeps prose with ${thought ? 'oversized' : 'missing'} thought`, async t => {
    const plan = { approach: 'Вера отвечает.', withdraw: 'Вера отходит.', wait: 'Вера слушает.', memory: 'Маяк.' };
    intercept(t, { reward: 43, warning: 67, plan }, thought);
    const result = await (await post({ ...turn, free: true })).json();
    assert.equal(result.turns[0].thought, undefined);
    assert.equal(result.turns[0].sceneText, 'Вера слушает. В эфире слышен треск.');
  });
}

test('Relic analysis preserves a binary reveal and a graded warning', async t => {
  intercept(t, { reward: 0, warning: 35, revealRelic: 1, exitOpen: 0 });
  const result = await (await post(turn)).json();
  assert.deepEqual(result.turns[0].intensity, { reward: 100, warning: 35 });
  assert.equal(result.world.relic, 'visible');
});

test('Out-of-range model output never reaches the simulator', async t => {
  const calls = intercept(t, { reward: 101, warning: 20, revealRelic: 0, exitOpen: 0 });
  assert.equal((await post(turn)).status, 422);
  assert.deepEqual(calls, { engine: 0, groq: 1 });
});

test('Manual input bypasses Groq and rejects invalid percentages and client feedback', async t => {
  const calls = intercept(t);
  for (const reward of [-1, 35.5, 101, true, '50']) {
    assert.equal((await post({ ...turn, intensity: { reward, warning: 0 } })).status, 400);
  }
  const intensity = { reward: 0, warning: 35 };
  assert.equal((await post({ ...turn, intensity, warningBoost: 0.1 })).status, 400);
  const saved = (await (await post({ ...turn, intensity })).json()).turns[0];
  assert.deepEqual(saved.intensity, intensity);
  assert.deepEqual([saved.reward, saved.warning], [0, 1]);
  assert.deepEqual(calls, { engine: 1, groq: 0 });
});

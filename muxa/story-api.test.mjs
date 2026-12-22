import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Use the actual Next route and validators with Node's native TypeScript loader.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/lib/')) {
      return { shortCircuit: true, url: new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href };
    }
    if (specifier === './generation' || specifier === './free-prompts') {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
});
const { GET, POST } = await import('../src/app/api/narrator-mode/route.ts');
const { planScene, describe } = await import('../src/app/api/narrator-mode/generation.ts');
const classic = await import('../src/app/api/narrative/route.ts');
hooks.deregister();

const groq = { provider: 'groq' };
const kado = { provider: 'kado', userId: crypto.randomUUID() };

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

function mockKey(t, name = 'GROQ_API_KEY', value = 'test') {
  const saved = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  });
}

function intercept(t, signals, thought, kadoCalls = [], continuations = []) {
  mockKey(t);
  const snapshot = { sessionId, status: 'ready', pendingTurnId: null, turns: [] };
  const calls = { groq: 0, engine: 0 };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = options.body && JSON.parse(options.body);
    if (url.startsWith('https://api.groq.com/') || url === 'https://api.kado.so/v1/chat/completions') {
      if (body.model === 'kado') kadoCalls.push({ url, options, body });
      else calls.groq++;
      const reply = snapshot.turns.length
        ? continuations.shift() ?? { action: 'wait', text: 'В эфире слышен треск.', thought }
        : signals;
      if (reply instanceof Response) return reply;
      return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
    }
    if (url.endsWith('/turn')) {
      assert.equal(body.generation, undefined);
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

test('Retry only prose when the model returns the move alone, empty text or invalid JSON', async t => {
  const plan = { approach: 'Вера отвечает.', withdraw: 'Вера отходит.', wait: 'Вера слушает.', memory: 'Маяк.' };
  const text = 'Из треска проступает голос. «Вы меня слышите?» Помехи заглушают конец фразы.';
  const thought = 'Где я слышала этот голос?';
  for (const failed of [{ action: 'wait', text: plan.wait }, { action: 'wait', text: '' },
    { action: 'withdraw', text }, Response.json({ choices: [{ message: { content: '{' } }] })]) {
    await t.test(JSON.stringify(failed), async t => {
      const calls = intercept(t, { reward: 0, warning: 35, plan }, undefined, [],
        [failed, { action: 'wait', text, thought }]);
      const input = { ...turn, free: true };
      const result = await (await post(input)).json();
      assert.equal(result.turns[0].sceneText, plan.wait + ' ' + text);
      assert.equal(result.turns[0].thought, thought);
      assert.deepEqual(await (await post(input)).json(), result);
      assert.deepEqual(calls, { engine: 1, groq: 3 });
    });
  }
});

test('Two empty continuations preserve the thought and stop at the committed move', async t => {
  const plan = { approach: 'Вера отвечает.', withdraw: 'Вера отходит.', wait: 'Вера слушает.', memory: 'Маяк.' };
  const thought = 'Мне показалось?';
  const calls = intercept(t, { reward: 0, warning: 35, plan }, undefined, [],
    [{ action: 'wait', text: '', thought }, { action: 'wait', text: plan.wait }]);
  const result = await (await post({ ...turn, free: true })).json();
  assert.equal(result.turns[0].sceneText, plan.wait);
  assert.equal(result.turns[0].thought, thought);
  assert.deepEqual(calls, { engine: 1, groq: 3 });
});

test('A provider limit keeps the committed move without another request', async t => {
  const plan = { approach: 'Вера отвечает.', withdraw: 'Вера отходит.', wait: 'Вера слушает.', memory: 'Маяк.' };
  const calls = intercept(t, { reward: 0, warning: 35, plan }, undefined, [], [new Response(null, { status: 429 })]);
  const result = await (await post({ ...turn, free: true })).json();
  assert.equal(result.turns[0].sceneText, plan.wait);
  assert.deepEqual(calls, { engine: 1, groq: 2 });
});

test('Trim all new candidates before saving the plan, without cutting the event or memory', async t => {
  const opening = 'Ваня сидит в классе. Все смеются.';
  const plan = { approach: 'Ваня отвечает.', withdraw: 'Ваня садится.', wait: 'Ваня молчит.' };
  const generated = { memory: opening };
  for (const [key, move] of Object.entries(plan)) generated[key] = move + ' Луч света согревает ладони.';
  intercept(t, { reward: 0, warning: 35, plan: generated }, 'Зря я встал.');
  const response = await post({ ...turn, free: true, event: opening });
  const [saved] = (await response.json()).turns;
  assert.deepEqual(saved.plan, { ...plan, memory: opening });
  assert.equal(saved.event, opening);
});

test('Free prompts send the opening once and preserve distinct memory and the last outcome', async t => {
  const opening = 'Вера на маяке. Код двери 4827.';
  const memory = 'Вера на маяке. Код двери 4827. Вера не знает, кто за дверью.';
  const plan = { heroName: 'Вера', memory, approach: 'Вера вводит 4827.', withdraw: 'Вера отходит.', wait: 'Вера слушает.' };
  const requests = [];
  mockKey(t);
  const thought = 'Сколько ещё ждать?';
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { messages } = JSON.parse(options.body);
    const input = JSON.parse(messages[1].content);
    requests.push(input);
    const reply = input.move ? { action: 'wait', text: input.memory ? 'За дверью тихо.' : 'Тихо.', thought } : { reward: 0, warning: 0, plan };
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
  });
  const before = { turns: [] };
  const turn = { event: opening, plan: { ...plan, memory: opening }, action: 'wait', reaction: { mood: 'calm' } };
  const { prose } = await describe(before, turn, groq);
  assert.equal(prose, 'Вера слушает. Тихо.');
  assert.equal(requests[0].event, opening);
  assert.equal(requests[0].memory, undefined);
  before.turns.push({ ...turn, sceneText: prose });
  const event = 'Кто-то молча стоит за дверью. Вера его не видит.';
  const next = await planScene(before, event, groq);
  assert.deepEqual(requests[1], { heroName: 'Вера', opening, recent: [{ outcome: prose }], event });
  const pause = await describe(before, { ...turn, event, plan: next.plan }, groq);
  assert.deepEqual(pause, { prose: plan.wait + ' За дверью тихо.', thought });
  assert.equal(requests[2].memory, memory);
  assert.equal(requests[2].move, plan.wait);
});

test('Each mood guides a single continuous scene with gesture and reply', async t => {
  mockKey(t);
  const instructions = new Set();
  const move = 'Вера ждёт у двери.';
  const text = 'Она медленно разжимает пальцы. Иван кивает.';
  const moods = ['calm', 'curiosity', 'excitement', 'fear', 'panic', 'doubt', 'relief', 'vigilance'];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { messages } = JSON.parse(options.body);
    instructions.add(messages[0].content);
    const reply = { action: 'wait', text };
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
  });
  for (const mood of moods) {
    const turn = { event: 'Иван открывает дверь.', plan: { wait: move }, action: 'wait', reaction: { mood } };
    const result = await describe({ turns: [] }, turn, groq);
    assert.equal(result.prose, move + ' ' + text);
  }
  assert.equal(instructions.size, moods.length);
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

test('Manual input bypasses both providers and rejects invalid percentages and client feedback', async t => {
  const requests = [];
  const calls = intercept(t, undefined, undefined, requests);
  for (const reward of [-1, 35.5, 101, true, '50']) {
    assert.equal((await post({ ...turn, intensity: { reward, warning: 0 } })).status, 400);
  }
  const intensity = { reward: 0, warning: 35 };
  assert.equal((await post({ ...turn, intensity, warningBoost: 0.1 })).status, 400);
  const saved = (await (await post({ ...turn, intensity })).json()).turns[0];
  assert.deepEqual(saved.intensity, intensity);
  assert.deepEqual([saved.reward, saved.warning], [0, 1]);
  assert.deepEqual(calls, { engine: 1, groq: 0 });
  assert.equal(requests.length, 0);
});

for (const free of [true, false]) {
  test(`Kado handles both requests for ${free ? 'a free story' : 'the relic'} with one anonymous ID`, async t => {
    mockKey(t, 'KADO_API_KEY', 'kado-test');
    const requests = [];
    const plan = { heroName: 'Вера', approach: 'Вера отвечает.', withdraw: 'Вера отходит.', wait: 'Вера слушает.', memory: 'Маяк.' };
    const signals = free ? { plan } : { revealRelic: 0, exitOpen: 0 };
    const calls = intercept(t, { reward: 10, warning: 20, ...signals }, undefined, requests);
    const response = await post({ ...turn, free: free || undefined, generation: kado });
    assert.equal(response.status, 200);
    assert.match((await response.json()).turns[0].sceneText, /В эфире слышен треск/);
    assert.deepEqual(calls, { groq: 0, engine: 1 });
    assert.deepEqual(requests.map(r => r.body.response_format.type), Array(2).fill(free ? 'json_schema' : 'json_object'));
    for (const { url, options, body } of requests) {
      assert.equal(url, 'https://api.kado.so/v1/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer kado-test');
      assert.equal(options.headers['x-kado-web-search'], 'off');
      assert.equal(body.safety_identifier, kado.userId);
      assert.equal(body.reasoning_effort, undefined);
      assert.equal(body.max_tokens, 2200);
    }
  });
}

const classicPost = generation => classic.POST(new Request('http://localhost/api/narrative', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ generation, systemPrompt: 'Пиши по-русски.', messages: [{ role: 'user', content: turn.event }] }),
}));

test('Classic story routes explicit selections and legacy requests to the right server and key', async t => {
  mockKey(t);
  mockKey(t, 'KADO_API_KEY', 'kado-test');
  assert.deepEqual(await classic.GET().json(), { groq: true, kado: true });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push([url, options.headers.Authorization, body.model, body.safety_identifier, body.reasoning_effort]);
    return Response.json({ choices: [{ message: { content: 'Тишина.' } }] });
  });
  for (const selection of [undefined, kado, groq]) {
    assert.deepEqual(await (await classicPost(selection)).json(), { content: 'Тишина.' });
  }
  const legacy = ['https://api.groq.com/openai/v1/chat/completions', 'Bearer test', 'openai/gpt-oss-120b', undefined, 'low'];
  assert.deepEqual(calls, [legacy, ['https://api.kado.so/v1/chat/completions', 'Bearer kado-test', 'kado', kado.userId, undefined], legacy]);
});

test('Missing key, invalid model and Kado errors never send stories to Groq or expose secrets', async t => {
  mockKey(t);
  mockKey(t, 'KADO_API_KEY', ' ');
  let upstream = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('http://127.0.0.1:')) return Response.json({ sessionId, status: 'ready', pendingTurnId: null, turns: [] });
    upstream++;
    return new Response('private upstream details', { status: 429 });
  });
  assert.deepEqual(await classic.GET().json(), { groq: true, kado: false });
  for (const generation of [{ provider: 'unknown' }, { provider: 'kado' }, { ...kado, model: 'custom' }]) {
    assert.equal((await classicPost(generation)).status, 400);
    assert.equal((await post({ ...turn, generation })).status, 400);
  }
  assert.equal((await classicPost(kado)).status, 503);
  assert.match((await (await post({ ...turn, generation: kado })).json()).error, /KADO_API_KEY/);
  assert.equal(upstream, 0);
  process.env.KADO_API_KEY = 'kado-test';
  const limited = await post({ ...turn, generation: kado, free: true });
  assert.equal(limited.status, 422);
  const data = await limited.json();
  assert.equal(data.code, 'KADO_LIMIT');
  assert.doesNotMatch(data.error, /private|kado-test/);
  assert.equal(upstream, 1);
});

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { presets } from '../src/data/presets.ts';
import { buildSystemPrompt } from '../src/lib/buildPrompt.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/stores/settingsStore') {
      return { shortCircuit: true, url: 'data:text/javascript,export const currentGeneration=()=>({provider:"groq"})' };
    }
    if (specifier.startsWith('@/')) {
      return { shortCircuit: true, url: new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href };
    }
    return next(specifier, context);
  },
});
const { processChoice } = await import('../src/services/narrativeService.ts');
hooks.deregister();

const greeting = { role: 'narrator', content: 'Кто твой герой?' };
const state = {
  currentSceneId: 'scene_intro', currentChapter: 1, selectedNarrator: 'knight',
  chatHistory: [greeting, { role: 'user', content: 'Я гонец.' }], decisions: [], characters: [],
  worldState: { karma: 0, keyFacts: [], npcMemory: {} },
};

test('Classic opening keeps each voice and the long prose contract, with a separate ending format', () => {
  for (const preset of presets) {
    const opening = buildSystemPrompt(preset, state);
    assert.ok(opening.includes(preset.sampleText) && opening.includes(preset.systemInstructions));
    assert.ok(opening.length < 3000);
    assert.match(opening, /Из завязки/);
    assert.match(opening, /Минимум 4 абзаца/);
    assert.match(opening, /<CHOICES>/);
    assert.doesNotMatch(opening, /<ENDING>/);
    const final = buildSystemPrompt(preset, {
      ...state, currentSceneId: 'llm_turn_18', chatHistory: Array(18).fill(greeting),
    });
    assert.match(final, /<ENDING>/);
    assert.doesNotMatch(final, /<CHOICES>|Из завязки/);
  }
});

test('Classic choice sends each move once and merges changed NPCs into saved memory', async t => {
  const decisions = Array.from({ length: 10 }, (_, i) => ({ choiceText: 'Шаг №' + i }));
  const chatHistory = decisions.flatMap(d => [greeting, { role: 'user', content: d.choiceText }]);
  const npcMemory = {
    Иван: { name: 'Иван', attitude: 5, lastAction: 'Перевёз гонца' },
    Борис: { name: 'Борис', attitude: 0, lastAction: 'Ждёт ответа' },
  };
  const game = {
    ...state, currentSceneId: 'llm_turn_10', chatHistory, decisions,
    worldState: { ...state.worldState, npcMemory, keyFacts: ['Пароль 4827'] },
    characters: [{ name: 'Борис', id: 'boris', traits: ['староста'] }],
    availableChoices: [{ id: 'c1', text: decisions.at(-1).choiceText, consequence: 'Туман' }],
  };
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { systemPrompt, messages } = JSON.parse(options.body);
    assert.equal(messages.length, 13);
    assert.match(systemPrompt, /Пароль 4827/);
    assert.match(systemPrompt, /boris Борис староста/);
    assert.match(messages.at(-1).content, /Туман/);
    const prompt = systemPrompt + JSON.stringify(messages);
    for (const d of decisions) assert.equal(prompt.split(d.choiceText).length, 2);
    return Response.json({ content: `<NARRATIVE>Гонец отвечает.</NARRATIVE><CHAT>Туман.</CHAT>
      <STATE>{"npcMemory":{"Борис":{"attitude":10,"lastAction":"Пропустил гонца"}}}</STATE>
      <CHARACTERS>[]</CHARACTERS><CHOICES>[{"id":"c1","text":"Войти"}]</CHOICES>` });
  });
  const result = await processChoice(game.currentSceneId, 'c1', game);
  assert.equal(result.choices[0].text, 'Войти');
  assert.deepEqual(result.worldStateUpdate.npcMemory.Иван, npcMemory.Иван);
  assert.equal(result.worldStateUpdate.npcMemory.Борис.attitude, 10);
  assert.equal(npcMemory.Борис.attitude, 0);
});

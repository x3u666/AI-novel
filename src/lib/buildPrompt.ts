import type { NarratorPreset } from '@/types/narrator';
import type { GameState } from '@/types/game';

const MAX_TURNS = 25;

export function getTurnCount(gameState: GameState): number {
  return gameState.chatHistory.filter((m) => m.role === 'narrator').length;
}

export function recentChat(gameState: GameState) {
  return gameState.chatHistory.filter(message => message.content.trim()).slice(-13);
}

// The draft includes the current choice both as a decision and as the last user message.
function earlierChoices(gameState: GameState) {
  const decisions = gameState.decisions.slice(-10);
  const recent = recentChat(gameState).filter(message => message.role === 'user');
  for (const message of recent.reverse()) {
    if (decisions.at(-1)?.choiceText !== message.content) break;
    decisions.pop();
  }
  return decisions.map(d => d.choiceText);
}

function worldContext(gameState: GameState) {
  const { heroName, heroGoal, currentLocation, karma, keyFacts, npcMemory } = gameState.worldState;
  const choices = earlierChoices(gameState);
  const cast = gameState.characters.map(c => [c.id, c.name, c.traits[0]].filter(Boolean).join(' '));
  const memory = Object.entries(npcMemory).map(([name, npc]) =>
    `${name} (${npc.attitude}) ${npc.lastAction}`);
  return [
    `Глава ${gameState.currentChapter}. Карма ${karma}.`,
    heroName && 'Герой: ' + heroName,
    heroGoal && 'Цель: ' + heroGoal,
    currentLocation && 'Место: ' + currentLocation,
    keyFacts.length && 'Факты: ' + keyFacts.join(' • '),
    memory.length && 'NPC (отношение): ' + memory.join(' • '),
    cast.length && 'Персонажи (id, имя, роль): ' + cast.join(' • '),
    choices.length && 'Ранние решения: ' + choices.join(' • '),
  ].filter(Boolean).join('\n');
}

export function buildSystemPrompt(preset: NarratorPreset, gameState: GameState): string {
  const progress = getTurnCount(gameState) / MAX_TURNS;
  const final = progress >= 0.72;
  const stage = final ? 'Развязка. Заверши все линии, покажи последствия решений и судьбы героев.'
    : progress >= 0.52 ? 'Кульминация. Сведи линии к решающему выбору, без новых героев и линий.'
    : progress >= 0.25 ? 'Развитие. Углубляй конфликт и отношения, повышай ставки.'
    : 'Начало. Раскрывай мир через детали, не спеши.';
  const opening = gameState.currentSceneId === 'scene_intro' && !gameState.decisions.length;

  return `Веди интерактивную новеллу по-русски в стиле «${preset.name}».
${preset.systemInstructions || preset.description}
Образец стиля: «${preset.sampleText}»

Только следующие XML-блоки по порядку. Внутри служебных блоков строгий JSON.
<NARRATIVE>${final ? '3–5 абзацев с законченным финалом в тоне концовки' : 'Минимум 4 абзаца по 3 и более предложения'}. С первого предложения покажи прямое следствие действия игрока. Развивай сцену через детали, эмоции, диалог и атмосферу. Серьёзные последствия нельзя тут же отменить, персонажи помнят обиды.</NARRATIVE>
<CHAT>1–2 предложения рассказчика, ${final ? 'последние слова книги' : 'суть момента'}</CHAT>
<STATE>{"heroName":"имя","heroGoal":"цель","currentLocation":"место","karma":0,"keyFacts":["факт"],"npcMemory":{"Имя":{"attitude":0,"lastAction":"последнее действие"}}}</STATE>
${opening ? 'Из завязки закрепи героя, мир и исходную ситуацию. Недостающее придумай.' : 'Сохраняй исходные факты и имена.'}
keyFacts — до 10 кратких актуальных фактов вместе с важными прежними. karma — итог от −100 до 100, за добро прибавь 5–20, за зло вычти 5–20. В npcMemory только новые и изменённые NPC, отношение от −100 до 100.
<CHARACTERS>[{"id":"latin_id","name":"имя","role":"роль","description":"краткая биография","lastInteraction":"последняя встреча","isUpdate":false}]</CHARACTERS>
Только при значимом знакомстве или перемене, иначе []. Для знакомых точный прежний id и isUpdate=true, для новых уникальный id латиницей без пробелов.
${final
    ? `<ENDING>{"type":"neutral","title":"уникальное название пути"}</ENDING>
Тип по решениям и карме: good — триумф (>30), bad — поражение (<−30), neutral — смешанный исход.`
    : `<CHOICES>[{"id":"c1","text":"действие","consequence":"намёк на последствие"}]</CHOICES>
Дай три разных варианта с id c1, c2, c3: рискованный, осторожный и нестандартный.`}

${stage}
${worldContext(gameState)}`;
}

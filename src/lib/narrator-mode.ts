import type { Generation } from './chat-completion';

export type NarratorAction = 'wait' | 'approach' | 'withdraw';
export type NarratorCue = 0 | 1;
export type SignalIntensity = { reward: number; warning: number };
export type NarratorStatus = 'starting' | 'ready' | 'failed';

export interface NarratorWorld {
  position: 'threshold' | 'pedestal' | 'outside';
  relic: 'hidden' | 'visible' | 'carried';
  alarm: boolean;
  exit: 'sealed' | 'open';
  ending: 'with-relic' | 'without-relic' | null;
}

export type NarratorRequest =
  | { type: 'start'; sessionId: string }
  | {
      type: 'turn';
      sessionId: string;
      turnId: string;
      afterTurn: string | null;
      event: string;
      free?: true;
      generation?: Generation;
      intensity?: SignalIntensity;
      reward?: NarratorCue;
      warning?: NarratorCue;
      exitOpen?: NarratorCue;
    };

export interface NarratorError {
  code: string;
  error: string;
}

export interface EngineTurn {
  // Absent while a pre-activity journal is being replayed.
  activity?: {
    activeNeurons: number;
    networkSpikes: number;
    scores?: { reward: number; warning: number };
  };
  // Absent on legacy binary turns. Percent inputs precede any feedback.
  intensity?: SignalIntensity;
  warningBoost?: number;
  plan?: Record<NarratorAction | 'memory', string> & { heroName?: string };
  revealRelic?: NarratorCue;
  prose?: string;
  thought?: string;
  turnId: string;
  afterTurn: string | null;
  event: string;
  reward: NarratorCue;
  warning: NarratorCue;
  exitOpen?: NarratorCue;
  escaped?: boolean;
  action: NarratorAction;
  rewardCount: number;
  warningCount: number;
  sourceEvents: number;
  indirectSpikes: number;
  sourceSha256?: string;
  networkSha256?: string;
  startMs: number;
  endMs: number;
  elapsedMs: number;
}

export interface EngineSnapshot {
  sessionId: string;
  status: NarratorStatus;
  turns: EngineTurn[];
  pendingTurnId: string | null;
  isRestoring?: boolean;
}

export const MOOD_LABELS = {
  calm: 'Спокойствие',
  curiosity: 'Любопытство',
  excitement: 'Воодушевление',
  vigilance: 'Настороженность',
  fear: 'Страх',
  panic: 'Паника',
  doubt: 'Сомнение',
  relief: 'Облегчение',
} as const;

export type HeroMood = keyof typeof MOOD_LABELS;

// Scores in [0, 1], except the signed anxiety change in [-1, 1].
export interface HeroReaction {
  mood: HeroMood;
  interest: number;
  anxiety: number;
  anxietyDelta: number;
  decisiveness: number;
  conflict: number;
  tension: number;
}

export interface NarratorTurn extends EngineTurn {
  reaction: HeroReaction;
  exitOpen: NarratorCue;
  escaped: boolean;
  world: NarratorWorld;
  sceneText: string;
}

export interface NarratorSnapshot extends EngineSnapshot {
  world: NarratorWorld;
  turns: NarratorTurn[];
}

export const NARRATOR_EVENT_MAX_LENGTH = 500;
export const NARRATOR_EXIT_MIN_TURN = 3;
export const NARRATOR_SCENE_INTRO = 'Герой спустился в подземный зал, чтобы вернуть городу пропавшую реликвию. За его спиной опустилась каменная плита и заперла выход. Теперь ему нужно осмотреть пьедестал и найти путь на поверхность.';
export const INITIAL_NARRATOR_WORLD: Readonly<NarratorWorld> = Object.freeze({
  position: 'threshold',
  relic: 'hidden',
  alarm: false,
  exit: 'sealed',
  ending: null,
});

const sentences = new Intl.Segmenter('ru', { granularity: 'sentence' });

// Keep a quoted reply intact even when there is a question inside it.
function* sceneSentences(text: string) {
  let current = '';
  for (const { segment } of sentences.segment(text)) {
    current += segment;
    if (/«[^»]*$|“[^”]*$/u.test(current) || current.split('"').length % 2 === 0) continue;
    if (current.trim()) yield current.trim();
    current = '';
  }
  if (current.trim()) yield current.trim();
}

export function firstSentence(text: string) {
  return sceneSentences(text).next().value ?? '';
}

function repeatsSentence(candidate: string, previous: string) {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const a = words(candidate);
  const b = words(previous);
  // The model sometimes moves the same line of dialogue ahead of its attribution.
  const quote = candidate.match(/^[«“"]([^»”"]+)[»”"]/u)?.[1];
  if (quote && words(quote).length >= 3 && previous.match(/[«“"]([^»”"]+)[»”"]/u)?.[1] === quote) return true;
  // Catch a repeated opening with a different ending, e.g. an action retold as dialogue.
  return a.join(' ') === b.join(' ') || (a.length >= 5 && a.slice(0, 5).every((word, i) => word === b[i]));
}

// Some JSON fields arrive as lowercase fragments without a final stop.
function completeSentence(fragment: string) {
  const text = fragment.replace(/^([«“"—\s]*)([а-яё])/u, (_, prefix, letter) => prefix + letter.toUpperCase());
  return /[.!?…][»”"]?$/u.test(text) ? text : text + '.';
}

// Preserve the selected move and stop at a sentence boundary within the journal limit.
export function narrateMove(move: string, continuation = '') {
  const first = completeSentence(move.trim());
  const parts = [first];
  const rest = continuation.trim();
  let length = first.length;
  for (const fragment of sceneSentences(rest.startsWith(first) ? rest.slice(first.length) : rest)) {
    if (parts.some(part => repeatsSentence(fragment, part))) continue;
    const next = completeSentence(fragment);
    length += 1 + next.length;
    if (length > 1200) break;
    parts.push(next);
  }
  return parts.join(' ');
}

// Matches READOUT_SIZE in muxa/behaviour_rules.py for the current graph.
export const READOUT_SIZE = 32;

// Describe the recorded action. Only the simulator applies the calibration curves.
export function explainAction(turn: EngineTurn) {
  const { action, rewardCount, warningCount, intensity, activity } = turn;
  if (!intensity) {
    if (action === 'wait') return rewardCount === warningCount
      ? 'В обеих группах сработало одинаковое число нейронов.'
      : 'В каждой группе сработало меньше 3 нейронов.';
    const channel = action === 'approach' ? 'награды' : 'угрозы';
    return `В группе ${channel} сработало больше нейронов. Для этого хода действовал порог в 3 нейрона.`;
  }
  const scores = activity?.scores;
  if (!scores) return 'Для выбора нужны хотя бы 10 активных нейронов в ведущей группе и перевес больше 10 баллов.';
  if (action === 'wait') {
    if (Math.max(rewardCount, warningCount) < 10) return 'Обе группы ниже порога в 10 активных нейронов.';
    if (Math.abs(scores.reward - scores.warning) <= 10) return 'Разница между оценками не превышает 10 баллов. Герой выжидает.';
    return 'В группе с большей оценкой сработало меньше 10 нейронов. Этого недостаточно для действия.';
  }
  const channel = action === 'approach' ? 'награды' : 'угрозы';
  return `В группе ${channel} сработало не менее 10 нейронов. После калибровки она опередила вторую группу больше чем на 10 баллов.`;
}

function selectMood(scores: Omit<HeroReaction, 'mood'>, previous?: HeroReaction): HeroMood {
  const { interest, anxiety, anxietyDelta, conflict, decisiveness, tension } = scores;
  // Priority matters when both groups fire. Relief lasts one committed turn.
  if (anxiety >= 0.8 && tension >= 0.7) return 'panic';
  if (previous && previous.mood !== 'relief' && previous.tension >= 0.4 &&
      anxietyDelta <= -0.4 && anxiety < 0.3) return 'relief';
  if (conflict >= 0.6 && decisiveness <= 0.2) return 'doubt';
  if (anxiety >= 0.7 || (previous?.mood === 'fear' && anxiety > 0.5)) return 'fear';
  if (interest >= 0.75 && anxiety < 0.25 && tension < 0.3) return 'excitement';
  if (anxiety >= 0.3 || tension >= 0.25) return 'vigilance';
  if (interest >= 0.3) return 'curiosity';
  return 'calm';
}

export function projectReaction(
  turn: Pick<EngineTurn, 'rewardCount' | 'warningCount'>,
  previous?: HeroReaction,
  readoutSize = READOUT_SIZE,
): HeroReaction {
  const interest = Math.min(1, turn.rewardCount / readoutSize);
  const anxiety = Math.min(1, turn.warningCount / readoutSize);
  const scores = {
    interest,
    anxiety,
    anxietyDelta: anxiety - (previous?.anxiety ?? 0),
    decisiveness: Math.abs(interest - anxiety),
    conflict: Math.min(interest, anxiety),
    tension: ((previous?.tension ?? 0) + anxiety) / 2,
  };
  return { ...scores, mood: selectMood(scores, previous) };
}

function projectTurn(previous: NarratorWorld, turn: EngineTurn, reaction: HeroReaction): NarratorTurn {
  if (turn.plan) {
    return { ...turn, reaction, exitOpen: 0, escaped: false, world: { ...previous },
      sceneText: turn.prose ?? narrateMove(turn.plan[turn.action]) };
  }
  const exitOpen = turn.exitOpen ?? 0;
  const escaped = turn.escaped ?? false;
  const world = { ...previous, alarm: turn.warning === 1 };
  const scene: string[] = [];

  if ((turn.revealRelic ?? turn.reward) === 1 && world.relic === 'hidden') {
    world.relic = 'visible';
    scene.push('На пьедестале становится видна реликвия.');
  }
  if (world.alarm !== previous.alarm) {
    scene.push(world.alarm ? 'В зале срабатывает тревога.' : 'Тревога стихает.');
  }
  if ((exitOpen === 1 || escaped) && world.exit === 'sealed') {
    world.exit = 'open';
    scene.push('Каменная плита поднимается. Путь на поверхность открыт.');
  }

  switch (turn.action) {
    case 'approach':
      world.position = 'pedestal';
      if (world.relic === 'visible' && !world.alarm) {
        world.relic = 'carried';
        scene.push(previous.position === 'pedestal'
          ? 'Теперь герой решается снять реликвию с пьедестала и прячет её под плащ.'
          : 'Герой подходит к пьедесталу и забирает реликвию.');
      } else if (world.relic === 'visible' && world.alarm) {
        scene.push(previous.position === 'pedestal'
          ? 'Герой всматривается в основание реликвии. Пока звучит тревога, он боится сдвинуть её с места.'
          : 'Герой подходит к пьедесталу и тянется к реликвии. Резкий звук заставляет его отдёрнуть руку.');
      } else if (previous.position === 'pedestal') {
        scene.push('Герой остаётся у пьедестала.');
      } else {
        scene.push('Герой подходит к пьедесталу.');
      }
      break;
    case 'withdraw':
      world.position = 'threshold';
      if (!escaped) {
        if (previous.position === 'pedestal') {
          scene.push(world.relic === 'carried'
            ? 'Прижимая реликвию к груди, герой отступает к порогу.'
            : 'Герой отступает к порогу.');
        } else {
          scene.push(previous.alarm && world.alarm
            ? 'Герой прижимается спиной к каменной плите. Дальше отступать некуда.'
            : 'Герой держится у порога.');
        }
      }
      break;
    case 'wait':
      if (world.exit === 'open') {
        scene.push('Герой смотрит на полоску дневного света и медлит. Путь наружу свободен.');
      } else if (world.alarm && world.relic === 'visible' && world.position === 'threshold') {
        scene.push('Герой не сводит глаз с реликвии, но с порога не двигается. Он прислушивается к звукам в зале.');
      } else {
        scene.push(world.position === 'pedestal'
          ? 'Герой ждёт у пьедестала.'
          : 'Герой ждёт у порога.');
      }
      break;
  }

  if (escaped) {
    world.position = 'outside';
    world.ending = world.relic === 'carried' ? 'with-relic' : 'without-relic';
    scene.push(world.ending === 'with-relic'
      ? 'Герой выносит реликвию под открытое небо. Теперь он может вернуть её городу.'
      : 'Герой выходит на поверхность с пустыми руками. Он возвращается в город с вестью о зале и шансом подготовить новую экспедицию.');
  }

  return { ...turn, reaction, exitOpen, escaped, world, sceneText: turn.prose ?? scene.join(' ') };
}

export function projectNarratorSnapshot(snapshot: EngineSnapshot): NarratorSnapshot {
  let world = { ...INITIAL_NARRATOR_WORLD };
  const turns: NarratorTurn[] = [];
  for (const turn of snapshot.turns) {
    const reaction = projectReaction(turn, turns.at(-1)?.reaction);
    const projected = projectTurn(world, turn, reaction);
    turns.push(projected);
    world = projected.world;
  }
  return { ...snapshot, turns, world };
}

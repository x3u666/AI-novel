'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AnimatedBackground } from '@/components/menu/AnimatedBackground';
import { StorySettings } from '@/components/modals/SettingsModal';
import {
  INITIAL_NARRATOR_WORLD, MOOD_LABELS, NARRATOR_EVENT_MAX_LENGTH, NARRATOR_EXIT_MIN_TURN, NARRATOR_SCENE_INTRO,
  type NarratorAction, type NarratorCue, type NarratorTurn, type NarratorWorld,
} from '@/lib/narrator-mode';
import { useNarratorSession } from './use-narrator-session';
import { FreeStory } from './free-story';

interface Preset {
  title: string;
  event: string;
  reward: NarratorCue;
  warning: NarratorCue;
  exitOpen?: NarratorCue;
}

const PRESETS: readonly Preset[] = [
  { title: 'Тишина', event: 'В каменном зале тихо. На пьедестале ничего не меняется.', reward: 0, warning: 0 },
  { title: 'Награда', event: 'Свет падает на пьедестал, и на камне блестит реликвия.', reward: 1, warning: 0 },
  { title: 'Тревога', event: 'Из-за пьедестала доносится тревожный скрежет.', reward: 0, warning: 1 },
  { title: 'Награда и тревога', event: 'На пьедестале блестит реликвия. Из глубины зала доносится скрежет.', reward: 1, warning: 1 },
];

const EXIT_PRESET: Preset = {
  title: 'Открыть выход',
  event: 'Со скрежетом открывается проход наружу. Тревожный звук наполняет зал.',
  reward: 0,
  warning: 1,
  exitOpen: 1,
};

const ACTION_LABELS: Record<NarratorAction, string> = {
  wait: 'Ждать', approach: 'Приблизиться', withdraw: 'Отступить',
};
const RELIC_LABELS: Record<NarratorWorld['relic'], string> = {
  hidden: 'Скрыта', visible: 'На пьедестале', carried: 'У героя',
};
const POSITION_LABELS: Record<NarratorWorld['position'], string> = {
  threshold: 'У порога', pedestal: 'У пьедестала', outside: 'За пределами зала',
};
const ENDING_LABELS: Record<NonNullable<NarratorWorld['ending']>, string> = {
  'with-relic': 'Реликвия вынесена', 'without-relic': 'Выход без реликвии',
};
const NUMBER = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const HEADING = "font-[family-name:var(--font-cormorant)] text-3xl font-semibold text-amber-100";
const PANEL = 'rounded-2xl border border-white/15 bg-[#102016]/95';
const SMALL_BUTTON = 'rounded-lg border border-white/20 px-3 py-2 text-sm text-stone-100 transition hover:border-amber-200/50 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-amber-200 disabled:cursor-not-allowed disabled:opacity-45';
const PRIMARY_BUTTON = 'rounded-lg bg-amber-200 px-5 py-2.5 text-sm font-semibold text-emerald-950 transition hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 disabled:cursor-not-allowed disabled:opacity-50';

function WorldFacts({ world }: { world: Readonly<NarratorWorld> }) {
  return (
    <dl className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="rounded-lg bg-black/25 px-3 py-2.5">
        <dt className="text-xs text-stone-300">Позиция</dt>
        <dd className="mt-1 text-sm font-medium">{POSITION_LABELS[world.position]}</dd>
      </div>
      <div className="rounded-lg bg-black/25 px-3 py-2.5">
        <dt className="text-xs text-stone-300">Реликвия</dt>
        <dd className="mt-1 text-sm font-medium">{RELIC_LABELS[world.relic]}</dd>
      </div>
      <div className="rounded-lg bg-black/25 px-3 py-2.5">
        <dt className="text-xs text-stone-300">Тревога</dt>
        <dd className={`mt-1 text-sm font-medium ${world.alarm ? 'text-amber-200' : ''}`}>
          {world.alarm ? 'Активна' : 'Нет'}
        </dd>
      </div>
      <div className="rounded-lg bg-black/25 px-3 py-2.5">
        <dt className="text-xs text-stone-300">Выход</dt>
        <dd className={`mt-1 text-sm font-medium ${world.exit === 'open' ? 'text-amber-200' : ''}`}>
          {world.exit === 'open' ? 'Открыт' : 'Закрыт'}
        </dd>
      </div>
    </dl>
  );
}

function JournalEntry({ turn, number }: { turn: NarratorTurn; number: number }) {
  const metrics = [
    ...(turn.intensity ? [
      ['Сила награды', `${turn.intensity.reward}%`],
      ['Сила угрозы', `${turn.intensity.warning}%`],
      ['Усиление угрозы', `+${NUMBER.format((turn.warningBoost ?? 0) * 100)}%`],
    ] : []),
    ['Нейроны награды', NUMBER.format(turn.rewardCount)],
    ['Нейроны тревоги', NUMBER.format(turn.warningCount)],
    ['Входные события', NUMBER.format(turn.sourceEvents)],
    ['Импульсы вне входов', NUMBER.format(turn.indirectSpikes)],
    ['Модельное время', `${NUMBER.format(turn.startMs)}–${NUMBER.format(turn.endMs)} мс`],
    ['Расчёт сети', `${NUMBER.format(turn.elapsedMs)} мс`],
  ];
  const cues = [turn.reward ? 'награда' : '', turn.warning ? 'тревога' : ''].filter(Boolean).join(', ');
  return (
    <li className="border-t border-white/15">
      <details className="group">
        <summary className="cursor-pointer rounded-sm py-3.5 text-sm leading-6 text-amber-100 focus-visible:outline-2 focus-visible:outline-amber-200">
          <span className="pl-1 text-xs tabular-nums text-stone-300">Ход {number}</span>
          <span className="ml-3 font-semibold">{turn.escaped ? 'Отступить и выйти' : ACTION_LABELS[turn.action]}</span>
          <span className="ml-3 text-xs text-stone-300">{MOOD_LABELS[turn.reaction.mood]}</span>
        </summary>
        <div className="pb-5">
          <div className="rounded-lg bg-black/25 px-3 py-2.5">
            <p className="text-xs text-stone-300">{cues ? `Сигналы · ${cues}` : 'Без сигналов'}</p>
            <p className="mt-1 break-words text-sm leading-relaxed text-stone-100">{turn.event}</p>
            {turn.exitOpen === 1 && <p className="mt-1 text-xs text-stone-300">Проход открывается</p>}
          </div>
          <p className="mt-3 text-sm leading-relaxed text-stone-200">{turn.sceneText}</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
            {metrics.map(([label, value]) => (
              <div key={label}>
                <dt className="leading-snug text-stone-300">{label}</dt>
                <dd className="mt-1 text-sm font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </details>
    </li>
  );
}

export default function YouNarratePage() {
  const session = useNarratorSession();
  const [classic, setClassic] = useState(false);
  if (session.hasSession ? session.free : !classic) {
    return <FreeStory session={session} onClassic={() => setClassic(true)} />;
  }
  return <RelicStory session={session} onFree={() => setClassic(false)} />;
}

function RelicStory({ session, onFree }: { session: ReturnType<typeof useNarratorSession>; onFree: () => void }) {
  const [event, setEvent] = useState('');
  const [manual, setManual] = useState(false);
  const [reward, setReward] = useState(0);
  const [warning, setWarning] = useState(0);
  const [exitOpen, setExitOpen] = useState<NarratorCue>(0);
  const turns = session.snapshot?.turns ?? [];
  const latest = turns.at(-1);
  const world = session.snapshot?.world ?? (!session.hasSession ? INITIAL_NARRATOR_WORLD : null);
  const ending = world?.ending;
  const canOpenExit = world?.exit === 'sealed' && turns.length >= NARRATOR_EXIT_MIN_TURN - 1;
  const starting = session.snapshot?.status === 'starting';
  const restoring = starting && session.snapshot?.isRestoring;
  const failed = session.snapshot?.status === 'failed';

  function applyPreset(preset: Preset) {
    if (world?.relic === 'carried' && preset.reward) {
      const clue = 'На пустом пьедестале проступает золотая надпись.';
      setEvent(preset.warning ? clue + ' Из глубины зала доносится скрежет.' : clue);
    } else {
      setEvent(preset.event);
    }
    setReward(preset.reward * 100);
    setWarning(preset.warning * 100);
    setExitOpen(preset.exitOpen ?? 0);
  }

  function resetDraft() {
    setEvent('');
    setReward(0);
    setWarning(0);
    setExitOpen(0);
  }

  async function submit(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    if (!session.canSubmit || !event.trim()) return;
    if (await session.submitTurn({
      event: event.trim(),
      ...(manual ? { intensity: { reward, warning }, exitOpen: canOpenExit && exitOpen === 1 ? 1 : undefined } : {}),
    })) resetDraft();
  }

  function end() {
    if (session.expired || window.confirm('Завершить партию и удалить её журнал?')) {
      void session.end();
      resetDraft();
    }
  }

  let status = '';
  if (session.loading) status = 'Проверяем сохранённую партию…';
  else if (failed) status = 'Симуляция остановилась. Заверши эту партию перед новым запуском.';
  else if (restoring) status = 'Восстанавливаем партию по журналу ходов…';
  else if (starting || (session.working && !session.snapshot && !session.error)) status = 'Запускаем симуляцию…';
  else if (session.checking && !session.error) status = 'Проверяем состояние партии…';
  else if (session.canRetry && !session.error) status = 'Сервер пока не подтвердил запрос. Можно повторить отправку.';
  else if (session.hasPending && !session.canRetry && !session.error) status = 'Герой реагирует на событие…';
  else if (!session.hasSession && !session.error) status = 'Начни партию, чтобы задать первое событие.';

  return (
    <main className="relative min-h-screen bg-[#0d1f12] px-4 pb-14 pt-5 text-stone-100 sm:px-7 sm:pt-8">
      <AnimatedBackground />
      <div className="relative mx-auto max-w-6xl">
        <nav className="mb-6 flex flex-wrap items-center justify-between gap-3" aria-label="Навигация режима">
          <Link href="/" className="rounded px-1 py-2 text-sm text-stone-100 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-200">
            <span aria-hidden="true">← </span>Главное меню
          </Link>
          <StorySettings />
          {!session.hasSession && <button className={SMALL_BUTTON} onClick={onFree}>Своя история</button>}
          {session.hasSession && (
            <button type="button" className={SMALL_BUTTON} disabled={session.working} onClick={end}>
              {session.expired ? 'Сбросить партию' : 'Завершить партию'}
            </button>
          )}
        </nav>

        <header className="mb-8 max-w-2xl">
          <h1 className="font-[family-name:var(--font-cormorant)] text-5xl font-semibold leading-none text-amber-200 sm:text-6xl">
            Ты — рассказчик
          </h1>
          <p className="mt-3 text-base leading-relaxed text-stone-100">
            Опиши, что происходит в зале. Герой сам решит, как поступить. Помоги ему найти реликвию и выбраться наружу.
          </p>
        </header>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="grid gap-5">
            <section className={`${PANEL} p-5 sm:p-6`} aria-labelledby="narrator-scene">
              <div aria-live="polite">
                <h2 id="narrator-scene" className={HEADING}>{ending ? ENDING_LABELS[ending] : 'Зал с пьедесталом'}</h2>
                <p className="mt-3 font-[family-name:var(--font-source-serif)] text-lg leading-relaxed text-stone-100">
                  {latest?.sceneText ?? NARRATOR_SCENE_INTRO}
                </p>
              </div>
              {world && <WorldFacts world={world} />}
              {ending && (
                <div className="mt-5 space-y-3">
                  {restoring && <p role="status" className="text-sm text-stone-100">{status}</p>}
                  {session.error && <p role="status" className="text-sm text-amber-200">{session.error}</p>}
                  <button
                    type="button"
                    className={PRIMARY_BUTTON}
                    disabled={session.working || starting}
                    onClick={() => { resetDraft(); void session.replay(); }}
                  >
                    Сыграть заново
                  </button>
                </div>
              )}
            </section>

            {!ending && <section className={`${PANEL} p-5 sm:p-6`} aria-labelledby="narrator-event">
              <h2 id="narrator-event" className={HEADING}>Событие</h2>
              {(status || session.error || session.pendingEvent) && (
                <div className="mt-3 rounded-lg bg-black/25 p-3 text-sm leading-relaxed" role="status">
                  {status && <p className="text-stone-100">{status}</p>}
                  {session.error && <p className="text-amber-200">{session.error}</p>}
                  {session.pendingEvent && <p className="mt-1 break-words text-stone-200">{session.pendingEvent}</p>}
                </div>
              )}
              {!session.loading && !session.hasSession && (
                <button type="button" className={`${PRIMARY_BUTTON} mt-4`} disabled={session.working} onClick={() => void session.start()}>
                  Начать партию
                </button>
              )}
              {session.canRetry && (
                <button type="button" className={`${SMALL_BUTTON} mt-4`} onClick={() => void session.retry()}>
                  Повторить отправку
                </button>
              )}
              {session.snapshot?.status === 'ready' && !session.expired && (
                <form className="mt-4" onSubmit={submit}>
                  <fieldset disabled={!session.canSubmit} className="min-w-0 space-y-4">
                    <div>
                      <label htmlFor="narrator-event-text" className="block text-sm font-medium text-stone-100">Что происходит в зале?</label>
                      <textarea
                        id="narrator-event-text"
                        value={event}
                        placeholder="Сквозь трещину в своде падает луч света. На пьедестале блестит реликвия…"
                        required
                        onChange={(change) => setEvent(change.target.value)}
                        maxLength={NARRATOR_EVENT_MAX_LENGTH}
                        rows={3}
                        className="mt-2 block w-full resize-y rounded-xl border border-white/20 bg-black/25 px-3 py-2.5 text-sm leading-relaxed text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-200 disabled:opacity-60"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2" aria-label="Готовые события">
                      {PRESETS.map((preset, index) => (
                        <button key={preset.title} type="button" className={SMALL_BUTTON} onClick={() => applyPreset(preset)}>
                          {manual ? preset.title : ['Тишина', 'Луч света', 'Скрежет', 'Свет и скрежет'][index]}
                        </button>
                      ))}
                      {canOpenExit && (
                        <button type="button" className={SMALL_BUTTON} onClick={() => applyPreset(EXIT_PRESET)}>
                          {EXIT_PRESET.title}
                        </button>
                      )}
                    </div>
                    <label className="flex items-center gap-2 text-sm text-stone-300">
                      <input type="checkbox" checked={manual} onChange={e => setManual(e.target.checked)} className="size-4 accent-amber-200" />
                      Ручной режим без ИИ
                    </label>
                    {manual && <fieldset className="grid gap-3 sm:grid-cols-2">
                      <legend className="mb-2 text-sm text-stone-200">Какие сигналы получает герой?</legend>
                      <label className="grid gap-2 text-sm">
                        <span className="flex justify-between">Награда <span className="tabular-nums text-amber-200">{reward}%</span></span>
                        <input type="range" min={0} max={100} value={reward} aria-label="Награда"
                          onChange={e => setReward(e.target.valueAsNumber)} className="w-full accent-amber-200" />
                      </label>
                      <label className="grid gap-2 text-sm">
                        <span className="flex justify-between">Тревога <span className="tabular-nums text-amber-200">{warning}%</span></span>
                        <input type="range" min={0} max={100} value={warning} aria-label="Тревога"
                          onChange={e => setWarning(e.target.valueAsNumber)} className="w-full accent-amber-200" />
                      </label>
                    </fieldset>}
                    {manual && canOpenExit && (
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={exitOpen === 1} onChange={(change) => setExitOpen(change.target.checked ? 1 : 0)} className="size-4 accent-amber-200" />
                        Выход открывается
                      </label>
                    )}
                    {world?.exit === 'sealed' && !canOpenExit && (
                      <p className="text-xs text-stone-300">Выход можно открыть с {NARRATOR_EXIT_MIN_TURN}-го хода.</p>
                    )}
                    {world?.exit === 'open' && <p className="text-sm text-amber-100">Выход открыт. Чтобы выйти, герою нужно отступить. Попробуй добавить тревожный звук.</p>}
                    <button type="submit" className={PRIMARY_BUTTON} disabled={!event.trim() || !session.canSubmit}>
                      Передать ход герою
                    </button>
                  </fieldset>
                </form>
              )}
            </section>}
          </div>

          <aside className={`${PANEL} p-5 sm:p-6`} aria-labelledby="narrator-journal">
            <h2 id="narrator-journal" className={HEADING}>Журнал ходов</h2>
            {turns.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-stone-300">Здесь появятся действия героя и данные симуляции.</p>
            ) : (
              <ol className="mt-4">
                {[...turns].reverse().map((turn, index) => (
                  <JournalEntry key={turn.turnId} turn={turn} number={turns.length - index} />
                ))}
              </ol>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}

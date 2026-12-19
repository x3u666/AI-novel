'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, Feather, Home, LoaderCircle, RotateCcw, Send, Sparkles } from 'lucide-react';
import { GameBackground } from '@/components/game/GameBackground';
import { NarrativePanel } from '@/components/game/NarrativePanel';
import { MOOD_LABELS, NARRATOR_EVENT_MAX_LENGTH, type NarratorTurn } from '@/lib/narrator-mode';
import type { useNarratorSession } from './use-narrator-session';

type Props = { session: ReturnType<typeof useNarratorSession>; onClassic: () => void };
const gold = '#dfba73';
const FlyPortrait = dynamic(() => import('./fly/portrait'), { ssr: false });

const scales = [
  ['interest', 'Интерес', 'bg-teal-300'],
  ['anxiety', 'Тревога', 'bg-rose-300'],
  ['tension', 'Напряжение', 'bg-[#dfba73]'],
] as const;

function HeroState({ turn, previous }: { turn: NarratorTurn; previous?: NarratorTurn }) {
  const [expanded, setExpanded] = useState(false);
  const name = turn.plan?.heroName ?? 'Герой';
  return (
    <section aria-label="Состояние героя" className="shrink-0 border-b border-white/10 bg-gradient-to-b from-amber-200/5 to-transparent px-4 md:px-6">
      <div aria-hidden className="pointer-events-none mx-auto mt-1 h-[clamp(4rem,13dvh,7rem)] w-full max-w-[26rem] bg-[radial-gradient(ellipse_closest-side,#ffa7351a,transparent)] md:h-[min(25dvh,21vw,15rem)]">
        <FlyPortrait mood={turn.reaction.mood} />
      </div>
      <div className="relative flex items-center gap-2 py-2 md:flex-wrap md:justify-between">
        <h2 title={name} className="min-w-0 truncate font-[family-name:var(--font-cormorant)] text-xl font-semibold md:text-2xl">{name}</h2>
        <span role="status" className="ml-auto text-sm text-[#dfba73]">{MOOD_LABELS[turn.reaction.mood]}</span>
        <button type="button" aria-label="Показатели героя" aria-expanded={expanded} aria-controls="hero-scales"
          className="flex items-center before:absolute before:inset-0 md:hidden" onClick={() => setExpanded(!expanded)}>
          <ChevronDown size={16} className={expanded ? 'rotate-180' : ''} />
        </button>
      </div>
      {turn.thought && <p aria-live="polite" className="mb-2 break-words border-l-2 border-[#dfba73]/50 pl-3 text-sm italic leading-relaxed text-[#ead4a9]">
        <span className="sr-only">Мысль героя. </span>«{turn.thought}»
      </p>}
      <div id="hero-scales" className={`${expanded ? 'grid' : 'hidden'} gap-1.5 pb-3 text-xs md:grid`}>
        {scales.map(([key, label, color]) => {
          const value = Math.round(turn.reaction[key] * 100);
          const delta = previous ? value - Math.round(previous.reaction[key] * 100) : 0;
          return (
            <div key={key} className="grid grid-cols-[6rem_1fr_3.5rem] items-center gap-2">
              <span className="text-white/80">{label}</span>
              <div aria-hidden className="h-1 overflow-hidden rounded-full bg-white/10">
                <div className={`h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500 ${color}`} style={{ width: value + '%' }} />
              </div>
              <span className="text-right tabular-nums">{value}%
                <span aria-hidden className="inline-block w-4">{delta > 0 ? '↑' : delta < 0 ? '↓' : previous ? '→' : ''}</span>
                {previous && <span className="sr-only">{delta > 0 ? ' выросло' : delta < 0 ? ' снизилось' : ' без изменений'}</span>}
              </span>
            </div>
          );
        })}
        <p className="text-white/60">Игровые оценки{previous && ' · стрелки показывают изменение за ход'}</p>
      </div>
    </section>
  );
}

export function FreeStory({ session, onClassic }: Props) {
  const [draft, setDraft] = useState('');
  const [notes, setNotes] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const turns = session.snapshot?.turns ?? [];
  const last = turns.at(-1);
  const initial = !turns.length;
  const failed = session.snapshot?.status === 'failed';
  const busy = session.loading || session.working || session.checking ||
    session.snapshot?.status === 'starting' || (session.hasPending && !session.canRetry);
  const available = !busy && (!session.hasSession || session.canSubmit);

  // Persist the opening while the first graph compiles. Submit it once ready.
  useEffect(() => {
    const opening = session.opening;
    if (!initial || !opening || !session.canSubmit) return;
    const timer = setTimeout(() => {
      void session.submitTurn({ event: opening, free: true }).then(ok => setDraft(ok ? '' : opening));
    }, 0);
    return () => clearTimeout(timer);
  }, [initial, session]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns.length, notes]);

  async function submit() {
    const event = draft.trim();
    if (!available || !event) return;
    if (!session.hasSession) await session.start(event);
    else if (await session.submitTurn({ event, free: true })) setDraft('');
  }

  const status = session.snapshot?.isRestoring ? 'Восстанавливаем историю…'
    : session.snapshot?.status === 'starting' ? 'Готовим первую сцену…'
    : session.loading || session.checking ? 'Открываем историю…' : 'Герой принимает решение…';
  const composer = (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {session.error && <p role="alert" className="text-sm text-amber-200">{session.error}</p>}
      {failed && <p role="alert">Симуляция остановилась. Начни новую историю.</p>}
      {busy && <p role="status" className="flex items-center gap-2 text-sm text-amber-200">
        <LoaderCircle size={16} className="motion-safe:animate-spin" />{status}
      </p>}
      {session.canRetry && <button type="button" className="text-sm underline" onClick={() => void session.retry()}>Повторить отправку</button>}
      <div className="rounded-2xl border border-white/15 bg-black/25 p-3 focus-within:border-[#dfba73]/70 sm:p-4">
        <textarea aria-label={initial ? 'Начальная ситуация' : 'Следующее событие'}
          placeholder={initial ? 'На заброшенном маяке радистка Вера ловит сигнал с корабля, исчезнувшего двадцать лет назад…' : 'Что происходит дальше?'}
          rows={initial ? 5 : 2} maxLength={NARRATOR_EVENT_MAX_LENGTH} disabled={!available}
          value={draft || session.opening || session.pendingEvent || ''} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          className="block w-full resize-none bg-transparent text-base leading-relaxed text-white outline-none placeholder:text-white/45" />
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-xs tabular-nums text-white/50">{draft.length} / {NARRATOR_EVENT_MAX_LENGTH}</span>
          <button type="submit" disabled={!available || !draft.trim()}
            className="flex items-center gap-2 rounded-xl bg-[#dfba73] px-4 py-2.5 text-sm font-semibold text-[#241904] hover:bg-amber-200 disabled:opacity-45">
            {initial ? 'Начать историю' : 'Передать ход'} <Send size={15} />
          </button>
        </div>
      </div>
    </form>
  );
  return (
    <div className="relative h-dvh overflow-hidden text-stone-100">
      <GameBackground narratorId="knight" accentColor={gold} />
      <div className="relative z-10 flex h-full flex-col bg-black/30">
        <header className="flex shrink-0 items-center gap-3 border-b border-white/10 bg-black/30 px-4 py-3 text-sm text-white/75 sm:px-6">
          <Feather size={18} color={gold} /><span className="mr-auto hidden sm:block">Ты — рассказчик</span>
          {last && <button className="flex items-center gap-2 hover:text-white" aria-expanded={notes} onClick={() => setNotes(!notes)}>
            <BookOpen size={16} />Память</button>}
          {session.hasSession && <button disabled={busy && !session.error} className="flex items-center gap-2 hover:text-white disabled:opacity-40"
            onClick={() => {
              if (session.expired || confirm('Удалить эту историю и начать новую?')) {
                void session.end(); setDraft(''); setNotes(false);
              }
            }}><RotateCcw size={15} />Заново</button>}
          <Link className="ml-auto flex items-center gap-2 hover:text-white sm:ml-2" href="/"><Home size={16} />В меню</Link>
        </header>
        {initial ? (
          <main className="flex flex-1 overflow-y-auto p-5">
            <section className="m-auto w-full max-w-2xl py-5">
              <div className="mb-6 flex items-center justify-center gap-4 text-[#dfba73]">
                <span className="h-px w-20 bg-gradient-to-r from-transparent to-current" /><Sparkles size={22} />
                <span className="h-px w-20 bg-gradient-to-l from-transparent to-current" />
              </div>
              <h1 className="text-center font-[family-name:var(--font-cormorant)] text-4xl font-semibold sm:text-6xl">С чего всё начнётся?</h1>
              <p className="mx-auto mb-7 mt-4 max-w-md text-center leading-relaxed text-white/65">Представь героя, место и первое событие. Ты задаёшь обстоятельства, а герой сам решает, как поступить.</p>
              {composer}
              {!session.hasSession && !busy && <div className="mt-6 text-center">
                <button onClick={onClassic} className="text-sm text-[#dfba73] hover:underline">Открыть готовую историю «Реликвия»</button>
              </div>}
            </section>
          </main>
        ) : (
          <main className="relative flex min-h-0 flex-1 flex-col md:flex-row">
            <section className="min-h-0 flex-1 overflow-hidden break-words border-white/10 md:w-[60%] md:max-w-[900px] md:flex-none md:border-r">
              <NarrativePanel currentChapter={1} decisions={[]} accentColor={gold} followWidth
                blocks={turns.map(t => ({ id: t.turnId, content: t.sceneText, type: 'narration', timestamp: 0 }))} />
            </section>
            <section className="flex min-h-0 min-w-0 flex-col overflow-y-auto max-md:max-h-[72dvh] border-t border-white/10 bg-black/15 md:flex-1 md:border-0">
              {last && <HeroState turn={last} previous={turns.at(-2)} />}
              <h2 className="hidden shrink-0 items-center gap-2 px-6 pt-2 text-sm text-white/70 md:flex"><Feather size={16} />События · {turns.length}</h2>
              <div ref={log} className="hidden min-h-20 flex-1 space-y-5 overflow-y-auto px-6 py-3 md:block">
                {turns.map((t, i) => <div key={t.turnId} className="break-words text-sm leading-relaxed">
                  <p className="mb-2 text-xs text-white/65">{i === 0 ? 'Завязка' : 'Ход ' + (i + 1)} · {MOOD_LABELS[t.reaction.mood]}</p>
                  <p className="whitespace-pre-wrap rounded-xl border border-white/10 bg-white/5 p-3">{t.event}</p>
                  <p className="mt-3 border-l border-[#dfba73]/50 pl-3 text-[#ead4a9]">{t.plan?.[t.action]}</p>
                </div>)}
              </div>
              <div className="shrink-0 p-3 md:px-5">{composer}</div>
            </section>
            {notes && <aside className="absolute inset-y-0 right-0 w-full max-w-lg overflow-y-auto border-l border-white/15 bg-[#18150f] p-6 shadow-2xl">
              <button onClick={() => setNotes(false)} className="float-right text-sm text-[#dfba73]">Закрыть</button>
              <h2 className="mb-5 text-xl">Память истории</h2>
              <div className="space-y-4 break-words text-sm leading-7 text-white/80">
                <h3 className="text-[#dfba73]">Завязка</h3><p>{turns[0].event}</p>
                <h3 className="text-[#dfba73]">К текущему ходу</h3><p>{last?.plan?.memory}</p>
                <h3 className="text-[#dfba73]">Последний поступок</h3><p>{last?.plan?.[last.action]}</p>
                {last?.intensity && <details>
                  <summary className="cursor-pointer text-[#dfba73]">Как герой воспринял событие</summary>
                  <div className="mt-2 text-sm leading-6 tabular-nums">
                    <p>Награда {last.intensity.reward}% · Угроза {last.intensity.warning}%</p>
                    <p>Напряжение после хода {Math.round(last.reaction.tension * 100)}%</p>
                    {!!last.warningBoost && <p>Напряжение с прошлого хода усилило сигнал угрозы на{' '}
                      {(last.warningBoost * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%.</p>}
                  </div>
                </details>}
                <details><summary className="cursor-pointer text-[#dfba73]">Все события</summary>
                  {turns.map(t => <p key={t.turnId} className="mt-3">
                    <span className="block text-xs text-[#dfba73]">{MOOD_LABELS[t.reaction.mood]}</span>{t.event}
                    {t.thought && <span className="block italic text-[#ead4a9]">«{t.thought}»</span>}
                  </p>)}
                </details>
              </div>
            </aside>}
          </main>
        )}
      </div>
    </div>
  );
}

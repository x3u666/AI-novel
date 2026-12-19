import { useState, type ReactNode } from 'react';
import { Activity, BrainCircuit, ChevronLeft, ChevronRight, Timer, X, Zap } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { explainAction, MOOD_LABELS, type NarratorTurn } from '@/lib/narrator-mode';
import { ActivityChart } from './activity-chart';

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const actions = { wait: 'Наблюдение', approach: 'Инициатива', withdraw: 'Защита' };
const iconButton = 'grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-stone-300 hover:bg-white/10 hover:text-white disabled:cursor-default disabled:opacity-30';

function Measurements({ turn }: { turn: NarratorTurn }) {
  const values = [
    { label: 'Активные нейроны', value: turn.activity?.activeNeurons, icon: BrainCircuit },
    { label: 'Импульсы сети', value: turn.activity?.networkSpikes, icon: Zap },
    { label: 'Расчёт сети', value: turn.elapsedMs >= 1000 ? turn.elapsedMs / 1000 : turn.elapsedMs,
      icon: Timer, unit: turn.elapsedMs >= 1000 ? 'с' : 'мс' },
  ];
  return (
    <dl className="grid grid-cols-3 divide-x divide-white/10 border-y border-white/10 bg-white/[0.025] py-3 text-center">
      {values.map(({ label, value, icon: Icon, unit }) => (
        <div key={label} className="flex flex-col items-center justify-between gap-1">
          <dt className="flex items-center gap-1.5 px-1 text-xs text-stone-300">
            <Icon className="hidden text-[var(--gold)] sm:block" size={14} />{label}
          </dt>
          <dd className="text-base font-medium tabular-nums text-amber-50 sm:text-2xl">
            {value === undefined ? '—' : format.format(value)}
            {unit && <span className="text-xs text-stone-300"> {unit}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Decision({ turn }: { turn: NarratorTurn }) {
  const scores = turn.activity?.scores;
  const { interest, anxiety, tension, mood } = turn.reaction;
  return (
    <section className="space-y-3 break-words border-t border-white/10 pt-4 text-sm leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="font-[family-name:var(--font-cormorant)] text-2xl font-semibold">Решение героя</h3>
        <span className="text-[var(--gold)]">{MOOD_LABELS[mood]}</span>
      </div>
      <p className="text-stone-300">{turn.event}</p>
      <p className="border-l-2 border-[var(--gold)] pl-3 text-amber-100">
        <span className="font-semibold">{actions[turn.action]}</span> · {turn.plan?.[turn.action]}
      </p>
      <div className="space-y-1">
        {scores && <p className="text-xs tabular-nums text-stone-300">
          Баллы после калибровки · Награда {format.format(scores.reward)} · Угроза {format.format(scores.warning)}
        </p>}
        <p>{explainAction(turn)}</p>
      </div>
      <details className="border-t border-white/10 pt-3">
        <summary className="cursor-pointer text-[var(--gold)]">Как читать показатели</summary>
        <div className="mt-3 space-y-3 text-stone-300">
          <p>За {turn.endMs - turn.startMs} мс модельного времени каждый активный нейрон учтён один раз.
            Один нейрон может дать несколько импульсов. Расчёт сети занял {format.format(turn.elapsedMs)} мс без ожидания текста.</p>
          <p>Внешний источник подал {format.format(turn.sourceEvents)} сигналов. Они считаются отдельно.
            Вне входных нейронов сеть дала {format.format(turn.indirectSpikes)} импульсов.</p>
          {turn.intensity && <p>Сила сигналов в событии · Награда {turn.intensity.reward}% · Угроза {turn.intensity.warning}%.
            {!!turn.warningBoost && <> Напряжение с прошлого хода усилило угрозу на {format.format(turn.warningBoost * 100)}% от исходной силы.</>}
          </p>}
          <p>В каждой группе график показывает, сколько нейронов сработало хотя бы раз.
            {turn.intensity
              ? ' Группы по-разному реагируют на одну и ту же силу сигнала. Для сравнения игра переводит их отклики в баллы по отдельным шкалам от 0 до 100.'
              : ' В этом раннем ходе игра сравнивала число сработавших нейронов напрямую.'}</p>
          <p>Игровые оценки · Интерес {Math.round(interest * 100)}% · Тревога {Math.round(anxiety * 100)}% · Напряжение {Math.round(tension * 100)}%.
            {' '}Первые две шкалы показывают долю активных нейронов в группах. Напряжение учитывает и предыдущие ходы.</p>
        </div>
      </details>
    </section>
  );
}

function ActivityView({ turns }: { turns: NarratorTurn[] }) {
  // Follow incoming turns only while viewing the latest one.
  const [selected, setSelected] = useState<number | null>(null);
  const last = turns.length - 1;
  const index = selected ?? last;
  const turn = turns[index];
  const select = (i: number) => setSelected(i === last ? null : i);

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 pl-4 pr-14 sm:py-4 sm:pl-7 sm:pr-16">
        <div>
          <DialogTitle className="font-[family-name:var(--font-cormorant)] text-2xl font-semibold sm:text-3xl">
            Активность мозга
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs text-[var(--gold)]">
            FlyWire v783 · {turn.startMs}–{turn.endMs} мс<span className="hidden sm:inline"> симуляции</span>
          </DialogDescription>
        </div>
        <div className="flex items-center gap-1 rounded-full border border-white/15">
          <button type="button" className={iconButton} disabled={!index} aria-label="Предыдущий ход" onClick={() => select(index - 1)}><ChevronLeft size={17} /></button>
          <span aria-live="polite" className="text-sm tabular-nums">Ход {index + 1} из {turns.length}</span>
          <button type="button" className={iconButton} disabled={index === last} aria-label="Следующий ход" onClick={() => select(index + 1)}><ChevronRight size={17} /></button>
        </div>
        <DialogClose aria-label="Закрыть" className={iconButton + ' absolute right-3 top-4 sm:top-6'}><X size={20} /></DialogClose>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin] sm:[scrollbar-gutter:stable]">
        <Measurements turn={turn} />
        <div className="space-y-4 px-4 py-4 sm:px-7 sm:py-5">
          {!turn.activity && <p className="text-xs text-stone-300">Общие показатели сети появятся после восстановления партии.</p>}
          <ActivityChart turns={turns} index={index} select={select} />
          <Decision turn={turn} />
        </div>
      </div>
    </>
  );
}

export function BrainActivity({ turns, children }: { turns: NarratorTurn[]; children: ReactNode }) {
  return (
    <Dialog>
      <div className="relative mx-auto mt-1 h-[clamp(4rem,13dvh,7rem)] w-full max-w-[26rem] bg-[radial-gradient(ellipse_closest-side,#ffa7351a,transparent)] md:h-[min(25dvh,21vw,15rem)]">
        <div aria-hidden className="pointer-events-none h-full">{children}</div>
        <DialogTrigger aria-label="Открыть активность мозга" title="Открыть активность мозга"
          className="group absolute inset-0 flex cursor-pointer items-end justify-end rounded-xl focus-visible:outline-2 focus-visible:outline-amber-200">
          <span className="flex items-center gap-1.5 rounded-full border border-[#dfba73]/30 bg-[#17130d]/90 p-2 text-xs text-[#dfba73] group-hover:border-[#dfba73] group-hover:text-amber-100">
            <Activity size={16} /><span className="hidden lg:inline">Активность</span>
          </span>
        </DialogTrigger>
      </div>
      <DialogContent showCloseButton={false}
        className="h-[min(94dvh,46rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl border-[#dfba73]/30 bg-[#181510] bg-[radial-gradient(ellipse_at_top_left,#332817,transparent_55%)] p-0 text-stone-100 [--gold:#e5c181] motion-reduce:animate-none sm:max-w-[42rem]">
        <ActivityView turns={turns} />
      </DialogContent>
    </Dialog>
  );
}

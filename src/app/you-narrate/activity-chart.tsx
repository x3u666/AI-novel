import { useId, useState } from 'react';
import { READOUT_SIZE, type NarratorTurn } from '@/lib/narrator-mode';

interface Props {
  turns: NarratorTurn[];
  index: number;
  select: (index: number) => void;
}

const number = new Intl.NumberFormat('ru-RU');
const colors = ['#71dbc6', '#ff928c'];

export function ActivityChart({ turns, index, select }: Props) {
  const id = useId();
  const [showTotals, setShowTotals] = useState(false);
  const hasTotals = turns.every(t => t.activity);
  const network = showTotals && hasTotals;
  const series = network && hasTotals ? [
    { label: 'Нейроны', values: turns.map(t => t.activity!.activeNeurons) },
    { label: 'Импульсы', values: turns.map(t => t.activity!.networkSpikes) },
  ] : [
    { label: 'Награда', values: turns.map(t => t.rewardCount) },
    { label: 'Угроза', values: turns.map(t => t.warningCount) },
  ];
  const last = turns.length - 1;
  const max = network ? 4 * Math.ceil(series[1].values.reduce((a, b) => Math.max(a, b), 1) / 4) : READOUT_SIZE;
  const x = (i: number) => i * 100 / last;
  const y = (value: number) => 100 - value * 100 / max;
  const step = last < 10 ? 1 : Math.ceil(last / 6);
  const ticks = turns.map((_, i) => i).filter(i => i === last || (i % step === 0 && last - i >= step / 2));

  return (
    <section aria-label="Динамика по ходам" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border border-white/10 bg-black/25 p-1 text-xs">
          {['Каналы', 'Вся сеть'].map((name, i) => (
            <button type="button" key={name} aria-pressed={network === Boolean(i)}
              disabled={i === 1 && !hasTotals} onClick={() => setShowTotals(Boolean(i))}
              className="cursor-pointer rounded-md px-3 py-1.5 text-stone-300 hover:text-white disabled:cursor-default disabled:opacity-40 aria-pressed:bg-[#4a3b24] aria-pressed:text-amber-100">
              {name}
            </button>
          ))}
        </div>
        {last > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums sm:text-sm">
          {series.map(({ label, values }, i) => (
            <span key={label} className="flex items-center gap-1.5">
              <span className={i ? 'size-2 rotate-45' : 'size-2.5 rounded-full'} style={{ background: colors[i] }} />
              {label} <strong style={{ color: colors[i] }}>{number.format(values[index])}</strong>
              {!network && <span className="text-stone-400">/ {READOUT_SIZE}</span>}
            </span>
          ))}
        </div>}
      </div>
      {!last ? (
        <div className="space-y-4 py-2">
          {series.map(({ label, values }, i) => (
            <div key={label}>
              <div className="mb-2 flex justify-between text-sm">
                {label}
                <span style={{ color: colors[i] }}>{number.format(values[0])}{!network && ' / ' + READOUT_SIZE}</span>
              </div>
              <div className="relative h-3 overflow-hidden rounded-sm bg-white/10">
                <div className="h-full" style={{ background: colors[i], width: values[0] * 100 / max + '%' }} />
                {!network && <div className="absolute inset-0 flex">
                  {Array.from({ length: READOUT_SIZE }, (_, j) => <span key={j} className="flex-1 border-r-2 border-[#19150f]" />)}
                </div>}
              </div>
            </div>
          ))}
        </div>
      ) : <div className={`relative mb-8 mr-3 mt-6 h-[clamp(5rem,15dvh,9rem)] text-[11px] tabular-nums text-stone-400 ${network ? 'ml-12' : 'ml-7'}`}>
        {[0, 1, 2, 3, 4].map(i => (
          <div key={i} className="absolute w-full border-t border-dashed border-white/15" style={{ top: i * 25 + '%' }}>
            <span className="absolute right-full -translate-y-1/2 pr-2">{number.format(max * (4 - i) / 4)}</span>
          </div>
        ))}
        <svg aria-hidden className="absolute h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
          {series.map(({ values, label }, i) => {
            const path = values.map((value, j) => (j ? 'L' : 'M') + x(j) + ',' + y(value)).join(' ');
            return <g key={label}>
              <linearGradient id={id + i} x2="0" y2="1">
                <stop stopColor={colors[i]} stopOpacity=".17" />
                <stop offset="1" stopColor={colors[i]} stopOpacity=".01" />
              </linearGradient>
              <path d={path + ' L100,100 L0,100 Z'} fill={`url(#${id + i})`} />
              <path d={path} vectorEffect="non-scaling-stroke" stroke={colors[i]} strokeWidth="2"
                strokeLinejoin="round" fill="none" strokeDasharray={i ? '6 3' : undefined} />
            </g>;
          })}
        </svg>
        <div className="absolute inset-y-0 w-px bg-amber-100/60" style={{ left: x(index) + '%' }} />
        {series.map(({ values, label }, i) => (last < 18 ? values.map((_, j) => j) : [index]).map(j => (
          <span key={label + j} className={`absolute -translate-x-1/2 -translate-y-1/2 border border-[#19150f] ${i ? 'rotate-45' : 'rounded-full'}`}
            style={{ left: x(j) + '%', top: y(values[j]) + '%', background: colors[i],
              width: (j === index ? 12 : 8) - i * 2, aspectRatio: 1,
              boxShadow: j === index ? '0 0 0 4px ' + colors[i] + '26' : undefined }} />
        )))}
        {ticks.map(i => <span key={i} className="absolute top-full mt-2 -translate-x-1/2" style={{ left: x(i) + '%' }}>{i + 1}</span>)}
        <input type="range" min={1} max={turns.length} value={index + 1}
          aria-label="Выбрать ход на графике"
          aria-valuetext={`Ход ${index + 1}. ` + series.map(s => s.label + ' ' + s.values[index]).join(', ')}
          onChange={event => select(event.target.valueAsNumber - 1)}
          className="absolute -inset-x-2 -inset-y-2 h-[calc(100%+1rem)] w-[calc(100%+1rem)] cursor-ew-resize appearance-none bg-transparent focus-visible:outline-2 focus-visible:outline-amber-200 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:opacity-0" />
      </div>}
      <p className="text-center text-xs text-stone-400">{last
        ? 'Выбери ход на графике, чтобы посмотреть его разбор.'
        : 'Со второго хода здесь будет график по всей истории.'}</p>
    </section>
  );
}

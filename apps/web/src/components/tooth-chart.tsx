'use client';

import {
  byListOrder,
  PERMANENT_TEETH,
  type ChartEntry,
  type ToothPosition,
} from '@dental/contracts';
import { useState } from 'react';
import { describeTooth, surfaceLayout, toothView, type Area } from '../lib/chart';
import { lookOf } from '../lib/finding-looks';
import { treatmentFirst } from '../lib/teeth3d/appearance';
import messages from '../messages/en.json';
import { codeName } from './finding-select';
import { ToothChart3D } from './tooth-chart-3d';

/**
 * The permanent dentition as five-area tooth diagrams, upper arch above lower, from the
 * clinician's view. Surfaces are coloured by state; whole-tooth states show as a short label.
 */

const t = messages.sessions;

const AREAS: Record<Area, string> = {
  top: '8,8 48,8 36,20 20,20',
  bottom: '8,48 48,48 36,36 20,36',
  left: '8,8 20,20 20,36 8,48',
  right: '48,8 48,48 36,36 36,20',
  center: '20,20 36,20 36,36 20,36',
};

interface ToothChartProps {
  entries: ChartEntry[];
  /** How teeth stand in the 3D model. */
  positions?: ToothPosition[];
  /** What to show first. */
  first?: 'diagram' | 'model';
  selected?: string | null;
  onSelect?: (tooth: string) => void;
}

/** The chart as a diagram, or on a 3D model. Both show the same entries and selection. */
export function ToothChart({ first = 'diagram', ...props }: ToothChartProps) {
  const [mode, setMode] = useState(first);
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t.model.show} className="flex gap-1">
        {(['diagram', 'model'] as const).map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={mode === each}
            onClick={() => setMode(each)}
            className={`h-10 rounded-full px-5 text-sm font-medium ${
              mode === each ? 'bg-brand-600 text-white' : 'bg-slate-100 hover:bg-brand-100'
            }`}
          >
            {t.model[each]}
          </button>
        ))}
      </div>
      {mode === 'diagram' ? <ToothDiagram {...props} /> : <ToothChart3D {...props} />}
    </div>
  );
}

function ToothDiagram({ entries, selected, onSelect }: ToothChartProps) {
  return (
    <div className="flex flex-col gap-2 overflow-x-auto">
      <div className="flex justify-between text-xs uppercase tracking-wide text-neutral-500">
        <span>{t.patientRight}</span>
        <span>{t.patientLeft}</span>
      </div>
      <Arch teeth={PERMANENT_TEETH.upper} upper {...{ entries, selected, onSelect }} />
      <Arch teeth={PERMANENT_TEETH.lower} upper={false} {...{ entries, selected, onSelect }} />
      <Legend entries={entries} />
    </div>
  );
}

function Arch({
  teeth,
  upper,
  entries,
  selected,
  onSelect,
}: {
  teeth: readonly string[];
  upper: boolean;
  entries: ChartEntry[];
  selected?: string | null;
  onSelect?: (tooth: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={upper ? t.upper : t.lower}
      className="flex min-w-max justify-center gap-0.5"
    >
      {teeth.map((tooth, index) => (
        <div key={tooth} className={`flex ${index === 8 ? 'ml-3' : ''}`}>
          <Tooth
            tooth={tooth}
            upper={upper}
            entries={entries}
            selected={selected === tooth}
            onSelect={onSelect}
          />
        </div>
      ))}
    </div>
  );
}

function Tooth({
  tooth,
  upper,
  entries,
  selected,
  onSelect,
}: {
  tooth: string;
  upper: boolean;
  entries: ChartEntry[];
  selected: boolean;
  onSelect?: (tooth: string) => void;
}) {
  const view = toothView(entries, tooth);
  const layout = surfaceLayout(tooth);
  const has = (state: string) => view.tooth.some((entry) => entry.state === state);
  const missing = has('missing');
  const [first, ...more] = view.tooth;
  const number = <span className="text-xs font-medium text-neutral-600">{tooth}</span>;

  return (
    <button
      type="button"
      onClick={() => onSelect?.(tooth)}
      disabled={!onSelect}
      aria-pressed={selected}
      aria-label={describeTooth(tooth, view, codeName)}
      className={`flex flex-col items-center rounded-md px-0.5 py-1 ${
        selected ? 'bg-sky-100 ring-2 ring-sky-600' : onSelect ? 'hover:bg-neutral-100' : ''
      }`}
    >
      {upper && number}
      <svg width="44" height="44" viewBox="4 4 48 48" aria-hidden="true">
        {(Object.keys(AREAS) as Area[]).map((area) => {
          // A problem shows over the treatment on the same surface.
          const state = treatmentFirst(view.surfaces[layout[area]] ?? []).at(-1)?.state;
          return (
            <polygon
              key={area}
              points={AREAS[area]}
              fill={missing ? '#e5e5e5' : state ? lookOf(state).color : '#ffffff'}
              stroke="#737373"
              strokeWidth="1"
            />
          );
        })}
        {missing && <path d="M10 10 L46 46 M46 10 L10 46" stroke="#525252" strokeWidth="2.5" />}
        {has('crown') && (
          <rect
            x="6"
            y="6"
            width="44"
            height="44"
            rx="4"
            fill="none"
            stroke="#d97706"
            strokeWidth="3"
          />
        )}
      </svg>
      <span className="h-4 text-[11px] font-semibold leading-4 text-neutral-800">
        {first && !missing
          ? `${lookOf(first.state).short}${more.length ? ` +${more.length}` : ''}`
          : ''}
      </span>
      {!upper && number}
    </button>
  );
}

/** What the colours and short names on this chart mean. */
function Legend({ entries }: { entries: ChartEntry[] }) {
  const states = [...new Set([...entries].sort(byListOrder).map((entry) => entry.state))];
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600">
      {states.map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span
            className="inline-block size-3 rounded-sm"
            style={{ background: lookOf(state).color }}
          />
          <span className="font-semibold">{lookOf(state).short}</span> {codeName(state)}
        </li>
      ))}
    </ul>
  );
}

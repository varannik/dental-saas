'use client';

import {
  FINDINGS,
  MAX_TIP,
  PERMANENT_TEETH,
  surfacesOf,
  TOOTH_LEVELS,
  type ToothLevel,
  type ToothPosition,
} from '@dental/contracts';
import {
  lineDecision,
  lineProblem,
  type Draft,
  type FindingLine,
  type PositionLine,
} from '../lib/review';
import messages from '../messages/en.json';
import { codeName, FindingSelect } from './finding-select';
import { Icon } from './icons';
import { inputClass } from './patient-form';

/** The list beside the model: one card per line of the draft, with its answer and its editor. */

const t = messages.studio;
const TEETH: string[] = [...PERMANENT_TEETH.upper, ...PERMANENT_TEETH.lower];

export function positionText({ tip, level }: Pick<ToothPosition, 'tip' | 'level'>): string {
  const lean =
    tip === 0
      ? t.lean.none
      : t.lean[tip > 0 ? 'front' : 'back'].replace('{degrees}', String(Math.abs(tip)));
  return `${t.levels[level]}, ${lean}`;
}

/** What the dentist wrote, for something the list does not name. */
export const lineName = ({ code, note }: Pick<FindingLine, 'code' | 'note'>) =>
  (code === 'other' && note.trim()) || codeName(code);

type Line = FindingLine | PositionLine;
const isFinding = (line: Line): line is FindingLine => 'code' in line;

const pill =
  'flex h-10 items-center gap-1 rounded-full px-3 text-sm font-semibold disabled:opacity-50';

export function ReviewLine({
  line,
  draft,
  open,
  editable,
  onOpen,
  onChange,
  onRemove,
}: {
  line: Line;
  draft: Draft;
  open: boolean;
  editable: boolean;
  onOpen: (open: boolean) => void;
  onChange: (change: Partial<FindingLine> & Partial<PositionLine>) => void;
  onRemove: () => void;
}) {
  const decision = lineDecision(line);
  const problem = editable ? lineProblem(line, draft) : null;
  const { suggestion } = line;
  const what = isFinding(line) ? lineName(line) : t.position;
  const name = `${t.selected.replace('{tooth}', line.tooth)}: ${what}`;
  const changed =
    suggestion !== null &&
    line.status === 'open' &&
    lineDecision({ ...line, status: 'kept' }) === 'corrected';

  return (
    <li
      aria-label={name}
      data-status={decision}
      className={`rounded-2xl p-4 ${open ? 'panel-deep' : 'bg-slate-50'}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
        className="flex w-full items-start gap-3 text-left"
      >
        <span
          className={`rounded-xl px-2.5 py-1.5 font-semibold tabular-nums ${
            open ? 'bg-glow text-brand-950' : 'bg-brand-100 text-brand-700'
          }`}
        >
          {line.tooth}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`font-semibold ${line.status === 'rejected' ? 'line-through' : ''}`}>
            {what}
            {isFinding(line) && line.surfaces.length > 0 && ` ${line.surfaces.join('')}`}
          </span>
          {!isFinding(line) && <span className="text-sm">{positionText(line)}</span>}
          {suggestion && 'note' in suggestion && suggestion.note && (
            <span className={`text-sm ${open ? 'text-brand-100' : 'text-neutral-600'}`}>
              {suggestion.note}
            </span>
          )}
        </span>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
            decision === 'open'
              ? 'bg-violet-100 text-violet-900'
              : decision === 'rejected'
                ? 'bg-slate-200 text-slate-700'
                : 'bg-emerald-100 text-emerald-900'
          }`}
        >
          {decision === 'open' && suggestion
            ? messages.xrays.certainty[suggestion.certainty]
            : t.statuses[decision]}
        </span>
      </button>

      {open && editable && line.status !== 'rejected' && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {t.tooth}
            <select
              className={`${inputClass} text-neutral-900`}
              value={line.tooth}
              onChange={(event) => {
                const tooth = event.target.value;
                onChange({
                  tooth,
                  ...(isFinding(line)
                    ? { surfaces: line.surfaces.filter((each) => surfacesOf(tooth).includes(each)) }
                    : {}),
                });
              }}
            >
              {/* The AI may name a baby tooth, which the model does not have. */}
              {(TEETH.includes(line.tooth) ? TEETH : [line.tooth, ...TEETH]).map((tooth) => (
                <option key={tooth}>{tooth}</option>
              ))}
            </select>
          </label>
          {isFinding(line) ? (
            <>
              <label className="flex flex-col gap-1 text-sm">
                {t.finding}
                <FindingSelect
                  className={`${inputClass} text-neutral-900`}
                  value={line.code}
                  onChange={(code) =>
                    onChange({
                      code,
                      surfaces: FINDINGS[code].scope === 'tooth' ? [] : line.surfaces,
                    })
                  }
                />
              </label>
              {FINDINGS[line.code].scope !== 'tooth' && (
                <fieldset className="col-span-2">
                  <legend className="mb-1 text-sm">{t.surfaces}</legend>
                  <div className="flex flex-wrap gap-2">
                    {surfacesOf(line.tooth).map((surface) => {
                      const on = line.surfaces.includes(surface);
                      return (
                        <button
                          key={surface}
                          type="button"
                          aria-pressed={on}
                          aria-label={messages.sessions.surfaceNames[surface]}
                          title={messages.sessions.surfaceNames[surface]}
                          onClick={() =>
                            onChange({
                              surfaces: on
                                ? line.surfaces.filter((each) => each !== surface)
                                : [...line.surfaces, surface],
                            })
                          }
                          className={`size-11 rounded-full font-semibold ${
                            on ? 'bg-glow text-brand-950' : 'bg-white/15 hover:bg-white/25'
                          }`}
                        >
                          {surface}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              <label className="col-span-2 flex flex-col gap-1 text-sm">
                {t.note}
                <input
                  className={`${inputClass} text-neutral-900`}
                  maxLength={300}
                  value={line.note}
                  onChange={(event) => onChange({ note: event.target.value })}
                />
              </label>
            </>
          ) : (
            <>
              <label className="flex flex-col gap-1 text-sm">
                {t.level}
                <select
                  className={`${inputClass} text-neutral-900`}
                  value={line.level}
                  onChange={(event) => onChange({ level: event.target.value as ToothLevel })}
                >
                  {TOOTH_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {t.levels[level]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-sm">
                {t.tip}
                <input
                  type="range"
                  className="accent-glow"
                  min={-MAX_TIP}
                  max={MAX_TIP}
                  value={line.tip}
                  aria-valuetext={positionText(line)}
                  onChange={(event) => onChange({ tip: Number(event.target.value) })}
                />
                <span aria-hidden="true" className="flex justify-between text-xs text-brand-100">
                  <span>{t.awayFromMidline}</span>
                  <span className="tabular-nums">{line.tip}°</span>
                  <span>{t.toMidline}</span>
                </span>
              </label>
            </>
          )}
        </div>
      )}

      {problem && problem !== 'open' && (
        <p className={`mt-3 text-sm font-medium ${open ? 'text-amber-200' : 'text-amber-900'}`}>
          {t.problems[problem]}
        </p>
      )}

      {editable && (
        <div className="mt-3 flex flex-wrap gap-2">
          {line.status === 'open' && (
            <>
              <button
                type="button"
                className={`${pill} bg-emerald-700 text-white hover:bg-emerald-800`}
                onClick={() => {
                  onChange({ status: 'kept' });
                  // Approving is not enough while something is still to be chosen.
                  onOpen(problem !== null && problem !== 'open');
                }}
              >
                <Icon name="check" className="size-4" />
                {changed ? t.keepChange : t.approve}
              </button>
              <button
                type="button"
                className={`${pill} bg-white text-neutral-900 ring-1 ring-neutral-300 hover:bg-neutral-100`}
                onClick={() => {
                  onChange({ status: 'rejected' });
                  onOpen(false);
                }}
              >
                <Icon name="cross" className="size-4" />
                {t.reject}
              </button>
            </>
          )}
          {line.status !== 'open' && suggestion && (
            <button
              type="button"
              className={`${pill} bg-white text-neutral-900 ring-1 ring-neutral-300 hover:bg-neutral-100`}
              onClick={() => onChange({ status: 'open' })}
            >
              {t.undo}
            </button>
          )}
          {!suggestion && (
            <button
              type="button"
              className={`${pill} bg-white text-neutral-900 ring-1 ring-neutral-300 hover:bg-neutral-100`}
              onClick={onRemove}
            >
              {t.remove}
            </button>
          )}
          {line.status !== 'rejected' && (
            <button
              type="button"
              className={`${pill} ${open ? 'bg-white/15 hover:bg-white/25' : 'hover:bg-slate-200'}`}
              onClick={() => onOpen(!open)}
            >
              <Icon name="edit" className="size-4" />
              {open ? t.close : t.change}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

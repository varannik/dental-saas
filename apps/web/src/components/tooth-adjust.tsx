'use client';

import {
  ADJUSTMENT_LIMITS,
  isGap,
  type ChartEntry,
  type ToothAdjustment,
  type ToothPosition,
} from '@dental/contracts';
import { useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { newIdempotencyKey } from '../lib/patients';
import { useSession } from '../lib/session';
import { DRAG_MODES, shownAdjustment, tidy, type DragMode } from '../lib/teeth3d/placing';
import messages from '../messages/en.json';
import { Icon } from './icons';
import type { Adjusting } from './tooth-chart-3d';

/**
 * Changing how a tooth looks in the 3D model during a visit (ADR 0015): by dragging it, or with
 * sliders. Nothing is kept until it is saved, and then with who did it and when.
 */

const t = messages.sessions.adjust;

const PLACE = ['along', 'out', 'rise', 'tip', 'turn'] as const;
const SHAPE = ['crownWidth', 'crownHeight', 'rootLength'] as const;
const UNIT: Record<keyof ToothAdjustment, string> = {
  ...{ along: ' mm', out: ' mm', rise: ' mm', tip: '°', turn: '°' },
  ...{ crownWidth: '%', crownHeight: '%', rootLength: '%' },
};
const button =
  'flex h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold disabled:opacity-50';

export function useToothAdjust({
  sessionId,
  tooth,
  entries,
  positions,
  allowed,
  onSaved,
}: {
  sessionId: string;
  tooth: string | null;
  entries: ChartEntry[];
  positions: ToothPosition[];
  /** The visit is open and the user may change the model. */
  allowed: boolean;
  onSaved: () => Promise<void>;
}) {
  const { authed } = useSession();
  const [held, setHeld] = useState<{ tooth: string; start: ToothAdjustment } | null>(null);
  const [draft, setDraft] = useState<ToothAdjustment | null>(null);
  const [mode, setMode] = useState<DragMode>('move');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = useRef<ToothAdjustment | null>(null);

  // Choosing another tooth lets go of this one.
  if (held && held.tooth !== tooth) setHeld(null);
  const gone = entries.some((entry) => entry.tooth === tooth && isGap(entry.state));
  // A visit can be completed, or a tooth charted as missing, while this is open.
  const active = allowed && held !== null && held.tooth === tooth && !gone ? held : null;
  const changed =
    active !== null && draft !== null && JSON.stringify(draft) !== JSON.stringify(active.start);

  const shown = useMemo(() => {
    if (!active || !draft || !changed) return positions;
    const { tip, ...rest } = draft;
    return [
      ...positions.filter((each) => each.tooth !== active.tooth),
      {
        tooth: active.tooth,
        tip,
        level: 'in_line' as const,
        adjusted: { ...rest, adjustedAt: '', adjustedBy: null },
      },
    ];
  }, [active, draft, changed, positions]);

  const adjusting = useMemo<Adjusting | undefined>(
    () =>
      active
        ? {
            tooth: active.tooth,
            mode,
            onDrag: (change, first) =>
              setDraft((now) => {
                if (first || !base.current) base.current = now;
                const from = base.current;
                if (!from) return now;
                const next = { ...from };
                for (const key of Object.keys(change) as (keyof ToothAdjustment)[]) {
                  next[key] = from[key] + change[key]!;
                }
                return tidy(next);
              }),
          }
        : undefined,
    [active, mode]
  );

  function begin() {
    if (!tooth) return;
    const position = positions.find((each) => each.tooth === tooth);
    const start = tidy(shownAdjustment(entries, tooth, position));
    setHeld({ tooth, start });
    setDraft(start);
    setError(null);
  }

  async function send(adjustment: ToothAdjustment | null) {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await authed((token) =>
        api.adjustTooth(token, sessionId, { tooth: active.tooth, adjustment }, newIdempotencyKey())
      );
      await onSaved();
      setHeld(null);
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 422 ? failure.message : t.failed);
    } finally {
      setBusy(false);
    }
  }

  const slider = (key: keyof ToothAdjustment) => {
    if (!draft) return null;
    const [least, most] = ADJUSTMENT_LIMITS[key];
    const value = `${draft[key]}${UNIT[key]}`;
    return (
      <label key={key} className="flex flex-col text-sm" title={t.hints[key]}>
        <span className="flex justify-between gap-2">
          {t.fields[key]}
          <span className="whitespace-nowrap text-soft tabular-nums">{value}</span>
        </span>
        <input
          type="range"
          className="h-7"
          min={least}
          max={most}
          step={UNIT[key] === ' mm' ? 0.1 : 1}
          value={draft[key]}
          aria-valuetext={`${value}. ${t.hints[key]}`}
          onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })}
        />
      </label>
    );
  };

  const panel =
    tooth && allowed && !gone ? (
      active ? (
        <section
          aria-label={t.title.replace('{tooth}', tooth)}
          className="flex shrink-0 flex-col gap-1.5 well px-4 py-3 @2xl:w-96"
        >
          <h3 className="font-semibold">{t.title.replace('{tooth}', tooth)}</h3>
          <div role="group" aria-label={t.drag} className="flex items-center justify-between gap-1">
            <span className="text-sm text-soft">{t.drag}</span>
            <span className="flex gap-1">
              {DRAG_MODES.map((each) => (
                <button
                  key={each}
                  type="button"
                  aria-pressed={mode === each}
                  className={`${button} ${mode === each ? 'btn-main' : 'btn-quiet'}`}
                  onClick={() => setMode(each)}
                >
                  {t.modes[each]}
                </button>
              ))}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-0.5">
            {[...PLACE, ...SHAPE].map(slider)}
          </div>
          <p className="text-xs text-soft">{t.hint}</p>
          {error && (
            <p role="alert" className="text-sm text-stop">
              {error}
            </p>
          )}
          <div className="mt-auto flex flex-wrap gap-1.5">
            <button
              type="button"
              className={`${button} btn-main`}
              disabled={busy || !changed}
              onClick={() => draft && void send(draft)}
            >
              {busy ? t.saving : t.save}
            </button>
            <button
              type="button"
              className={`${button} btn-quiet`}
              disabled={busy}
              onClick={() => setHeld(null)}
            >
              {t.cancel}
            </button>
            {positions.some((each) => each.tooth === tooth && each.adjusted) && (
              <button
                type="button"
                className={`${button} btn-quiet`}
                title={t.resetHint}
                disabled={busy}
                onClick={() => void send(null)}
              >
                <Icon name="reset" className="size-4" />
                {t.reset}
              </button>
            )}
          </div>
        </section>
      ) : (
        <button type="button" className={`${button} btn-quiet`} onClick={begin}>
          <Icon name="edit" className="size-4" />
          {t.open.replace('{tooth}', tooth)}
        </button>
      )
    ) : null;

  return {
    /** The positions with the unsaved change. */
    positions: shown,
    adjusting,
    panel,
    /** Starts with the selected tooth; undefined when it cannot be adjusted now. */
    begin: tooth && allowed && !gone && !active ? begin : undefined,
    /** Another tooth must not be chosen now, or the change would be lost. */
    changed,
  };
}

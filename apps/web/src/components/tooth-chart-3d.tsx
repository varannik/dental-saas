'use client';

import {
  byListOrder,
  type ChartEntry,
  type ToothAdjustment,
  type ToothPosition,
} from '@dental/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { describeTooth, entryName, toothView } from '../lib/chart';
import { lookOf } from '../lib/finding-looks';
import { COLORS, treatmentFirst } from '../lib/teeth3d/appearance';
import { isPatientRight } from '../lib/teeth3d/layout';
import type { DragMode } from '../lib/teeth3d/placing';
import type { TeethScene, TeethView } from '../lib/teeth3d/scene';
import { useSession } from '../lib/session';
import messages from '../messages/en.json';
import { codeName, shortName } from './finding-select';
import { Icon } from './icons';

/**
 * The chart on a 3D model of the permanent teeth. It shows the entries it is given and nothing
 * else: the shapes are typical teeth, not this patient's. Three.js loads only when this is
 * opened.
 */

const t = messages.sessions;
const m = t.model;
const a = t.adjust;
const VIEW_ORDER: TeethView[] = ['front', 'right', 'left', 'upper', 'lower'];

const THUMBNAILS: TeethView[] = ['right', 'front', 'left'];
const NOWHERE: ToothPosition[] = [];

/** A short label that follows its tooth. */
export interface Callout {
  tooth: string;
  text: string;
  /** The finding's state, which gives the colour; null for a position alone. */
  state: string | null;
  /** In a review: still to be answered, or kept. */
  answer?: 'open' | 'kept';
}

/** A tooth that the pointer can move, lean or turn. */
export interface Adjusting {
  tooth: string;
  mode: DragMode;
  /** The change since the drag began. */
  onDrag: (change: Partial<ToothAdjustment>, first: boolean) => void;
}

/**
 * The layout around the model, inside a card that is an @container and a flex column. The first
 * child is a title or a choice, beside the buttons where there is room. The model takes whatever
 * height is left, so a card as tall as the window shows everything without scrolling.
 */
export const modelGrid =
  'grid flex-1 grid-rows-[auto_auto_minmax(26rem,1fr)] gap-x-4 gap-y-2.5 @2xl:grid-cols-[auto_minmax(0,1fr)] @2xl:grid-rows-[auto_minmax(26rem,1fr)] lg:grid-rows-[auto_auto_minmax(14rem,1fr)] lg:@2xl:grid-rows-[auto_minmax(14rem,1fr)]';

const button = 'h-11 rounded-full btn-quiet px-3.5 text-sm font-medium disabled:opacity-50';

const colorOf = (state: string | null) => (state ? lookOf(state).color : COLORS.position);

/** One label for each tooth that has something recorded. */
function calloutsOf(entries: ChartEntry[]): Callout[] {
  const teeth = [...new Set(entries.map((entry) => entry.tooth))];
  return teeth.flatMap((tooth) => {
    const view = toothView(entries, tooth);
    // Problems are named before treatment.
    const found = treatmentFirst([...view.tooth, ...Object.values(view.surfaces).flat()]).reverse();
    const names = [...new Set(found.map((entry) => shortName(entryName(entry, codeName))))];
    return found[0] ? [{ tooth, text: names.join(', '), state: found[0].state }] : [];
  });
}

export function ToothChart3D({
  entries,
  positions = NOWHERE,
  callouts: given,
  draft = false,
  tabs,
  adjusting,
  adjustPanel,
  selected,
  onSelect,
}: {
  entries: ChartEntry[];
  positions?: ToothPosition[];
  /** Labels at the teeth; without them, what the entries say. */
  callouts?: Callout[];
  /** The entries hold suggestions or changes that are not saved. */
  draft?: boolean;
  /** Shown under the model. */
  tabs?: ReactNode;
  adjusting?: Adjusting;
  /** The controls for the tooth in hand, or the button that takes it. */
  adjustPanel?: ReactNode;
  selected?: string | null;
  onSelect?: (tooth: string) => void;
}) {
  const inHand = adjusting !== undefined;
  // Labels would cover the tooth in hand.
  const callouts = useMemo(
    () => (inHand ? [] : (given ?? calloutsOf(entries))),
    [inHand, given, entries]
  );
  const container = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<TeethScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [jaw, setJaw] = useState(true);
  const [numbers, setNumbers] = useState(true);
  // Where nothing can be recorded, a click still shows what is on the tooth.
  const [looked, setLooked] = useState<string | null>(null);
  const current = onSelect ? (selected ?? null) : looked;
  const pick = useRef<(tooth: string) => void>(() => {});
  useEffect(() => {
    pick.current = onSelect ?? setLooked;
  }, [onSelect]);
  const drag = useRef<Adjusting['onDrag']>(() => {});
  useEffect(() => {
    drag.current = adjusting?.onDrag ?? (() => {});
  }, [adjusting]);

  useEffect(() => {
    let active = true;
    let created: TeethScene | null = null;
    Promise.all([import('../lib/teeth3d/scene'), import('../lib/teeth3d/model')])
      .then(async ([{ TeethScene }, { loadTeeth }]) => {
        const model = await loadTeeth();
        if (!active || !container.current) return;
        created = new TeethScene(container.current, model, {
          onPick: (tooth) => pick.current(tooth),
          onDrag: (change, first) => drag.current(change, first),
        });
        setScene(created);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      created?.dispose();
      setScene(null);
    };
  }, []);

  useEffect(() => scene?.setTeeth(entries, positions), [scene, entries, positions]);
  useEffect(() => scene?.setSelected(current), [scene, current]);
  useEffect(() => scene?.setJaw(jaw), [scene, jaw]);
  useEffect(() => scene?.setNumbers(numbers), [scene, numbers]);

  const labels = useRef(new Map<string, HTMLElement>());
  const holdLabel = useCallback((tooth: string, element: HTMLElement | null) => {
    if (element) labels.current.set(tooth, element);
    else labels.current.delete(tooth);
  }, []);
  useEffect(() => scene?.setCallouts(labels.current), [scene, callouts]);

  // Opens on the side with more to see, and turns there once when an AI draft arrives later. The
  // user's own first entry does not turn it.
  const seen = useRef<TeethScene | null>(null);
  const turned = useRef<TeethScene | null>(null);
  useEffect(() => {
    if (!scene || turned.current === scene) return;
    const fresh = seen.current !== scene;
    seen.current = scene;
    if (callouts.length === 0) return;
    turned.current = scene;
    if (!fresh && !callouts.some(({ answer }) => answer === 'open')) return;
    const right = callouts.filter(({ tooth }) => isPatientRight(tooth)).length;
    scene.setView(right * 2 >= callouts.length ? 'right' : 'left');
  }, [scene, callouts]);

  // After the turn above, so that the tooth in hand decides the side.
  const [handled, mode] = [adjusting?.tooth ?? null, adjusting?.mode ?? 'move'];
  useEffect(() => scene?.setAdjusting(handled, mode), [scene, handled, mode]);

  const [pictures, setPictures] = useState<string[]>([]);
  useEffect(() => {
    if (!scene) return;
    // Dragging a slider changes the model many times a second.
    const timer = setTimeout(() => setPictures(scene.thumbnails(THUMBNAILS, 360, 230)), 250);
    return () => clearTimeout(timer);
  }, [scene, entries, positions, jaw]);

  const legend = useMemo(
    () => [...new Set([...entries].sort(byListOrder).map((entry) => entry.state))],
    [entries]
  );

  if (failed) return <p className="text-soft">{m.unavailable}</p>;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {VIEW_ORDER.map((view) => (
          <button
            key={view}
            type="button"
            className={`${button} ${pictures.length > 0 && !inHand && THUMBNAILS.includes(view) ? '@2xl:hidden' : ''}`}
            disabled={!scene}
            onClick={() => scene?.setView(view)}
          >
            {m.views[view]}
          </button>
        ))}
        <button
          type="button"
          className={button}
          aria-label={m.zoomOut}
          disabled={!scene}
          onClick={() => scene?.zoom(1 / 1.25)}
        >
          −
        </button>
        <button
          type="button"
          className={button}
          aria-label={m.zoomIn}
          disabled={!scene}
          onClick={() => scene?.zoom(1.25)}
        >
          +
        </button>
        <span className="flex flex-wrap gap-x-3">
          {(
            [
              [m.jaw, jaw, setJaw],
              [m.numbers, numbers, setNumbers],
            ] as const
          ).map(([label, on, set]) => (
            <label key={label} className="flex h-11 items-center gap-2 px-1 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={on}
                onChange={(event) => set(event.target.checked)}
              />
              {label}
            </label>
          ))}
        </span>
      </div>
      <div className={`col-span-full flex gap-3 ${inHand ? 'flex-col @2xl:flex-row' : ''}`}>
        <div className={`relative min-w-0 flex-1 ${inHand ? 'min-h-72' : ''}`}>
          <div
            ref={container}
            data-testid="teeth-3d"
            data-ready={scene !== null}
            className={`absolute inset-0 cursor-grab overflow-hidden stage active:cursor-grabbing`}
          />
          {/* Said again in the list beside the model, so hidden here from screen readers. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 isolate overflow-hidden"
          >
            {callouts.map(({ tooth, text, state, answer }) => (
              <span
                key={tooth}
                ref={(element) => holdLabel(tooth, element)}
                className="tooth-callout"
              >
                <span
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums"
                  style={{ background: `color-mix(in srgb, ${colorOf(state)} 38%, white)` }}
                >
                  {tooth}
                </span>
                <span className="max-w-44 truncate">{text}</span>
                {answer === 'kept' && <Icon name="check" className="size-4 text-good" />}
                {answer === 'open' && <span className="size-2 rounded-full bg-wait" />}
              </span>
            ))}
          </div>
          {!scene && (
            <p className="absolute inset-0 flex items-center justify-center text-soft">
              {messages.shell.loading}
            </p>
          )}
        </div>
        {/* The main sides, where the chart is wide enough; they replace their buttons above. */}
        {inHand && adjustPanel}
        {pictures.length > 0 && !inHand && (
          <div className="hidden w-44 shrink-0 flex-col justify-between gap-2 @2xl:flex">
            {THUMBNAILS.map((view, index) => (
              <button
                key={view}
                type="button"
                onClick={() => scene?.setView(view)}
                className="flex min-h-0 flex-col items-center overflow-hidden well pb-1 text-xs font-medium hover:bg-white"
              >
                <img src={pictures[index]} alt="" className="min-h-0 w-full object-cover" />
                {m.views[view]}
              </button>
            ))}
          </div>
        )}
      </div>
      {tabs && <div className="col-span-full">{tabs}</div>}
      <div className="col-span-full flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p aria-live="polite" className="font-medium">
          {current ? describeTooth(current, toothView(entries, current), codeName) : m.hint}
        </p>
        <AdjustedNote positions={positions} tooth={current} />
        {!inHand && adjustPanel}
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">
          {legend.map((state) => (
            <li key={state} className="flex items-center gap-1.5">
              <span
                className="inline-block size-3 rounded-sm"
                style={{ background: lookOf(state).color }}
              />
              {codeName(state)}
            </li>
          ))}
        </ul>
      </div>
      <p className="col-span-full text-xs text-soft">
        {draft ? m.notAnatomyDraft : m.notAnatomy} {m.credit}
      </p>
    </>
  );
}

/** Says which teeth were changed by hand, so that nobody takes them for measured ones. */
function AdjustedNote({ positions, tooth }: { positions: ToothPosition[]; tooth: string | null }) {
  const { state } = useSession();
  const changed = positions.filter((each) => each.adjusted);
  const own = changed.find((each) => each.tooth === tooth)?.adjusted;
  if (changed.length === 0) return null;
  // Not saved yet.
  if (own && !own.adjustedAt) return <p className="text-sm text-wait">{a.unsaved}</p>;
  const me = state.status === 'signed_in' && own?.adjustedBy === state.session.user.id;
  return (
    <p className="text-sm text-soft">
      {own
        ? (me ? a.byYou : a.byDentist).replace(
            '{date}',
            new Date(own.adjustedAt).toLocaleDateString('en-GB', { dateStyle: 'medium' })
          )
        : a.byHand.replace('{teeth}', changed.map((each) => each.tooth).join(', '))}
    </p>
  );
}

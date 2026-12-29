'use client';

import { byListOrder, type ChartEntry, type ToothPosition } from '@dental/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { describeTooth, entryName, toothView } from '../lib/chart';
import { lookOf } from '../lib/finding-looks';
import { COLORS, treatmentFirst } from '../lib/teeth3d/appearance';
import { isPatientRight } from '../lib/teeth3d/layout';
import type { TeethScene, TeethView } from '../lib/teeth3d/scene';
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

const button =
  'h-10 rounded-full bg-slate-100 px-4 text-sm font-medium hover:bg-brand-100 disabled:opacity-50';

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
  tall = false,
  selected,
  onSelect,
}: {
  entries: ChartEntry[];
  positions?: ToothPosition[];
  /** Labels at the teeth; without them, what the entries say. */
  callouts?: Callout[];
  /** The entries hold suggestions or changes that are not saved. */
  draft?: boolean;
  /** Shown between the model and its side pictures. */
  tabs?: ReactNode;
  tall?: boolean;
  selected?: string | null;
  onSelect?: (tooth: string) => void;
}) {
  const callouts = useMemo(() => given ?? calloutsOf(entries), [given, entries]);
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

  useEffect(() => {
    let active = true;
    let created: TeethScene | null = null;
    Promise.all([import('../lib/teeth3d/scene'), import('../lib/teeth3d/model')])
      .then(async ([{ TeethScene }, { loadTeeth }]) => {
        const model = await loadTeeth();
        if (!active || !container.current) return;
        created = new TeethScene(container.current, model, {
          onPick: (tooth) => pick.current(tooth),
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

  if (failed) return <p className="text-neutral-600">{m.unavailable}</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {VIEW_ORDER.map((view) => (
          <button
            key={view}
            type="button"
            className={button}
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
        {(
          [
            [m.jaw, jaw, setJaw],
            [m.numbers, numbers, setNumbers],
          ] as const
        ).map(([label, on, set]) => (
          <label key={label} className="flex h-10 items-center gap-2 px-1 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={on}
              onChange={(event) => set(event.target.checked)}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="relative">
        <div
          ref={container}
          data-testid="teeth-3d"
          data-ready={scene !== null}
          className={`${tall ? 'h-[26rem] sm:h-[36rem]' : 'h-[26rem]'} cursor-grab overflow-hidden rounded-3xl bg-gradient-to-b from-white to-[#f1f3fa] active:cursor-grabbing`}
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
              {answer === 'kept' && <Icon name="check" className="size-4 text-emerald-700" />}
              {answer === 'open' && <span className="size-2 rounded-full bg-violet-600" />}
            </span>
          ))}
        </div>
        {!scene && (
          <p className="absolute inset-0 flex items-center justify-center text-neutral-500">
            {messages.shell.loading}
          </p>
        )}
      </div>
      {tabs}
      {pictures.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          {THUMBNAILS.map((view, index) => (
            <button
              key={view}
              type="button"
              onClick={() => scene?.setView(view)}
              className="flex flex-col items-center gap-1 overflow-hidden rounded-3xl bg-[#f6f7fc] pb-2 text-sm font-medium hover:bg-brand-100"
            >
              <img src={pictures[index]} alt="" className="w-full" />
              {m.views[view]}
            </button>
          ))}
        </div>
      )}
      <p aria-live="polite" className="min-h-6 font-medium">
        {current ? describeTooth(current, toothView(entries, current), codeName) : m.hint}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600">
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
      <p className="text-sm text-neutral-500">
        {draft ? m.notAnatomyDraft : m.notAnatomy} {m.credit}
      </p>
    </div>
  );
}

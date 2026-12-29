'use client';

import type { ChartEntry } from '@dental/contracts';
import { useEffect, useRef, useState } from 'react';
import { describeTooth, STATE_COLORS, toothView } from '../lib/chart';
import { COLORS } from '../lib/teeth3d/appearance';
import type { TeethScene, TeethView } from '../lib/teeth3d/scene';
import messages from '../messages/en.json';

/**
 * The chart on a 3D model of the permanent teeth. It shows what is recorded and nothing else:
 * the shapes are typical teeth, not this patient's. Three.js loads only when this is opened.
 */

const t = messages.sessions;
const m = t.model;
const VIEW_ORDER: TeethView[] = ['front', 'right', 'left', 'upper', 'lower'];

const codeName = (code: string) => t.codes[code as keyof typeof t.codes] ?? code;

const LEGEND: [state: string, color: string][] = [
  ...Object.entries(STATE_COLORS),
  ['crown', COLORS.crown],
  ['root_canal_treated', COLORS.rootFilling],
  ['implant', COLORS.implant],
  ['impacted', COLORS.impacted],
  ['mobility', COLORS.mobility],
  ['missing', COLORS.missing],
];

const button =
  'h-10 rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50';

export function ToothChart3D({
  entries,
  selected,
  onSelect,
}: {
  entries: ChartEntry[];
  selected?: string | null;
  onSelect?: (tooth: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<TeethScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [roots, setRoots] = useState(true);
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
    import('../lib/teeth3d/scene')
      .then(({ TeethScene }) => {
        if (!active || !container.current) return;
        created = new TeethScene(container.current, { onPick: (tooth) => pick.current(tooth) });
        setScene(created);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      created?.dispose();
      setScene(null);
    };
  }, []);

  useEffect(() => scene?.setEntries(entries), [scene, entries]);
  useEffect(() => scene?.setSelected(current), [scene, current]);
  useEffect(() => scene?.setRoots(roots), [scene, roots]);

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
        <label className="flex h-10 items-center gap-2 px-1 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={roots}
            onChange={(event) => setRoots(event.target.checked)}
          />
          {m.roots}
        </label>
      </div>
      <div className="relative">
        <div
          ref={container}
          data-testid="teeth-3d"
          data-ready={scene !== null}
          className="h-[26rem] cursor-grab overflow-hidden rounded-xl bg-gradient-to-b from-slate-50 to-slate-200 active:cursor-grabbing"
        />
        {!scene && (
          <p className="absolute inset-0 flex items-center justify-center text-neutral-500">
            {messages.shell.loading}
          </p>
        )}
      </div>
      <p aria-live="polite" className="min-h-6 font-medium">
        {current ? describeTooth(current, toothView(entries, current), codeName) : m.hint}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600">
        {LEGEND.map(([state, color]) => (
          <li key={state} className="flex items-center gap-1.5">
            <span className="inline-block size-3 rounded-sm" style={{ background: color }} />
            {codeName(state)}
          </li>
        ))}
      </ul>
      <p className="text-sm text-neutral-500">{m.notAnatomy}</p>
    </div>
  );
}

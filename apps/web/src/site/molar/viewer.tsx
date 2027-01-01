'use client';

import {
  useRef,
  useState,
  useMemo,
  type CSSProperties,
  type PointerEvent,
  type SetStateAction,
} from 'react';
import Image from 'next/image';
import { useTranslations } from '../i18n-client';
import {
  Box,
  Layers2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Play,
  Pause,
  Rotate3D,
  RotateCcw,
} from 'lucide-react';
import { exteriorView, homeView, type Camera, type View } from './renderer';
import { Annotations, labelsVisible } from './annotations';
import type { Selection } from './motion';
import { useMolarSurface, usePlayback } from './hooks';
import type { Copy } from './explorer';
import styles from './explorer.module.css';

type Props = {
  copy: Copy;
  selection: Selection;
  description: string;
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function Scene({
  view,
  copy,
  description,
  labels,
  move,
  playing,
  staticMode,
}: {
  playing: boolean;
  staticMode: (value: boolean) => void;
  view: View;
  copy: Copy;
  description: string;
  labels: boolean;
  move: (camera: SetStateAction<Camera>) => void;
}) {
  const [dragging, drag] = useState(false);
  const { canvas, mode } = useMolarSurface(view, playing, dragging, staticMode);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const { stage, section, treated, zoom } = view;
  const resting = section ? homeView : exteriorView;
  // Expand the canvas itself so a magnified tooth clips only at the viewer
  // edges. Keep the affected structure in frame as the magnification increases.
  const focus = stage >= 6 && !treated ? 86 : 16;
  const magnify = {
    transform: `scale(${zoom})`,
    transformOrigin: `50% ${zoom > 1 ? focus : 50}%`,
  };
  const file = `/molar/${stage}${treated ? '-care' : ''}${section ? '' : '-outside'}.webp`;

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const points = fingers.current;
    const last = points.get(event.pointerId);
    if (!last) return;
    const { clientX: x, clientY: y } = event;
    points.set(event.pointerId, { x, y });
    if (points.size === 2) {
      const other = Array.from(points.entries()).find(([id]) => id !== event.pointerId)![1];
      const ratio =
        Math.hypot(x - other.x, y - other.y) /
        Math.max(1, Math.hypot(last.x - other.x, last.y - other.y));
      // Both touches can move in the same frame. Accumulate both deltas.
      move((previous) => ({ ...previous, zoom: previous.zoom * ratio }));
    } else {
      move((previous) => ({
        ...previous,
        yaw: previous.yaw - (x - last.x) * 0.011,
        pitch: previous.pitch + (y - last.y) * 0.009,
      }));
    }
  }
  function release(event: PointerEvent<HTMLCanvasElement>) {
    fingers.current.delete(event.pointerId);
    if (!fingers.current.size) drag(false);
  }
  const live = mode === 'live';
  return (
    <>
      <div className={styles.model} data-mode={mode}>
        {!live && (
          <Image
            alt={description}
            src={file}
            width={840}
            height={840}
            unoptimized
            loading="eager"
            draggable={false}
            style={magnify}
          />
        )}
        <span id="rotation-help" hidden>
          {copy.keys}
        </span>
        <canvas
          style={magnify}
          ref={canvas}
          role="img"
          aria-label={description}
          aria-hidden={!live}
          tabIndex={live ? 0 : -1}
          aria-describedby="rotation-help"
          onPointerDown={(e) => {
            if (!live || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            drag(true);
          }}
          onPointerMove={pointerMove}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onKeyDown={(e) => {
            const arrow = 0.18;
            const keys: Record<string, Camera> = {
              ArrowLeft: { ...view, yaw: view.yaw + arrow },
              ArrowRight: { ...view, yaw: view.yaw - arrow },
              ArrowDown: { ...view, pitch: view.pitch + arrow },
              ArrowUp: { ...view, pitch: view.pitch - arrow },
              '+': { ...view, zoom: zoom * 1.18 },
              '=': { ...view, zoom: zoom * 1.18 },
              '-': { ...view, zoom: zoom / 1.18 },
              Home: resting,
            };
            if (Object.hasOwn(keys, e.key)) {
              e.preventDefault();
              move(keys[e.key]);
            }
          }}
        />
        {!dragging && labels && (
          <Annotations
            view={live ? view : { ...view, ...resting, zoom }}
            focus={focus}
            parts={copy.parts}
          />
        )}
      </div>
      <span className={styles.hint}>
        {mode === 'static' ? (
          copy.static
        ) : (
          <>
            <Rotate3D size={18} />
            {copy.rotate}
          </>
        )}
      </span>
    </>
  );
}

export function MolarViewer({ selection, copy, description }: Props) {
  const t = useTranslations();
  const [section, cut] = useState(true);
  const [labels, show] = useState(true);
  const [camera, change] = useState(homeView);
  const modal = useRef<HTMLDialogElement>(null);
  const [wide, expand] = useState(false);
  const [still, staticMode] = useState(false);
  const { frame, progress, playing, toggle, seek } = usePlayback(selection, copy, still);
  const stage = selection.index + Number(selection.state === 'untreated');
  const treated = selection.index > 0 && selection.state === 'treated';
  const active = progress < 1 && !still;
  const view = useMemo<View>(
    () => ({
      ...camera,
      stage,
      treated,
      section,
      ...(active && {
        transition: frame.transition,
        center: frame.center,
        lens: frame.zoom,
        yaw: camera.yaw + frame.yaw,
        pitch: clamp(camera.pitch + frame.pitch, -1.52, 1.52),
      }),
    }),
    [camera, stage, treated, section, active, frame]
  );
  const visible = labels && labelsVisible({ ...view, ...camera });
  const resting = section ? homeView : exteriorView;
  function setCutaway(next: boolean) {
    if (section === next) return;
    cut(next);
    change(next ? homeView : exteriorView);
  }
  function move(update: SetStateAction<Camera>) {
    change((previous) => {
      const { yaw, pitch, zoom } = typeof update === 'function' ? update(previous) : update;
      return {
        yaw,
        pitch: clamp(pitch, -1.52, 1.52),
        zoom: clamp(zoom, 0.72, 1.95),
      };
    });
  }
  const action = playing ? 'pause' : progress === 1 ? 'replay' : 'play';
  const caption =
    active || treated ? frame.caption : (copy.stages[stage]?.title ?? copy.parts.infection);
  const scene = (
    <>
      <div className={styles.viewer} data-still={still} aria-label={t('model')} role="group">
        {camera.zoom <= 1 && <div className={styles.shadow} />}
        <Scene
          view={view}
          labels={visible && !active}
          playing={playing}
          staticMode={staticMode}
          description={description}
          copy={copy}
          move={move}
        />
        <div className={styles.topTools}>
          <div className={styles.options} role="group" aria-label={t('layers')}>
            <button aria-pressed={section} onClick={() => setCutaway(true)}>
              <Layers2 size={16} />
              {copy.section}
            </button>
            <button aria-pressed={!section} onClick={() => setCutaway(false)}>
              <Box size={16} />
              {copy.outside}
            </button>
          </div>
          <button
            className={styles.expand}
            aria-label={t(wide ? 'close' : 'full')}
            onClick={() => {
              if (wide) modal.current?.close();
              else {
                modal.current?.showModal();
                expand(true);
              }
            }}
          >
            {wide ? <Minimize2 size={19} /> : <Maximize2 size={19} />}
          </button>
        </div>
        <div className={styles.bottomTools}>
          <button
            className={styles.labelToggle}
            role="switch"
            aria-checked={visible}
            onClick={() => {
              if (!labelsVisible(view)) change(resting);
              show(!visible);
            }}
          >
            <i />
            {copy.labels}
          </button>
          <div className={styles.zoom} dir="ltr">
            <button
              aria-label={t('zoomOut')}
              disabled={camera.zoom <= 0.72}
              onClick={() => move({ ...camera, zoom: camera.zoom / 1.18 })}
            >
              <Minus size={18} />
            </button>
            <button
              aria-label={t('zoomIn')}
              disabled={camera.zoom >= 1.95}
              onClick={() => move({ ...camera, zoom: camera.zoom * 1.18 })}
            >
              <Plus size={18} />
            </button>
            <button aria-label={t('reset')} onClick={() => change(resting)}>
              <RotateCcw size={17} />
            </button>
          </div>
        </div>
      </div>
      {!still && (
        <div className={styles.playback} data-playing={playing}>
          <button type="button" onClick={toggle} aria-label={copy[action]} title={copy[action]}>
            {playing ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={15} fill="currentColor" />
            )}
            <span>{copy.transport[action]}</span>
          </button>
          <div>
            <span>{caption}</span>
            <input
              type="range"
              style={{ '--played': progress * 100 + '%' } as CSSProperties}
              min="0"
              max="1000"
              value={Math.round(progress * 1000)}
              aria-label={copy.seek}
              aria-valuetext={caption}
              onChange={(e) => seek(e.currentTarget.valueAsNumber / 1000)}
            />
          </div>
        </div>
      )}
    </>
  );
  return (
    <div className={styles.viewerSlot}>
      {!wide && scene}
      <dialog
        ref={modal}
        className={styles.full}
        aria-label={t('model')}
        onClose={() => expand(false)}
      >
        {wide && scene}
      </dialog>
    </div>
  );
}

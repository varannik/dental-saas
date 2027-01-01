import { useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react';
import { createRenderer, type View } from './renderer';
import { makeClip, sample, type Selection } from './motion';
import type { Copy } from './explorer';

export function useMolarSurface(
  view: View,
  playing: boolean,
  dragging: boolean,
  staticMode?: (value: boolean) => void
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const surface = useRef<ReturnType<typeof createRenderer>>(null);
  const [mode, display] = useState<'loading' | 'static' | 'live'>('loading');
  const [size, resize] = useState(0);
  const { zoom } = view;
  useEffect(() => {
    const node = canvas.current!;
    const fallback = () => {
      display('static');
      staticMode?.(true);
      surface.current?.dispose();
      surface.current = null;
    };
    node.addEventListener('webglcontextlost', fallback);
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (!surface.current) return;
      resize(Math.max(1, Math.round(contentRect.width)));
      display('live');
    });

    const frame = requestAnimationFrame(() => {
      try {
        surface.current = createRenderer(node);
        if (!surface.current) return fallback();
        staticMode?.(false);
        observer.observe(node);
      } catch {
        fallback();
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      node.removeEventListener('webglcontextlost', fallback);
      surface.current?.dispose();
      surface.current = null;
    };
  }, [staticMode]);
  useLayoutEffect(() => {
    if (!size || !surface.current) return;
    // Draw in the same frame as the transport. Scheduling a second RAF
    // here can starve the renderer when fast pointer or playback events arrive.
    const resolution = dragging
      ? Math.min(size, 440)
      : playing
        ? Math.min(640, Math.round(size * 1.24))
        : Math.min(
            Math.round(size * Math.max(1.6, window.devicePixelRatio) * Math.min(zoom, 1.5)),
            1440
          );
    surface.current.draw({ ...view, zoom: view.lens ?? 1 }, resolution, dragging);
  }, [size, dragging, view, zoom, playing]);

  return { canvas, mode };
}

export function usePlayback(selection: Selection, copy: Copy, still: boolean) {
  const [player, setPlayer] = useState(() => ({
    clip: makeClip(selection),
    progress: 1,
    playing: false,
  }));
  const { clip, progress, playing } = player;
  const frame = useMemo(() => sample(clip, progress, copy), [clip, progress, copy]);
  if (clip.selection !== selection) {
    const { wipe, from, pose } = frame.transition;
    const auto = selection.animate && !still;
    setPlayer({
      clip: makeClip(
        selection,
        auto &&
          (selection.index !== clip.selection.index || selection.state !== clip.selection.state)
          ? wipe < 0.5
            ? from
            : pose
          : undefined
      ),
      progress: auto ? 0 : 1,
      playing: auto,
    });
  }
  useEffect(() => {
    if (!playing || still) return;
    let raf: number,
      last = performance.now();
    const tick = (now: number) => {
      // Throttled or background tabs must not skip a clinical step.
      const delta = document.hidden ? 0 : Math.min(80, Math.max(0, now - last)) / clip.duration;
      last = now;
      setPlayer((p) => {
        if (!p.playing || p.clip !== clip) return p;
        const progress = Math.min(1, p.progress + delta);
        return { ...p, progress, playing: progress < 1 };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clip, playing, still]);
  function toggle() {
    if (progress === 1) setPlayer({ clip: makeClip(selection), progress: 0, playing: true });
    else setPlayer({ ...player, playing: !playing });
  }
  function seek(value: number) {
    setPlayer({ ...player, progress: value, playing: false });
  }
  return { frame, progress, playing, toggle, seek };
}

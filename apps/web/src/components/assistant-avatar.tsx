'use client';

import { useEffect, useRef, useState } from 'react';
import {
  MIN_DWELL_MS,
  moodAt,
  REACTION_MS,
  shouldChange,
  steadyMood,
  type AvatarMood,
} from '../lib/voice/avatar';
import { useVoice } from '../lib/voice/voice-provider';

/**
 * Lumina, the assistant's face (ADR 0009). She runs in an isolated frame (Spline's player
 * needs eval, which the app itself never allows) and mirrors the voice bar: the bar's text stays
 * the source of truth, so she is hidden from screen readers and ignores the pointer. One instance
 * lives in the root layout, so changing pages does not reload her.
 */

const MESSAGE = 'dental-assistant';
const FRAME = '/assistant/frame.html';
/** How long the frame may take before the drawn fallback stays. */
const LOAD_TIMEOUT_MS = 15_000;

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(query.matches);
    const changed = () => setReduced(query.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  return reduced;
}

/** A drawn Lumina for when the 3D one cannot run: same colours, same expressions. */
function DrawnLumina({ mood }: { mood: AvatarMood }) {
  const eyes = mood === 'error' ? '× ×' : mood === 'love' ? '♥ ♥' : null;
  return (
    <div className="lumina-orb absolute inset-1.5 flex items-center justify-center rounded-full">
      {eyes ? (
        <span className="text-[11px] font-bold tracking-[3px] text-white">{eyes}</span>
      ) : (
        <span className="flex gap-1.5">
          <span
            className={`block w-1.5 rounded-full bg-white ${mood === 'happy' ? 'h-1.5' : 'h-2.5'}`}
          />
          <span
            className={`block w-1.5 rounded-full bg-white ${mood === 'happy' ? 'h-1.5' : 'h-2.5'}`}
          />
        </span>
      )}
    </div>
  );
}

export function AssistantAvatar() {
  const voice = useVoice();
  const reducedMotion = usePrefersReducedMotion();
  const frame = useRef<HTMLIFrameElement>(null);
  const [frameState, setFrameState] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const [shown, setShown] = useState<{ mood: AvatarMood; since: number }>({
    mood: 'normal',
    since: 0,
  });
  const [tick, setTick] = useState(0);

  // The frame says when it is ready, or that it cannot run here.
  useEffect(() => {
    const received = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== frame.current?.contentWindow
      ) {
        return;
      }
      if (event.data?.source !== MESSAGE) return;
      if (event.data.type === 'ready') setFrameState('ready');
      if (event.data.type === 'unavailable') setFrameState('fallback');
    };
    window.addEventListener('message', received);
    const timeout = setTimeout(
      () => setFrameState((state) => (state === 'loading' ? 'fallback' : state)),
      LOAD_TIMEOUT_MS
    );
    return () => {
      window.removeEventListener('message', received);
      clearTimeout(timeout);
    };
  }, []);

  // The expression to show: steady state, brief reactions, and no flicker.
  const steady = steadyMood({ talking: voice.talking, pending: voice.pending !== null });
  useEffect(() => {
    const now = Date.now();
    const next = moodAt(steady, voice.reaction, now);
    const isReaction = next === 'love' || next === 'error';
    if (shouldChange(shown, next, now, isReaction)) {
      setShown({ mood: next, since: now });
      return;
    }
    // Look again when the dwell or the reaction ends.
    const waits = [shown.since + MIN_DWELL_MS - now];
    if (voice.reaction) waits.push(voice.reaction.at + REACTION_MS[voice.reaction.kind] - now);
    const wait = Math.min(...waits.filter((ms) => ms > 0));
    if (Number.isFinite(wait)) {
      const timer = setTimeout(() => setTick((value) => value + 1), wait + 10);
      return () => clearTimeout(timer);
    }
  }, [steady, voice.reaction, shown, tick]);

  useEffect(() => {
    if (frameState !== 'ready') return;
    frame.current?.contentWindow?.postMessage(
      { source: MESSAGE, type: 'mood', mood: shown.mood },
      window.location.origin
    );
  }, [shown.mood, frameState]);

  if (!voice.available) return null;
  const live = !reducedMotion && frameState !== 'fallback';
  const pulse = voice.talking && !reducedMotion ? 1 + voice.level * 0.12 : 1;

  return (
    <div
      aria-hidden="true"
      data-testid="assistant-avatar"
      data-mood={shown.mood}
      data-render={live && frameState === 'ready' ? '3d' : 'drawn'}
      className="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom,0px)+10px)] left-4 z-20 size-14 overflow-hidden rounded-full bg-[#1d1b5e] shadow-lg ring-2 ring-white transition-transform duration-150"
      style={{ transform: `scale(${pulse})` }}
    >
      {live && (
        <iframe
          ref={frame}
          src={FRAME}
          title="Lumina"
          tabIndex={-1}
          className={`absolute inset-0 size-full border-0 transition-opacity duration-500 ${
            frameState === 'ready' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
      {(!live || frameState !== 'ready') && <DrawnLumina mood={shown.mood} />}
    </div>
  );
}

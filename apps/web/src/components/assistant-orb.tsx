'use client';

import { useEffect, useRef, useState } from 'react';
import { ORB_ROOM, startOrb, type Orb, type OrbState } from '../lib/assistant-orb';
import {
  MIN_DWELL_MS,
  REACTION_MS,
  shouldChange,
  stateAt,
  steadyState,
} from '../lib/voice/assistant-state';
import { useVoice } from '../lib/voice/voice-provider';

/**
 * The glass sphere. It is only a picture of what the words beside it say, so it is hidden from
 * screen readers and ignores the pointer.
 */
export function AssistantOrb({
  state = 'ready',
  readVoice,
  className = '',
}: {
  state?: OrbState;
  /** How loud the voice is now, 0 to 1; read on every drawn frame. */
  readVoice?: () => number;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const orb = useRef<Orb | null>(null);
  const first = useRef(state);
  const voice = useRef(readVoice);
  voice.current = readVoice;
  const [still, setStill] = useState(false);

  useEffect(() => {
    // A new canvas each time: one whose drawing context was given back cannot be used again.
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute max-w-none';
    // Larger than the sphere, which grows and glows with the voice.
    canvas.style.width = canvas.style.height = `${ORB_ROOM * 100}%`;
    canvas.style.left = canvas.style.top = `${(1 - ORB_ROOM) * 50}%`;
    box.current!.append(canvas);
    orb.current = startOrb(canvas, first.current, () => voice.current?.() ?? 0);
    setStill(orb.current === null);
    return () => {
      orb.current?.stop();
      orb.current = null;
      canvas.remove();
    };
  }, []);
  useEffect(() => orb.current?.setState(state), [state]);

  return (
    <div
      ref={box}
      aria-hidden="true"
      className={`pointer-events-none relative aspect-square shrink-0 rounded-full ${still ? 'orb-still' : ''} ${className}`}
    />
  );
}

/** The assistant's sphere: steady states, brief reactions, and no flicker. */
export function VoiceOrb({ className }: { className?: string }) {
  const voice = useVoice();
  const [shown, setShown] = useState<{ state: OrbState; since: number }>({
    state: 'ready',
    since: 0,
  });
  const [tick, setTick] = useState(0);

  const steady = steadyState({ talking: voice.talking, thinking: voice.thinking });
  useEffect(() => {
    const now = Date.now();
    const next = stateAt(steady, voice.reaction, now);
    const urgent = next !== 'ready' && next !== 'thinking';
    if (shouldChange(shown, next, now, urgent)) {
      setShown({ state: next, since: now });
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

  return (
    <div data-testid="assistant-orb" data-state={shown.state} aria-hidden="true">
      <AssistantOrb state={shown.state} readVoice={voice.readLoudness} className={className} />
    </div>
  );
}

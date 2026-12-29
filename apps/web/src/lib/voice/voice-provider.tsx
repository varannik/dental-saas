'use client';

import {
  VOICE_FRAME_SAMPLES,
  VOICE_SAMPLE_RATE,
  type PendingProposal,
  type VoiceFocusUpdate,
  type VoiceInterpretation,
} from '@dental/contracts';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, API_URL, ApiError, COMMAND_EVENT } from '../api';
import { newIdempotencyKey } from '../patients';
import { useSession } from '../session';
import type { AssistantReaction } from './assistant-state';
import { addTurn, otherPatient, type NewTurn, type Turn } from './conversation';
import { ListenTimer, loudness } from './listening';
import { Microphone } from './microphone';
import { EnergyVad } from './vad';
import { VoiceRefused, VoiceSocket, type VoiceConnection } from './voice-socket';

/**
 * Voice for the whole signed-in app (V1): one stream per tab, kept across page changes. Clicking
 * the assistant listens until a pause; holding the space bar listens while it is held. Either
 * opens the microphone the first time, and only speech (not silence) is streamed.
 */

const FRAME_MS = (VOICE_FRAME_SAMPLES / VOICE_SAMPLE_RATE) * 1000;
/** Audio still sent after release, so the last word is not cut (ADR 0001). */
const RELEASE_TAIL_MS = 300;
const UI_REFRESH_MS = 100;
/** An answer that never comes must not leave the assistant thinking. */
const THINKING_LIMIT_MS = 15_000;

export type VoiceNotice = 'lost' | 'dropped' | 'micBlocked' | 'speechFailed' | 'nothingHeard';

/** What was recognised: live while talking, then the final text. */
export interface VoiceTranscript {
  utteranceId: string;
  text: string;
  final: boolean;
}

interface VoiceValue {
  available: boolean;
  connection: VoiceConnection;
  talking: boolean;
  /** Waiting for the server to answer what was said, typed or confirmed. */
  thinking: boolean;
  micOpen: boolean;
  /** How loud the voice is now, 0 to 1; 0 unless listening. Read it on every drawn frame. */
  readLoudness(): number;
  /** Speech recorded but not yet acknowledged by the server. */
  pendingMs: number;
  lastHeardMs: number | null;
  /** Whether the server transcribes speech; null until connected. */
  speech: boolean | null;
  transcript: VoiceTranscript | null;
  /** What was said, understood and done, oldest first; only in this tab. */
  turns: Turn[];
  /** What is waiting for confirmation (V6). */
  pending: PendingProposal | null;
  /** The last command done or failed, for the assistant's brief reaction. */
  reaction: AssistantReaction | null;
  notice: VoiceNotice | null;
  /** Whether the assistant's panel is open; kept across page changes. */
  panelOpen: boolean;
  openPanel(): void;
  /** Closes the panel, and stops listening: it never listens out of sight. */
  closePanel(): void;
  /** Starts listening until a pause, or stops and sends. */
  toggle(): void;
  /** Listens while something is held. */
  hold(): void;
  /** Ends a hold; with keep it goes on listening until a pause instead. */
  letGo(keep?: boolean): void;
  micOff(): void;
  /** Tells the voice context what is on screen (V3). */
  setFocus(focus: VoiceFocusUpdate): void;
  /** Sends typed text through the same pipeline as speech; false when it did not arrive. */
  type(text: string): Promise<boolean>;
  confirm(): Promise<void>;
  cancel(): Promise<void>;
  edit(entities: Record<string, string>): Promise<void>;
  undo(): Promise<void>;
}

const reasonOf = (error: unknown) =>
  error instanceof ApiError && error.status !== 0 ? error.message : 'the server did not answer';

const VoiceContext = createContext<VoiceValue | null>(null);

export const streamUrl = (apiUrl = API_URL) => `${apiUrl.replace(/^http/, 'ws')}/v1/voice/stream`;

export function VoiceProvider({ children }: { children: ReactNode }) {
  const { state, authed } = useSession();
  const available = state.status === 'signed_in' && state.session.permissions.includes('voice.use');
  const userId = state.status === 'signed_in' ? state.session.user.id : null;

  const [connection, setConnection] = useState<VoiceConnection>('idle');
  const [talking, setTalking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [micOpen, setMicOpen] = useState(false);
  const [pendingMs, setPendingMs] = useState(0);
  const [lastHeardMs, setLastHeardMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<VoiceNotice | null>(null);
  const [speech, setSpeech] = useState<boolean | null>(null);
  const [transcript, setTranscript] = useState<VoiceTranscript | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [pending, setPending] = useState<PendingProposal | null>(null);
  const [reaction, setReaction] = useState<AssistantReaction | null>(null);
  const react = useCallback(
    (kind: AssistantReaction['kind']) => setReaction({ kind, at: Date.now() }),
    []
  );
  const add = useCallback((turn: NewTurn) => setTurns((shown) => addTurn(shown, turn)), []);

  useEffect(() => {
    if (!thinking) return;
    const timer = setTimeout(() => setThinking(false), THINKING_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [thinking]);

  /** What an interpretation means for the screens and the assistant. */
  const received = useCallback(
    (result: VoiceInterpretation) => {
      setThinking(false);
      setPending(result.pending);
      if (result.control) {
        add({ kind: 'result', ok: result.control.ok, message: result.control.message });
        if (!result.control.ok) react('failed');
        // A command confirmed by voice ran on the server: screens refresh.
        if (result.control.commandId) {
          react('done');
          window.dispatchEvent(new Event(COMMAND_EVENT));
        }
      } else {
        add({ kind: 'understood', interpretation: result });
        if (result.outcome === 'rejected' || result.outcome === 'failed') react('failed');
      }
    },
    [add, react]
  );

  // The last focus sent, so an unchanged screen sends nothing.
  const focusRef = useRef<string | null>(null);
  /** The last patient on screen, kept while a list is shown. */
  const patientRef = useRef<string | null>(null);
  const socketRef = useRef<VoiceSocket | null>(null);
  const micRef = useRef<Microphone | null>(null);
  const vadRef = useRef(new EnergyVad());
  const talkingRef = useRef(false);
  const releasingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressedRef = useRef(false);
  /** How listening began, and so how it ends. */
  const modeRef = useRef<'click' | 'hold'>('hold');
  const timerRef = useRef(new ListenTimer());
  /** Whether the server transcribes speech; without it no answer to speech will come. */
  const speechRef = useRef(false);

  const authedRef = useRef(authed);
  authedRef.current = authed;

  useEffect(() => {
    if (!available || !userId) return;
    const socket = new VoiceSocket({
      url: streamUrl(),
      getTicket: async () => {
        try {
          return (await authedRef.current((token) => api.voiceTicket(token))).ticket;
        } catch (error) {
          if (error instanceof ApiError && error.status === 403) throw new VoiceRefused();
          throw error;
        }
      },
      onState: setConnection,
      onEvent: (event) => {
        if (event.type === 'ready') {
          setSpeech(event.speech);
          speechRef.current = event.speech;
        }
        if (event.type === 'utterance.ended') setLastHeardMs(event.durationMs);
        if (event.type === 'utterance.lost') {
          setThinking(false);
          setNotice('lost');
          react('failed');
        }
        if (event.type === 'transcript.partial') {
          // A final transcript is never replaced by a late partial of the same utterance.
          setTranscript((shown) =>
            shown?.utteranceId === event.utteranceId && shown.final
              ? shown
              : { utteranceId: event.utteranceId, text: event.text, final: false }
          );
        }
        if (event.type === 'transcript.final') {
          setTranscript({ utteranceId: event.utteranceId, text: event.text, final: true });
          if (event.text) {
            add({ kind: 'said', text: event.text });
          } else {
            // Nothing was heard, so there is nothing to answer.
            setThinking(false);
            setNotice('nothingHeard');
          }
        }
        if (event.type === 'interpretation') received(event.interpretation);
        if (event.type === 'error' && event.code === 'speech_failed') {
          setThinking(false);
          setNotice('speechFailed');
          react('failed');
        }
      },
    });
    socketRef.current = socket;
    // A proposal may already be waiting, from before this page loaded.
    void authedRef
      .current((token) => api.voiceContext(token))
      .then((context) => setPending(context.pending))
      .catch(() => undefined);
    const online = () => socket.setOnline(true);
    const offline = () => socket.setOnline(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    socket.setOnline(navigator.onLine);
    socket.connect();
    const ui = setInterval(() => {
      setPendingMs(socket.pending * FRAME_MS);
    }, UI_REFRESH_MS);
    return () => {
      clearInterval(ui);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      socket.stop();
      socketRef.current = null;
      micRef.current?.stop();
      micRef.current = null;
      if (releasingRef.current) clearTimeout(releasingRef.current);
      releasingRef.current = null;
      pressedRef.current = false;
      talkingRef.current = false;
      setMicOpen(false);
      setTalking(false);
      setThinking(false);
      // The next person at this computer must not see any of it.
      setPanelOpen(false);
      setTurns([]);
      setTranscript(null);
      setPending(null);
      setNotice(null);
      setLastHeardMs(null);
      focusRef.current = null;
      patientRef.current = null;
    };
  }, [available, userId, add, react, received]);

  const releaseRef = useRef<() => void>(() => undefined);

  const onFrame = useCallback((frame: Int16Array) => {
    const socket = socketRef.current;
    const speech = vadRef.current.push(frame);
    if (!socket || !talkingRef.current) return;
    // During the release tail everything is sent, speech or not.
    for (const out of releasingRef.current ? [frame] : speech) socket.audio(out);
    if (releasingRef.current) return;
    const end = timerRef.current.push(vadRef.current.speaking, FRAME_MS);
    if (end && modeRef.current === 'click') releaseRef.current();
  }, []);

  const finish = useCallback(() => {
    releasingRef.current = null;
    talkingRef.current = false;
    const socket = socketRef.current;
    if (socket && socket.dropped > 0) setNotice('dropped');
    socket?.endUtterance();
    if (!timerRef.current.heard) setNotice('nothingHeard');
    else if (speechRef.current) setThinking(true);
  }, []);

  const listen = useCallback(
    (mode: 'click' | 'hold') => {
      const socket = socketRef.current;
      if (!socket || pressedRef.current) return;
      pressedRef.current = true;
      modeRef.current = mode;
      if (releasingRef.current) {
        clearTimeout(releasingRef.current);
        finish();
      }
      setNotice(null);
      micRef.current ??= new Microphone(onFrame);
      void micRef.current.start().then(
        () => {
          setMicOpen(true);
          // Released while the permission prompt was open.
          if (!pressedRef.current) return;
          timerRef.current.reset();
          socket.startUtterance();
          talkingRef.current = true;
          setTalking(true);
        },
        () => {
          pressedRef.current = false;
          micRef.current = null;
          setNotice('micBlocked');
        }
      );
    },
    [finish, onFrame]
  );

  const release = useCallback(() => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    setTalking(false);
    if (!talkingRef.current) return;
    releasingRef.current = setTimeout(finish, RELEASE_TAIL_MS);
  }, [finish]);
  releaseRef.current = release;

  const toggle = useCallback(() => {
    if (pressedRef.current) release();
    else listen('click');
  }, [listen, release]);
  const hold = useCallback(() => listen('hold'), [listen]);
  const letGo = useCallback(
    (keep = false) => {
      if (modeRef.current !== 'hold') return;
      if (keep) modeRef.current = 'click';
      else release();
    },
    [release]
  );
  const readLoudness = useCallback(
    () => (talkingRef.current && pressedRef.current ? loudness(vadRef.current.level) : 0),
    []
  );

  const setFocus = useCallback(
    (focus: VoiceFocusUpdate) => {
      if (!available) return;
      const key = JSON.stringify(focus);
      if (key === focusRef.current) return;
      focusRef.current = key;
      // Another patient's words and proposal must not stand beside this one's record.
      if (otherPatient(patientRef.current, focus.patientId)) {
        setTurns([]);
        setTranscript(null);
        setPending(null);
        setNotice(null);
      }
      if (focus.patientId) patientRef.current = focus.patientId;
      void authedRef
        .current((token) => api.setVoiceFocus(token, focus))
        .catch(() => {
          // Sent again with the next change of screen.
          focusRef.current = null;
        });
    },
    [available]
  );

  const type = useCallback(
    async (text: string) => {
      setThinking(true);
      setNotice(null);
      add({ kind: 'said', text });
      try {
        received(await authedRef.current((token) => api.interpret(token, text)));
        return true;
      } catch (error) {
        add({ kind: 'result', ok: false, message: reasonOf(error) });
        react('failed');
        return false;
      } finally {
        setThinking(false);
      }
    },
    [add, react, received]
  );

  /** Runs a proposal action, showing the server's reason when it is refused. */
  const act = useCallback(
    async (work: (token: string) => Promise<PendingProposal | null>, ok: string, done = false) => {
      setThinking(true);
      try {
        const next = await authedRef.current(work);
        setPending(next);
        add({ kind: 'result', ok: true, message: ok });
        if (done) react('done');
      } catch (error) {
        add({ kind: 'result', ok: false, message: reasonOf(error) });
        react('failed');
        if (error instanceof ApiError && [404, 409, 410].includes(error.status)) setPending(null);
      } finally {
        setThinking(false);
      }
    },
    [add, react]
  );

  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const confirm = useCallback(async () => {
    const current = pendingRef.current;
    if (!current) return;
    await act(
      async (token) => {
        await api.confirmProposal(token, current.id, current.contextVersion, newIdempotencyKey());
        return null;
      },
      'Done.',
      true
    );
  }, [act]);

  const cancel = useCallback(async () => {
    const current = pendingRef.current;
    if (!current) return;
    await act(async (token) => {
      await api.cancelProposal(token, current.id);
      return null;
    }, 'Cancelled.');
  }, [act]);

  const edit = useCallback(
    async (entities: Record<string, string>) => {
      const current = pendingRef.current;
      if (!current) return;
      await act(
        (token) => api.editProposal(token, current.id, current.contextVersion, entities),
        'Changed; waiting for confirmation.'
      );
    },
    [act]
  );

  const undo = useCallback(async () => {
    await act((token) => api.undoVoice(token), 'Undo is waiting for confirmation.');
  }, [act]);

  const micOff = useCallback(() => {
    release();
    micRef.current?.stop();
    micRef.current = null;
    setMicOpen(false);
  }, [release]);

  const openPanel = useCallback(() => setPanelOpen(true), []);
  const closePanel = useCallback(() => {
    micOff();
    setPanelOpen(false);
  }, [micOff]);

  const value = useMemo<VoiceValue>(
    () => ({
      available,
      connection,
      talking,
      thinking,
      micOpen,
      readLoudness,
      pendingMs,
      lastHeardMs,
      speech,
      transcript,
      turns,
      pending,
      reaction,
      notice,
      panelOpen,
      openPanel,
      closePanel,
      toggle,
      hold,
      letGo,
      micOff,
      setFocus,
      type,
      confirm,
      cancel,
      edit,
      undo,
    }),
    [
      available,
      connection,
      talking,
      thinking,
      micOpen,
      readLoudness,
      pendingMs,
      lastHeardMs,
      speech,
      transcript,
      turns,
      pending,
      reaction,
      notice,
      panelOpen,
      openPanel,
      closePanel,
      toggle,
      hold,
      letGo,
      micOff,
      setFocus,
      type,
      confirm,
      cancel,
      edit,
      undo,
    ]
  );

  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>;
}

export function useVoice(): VoiceValue {
  const value = useContext(VoiceContext);
  if (!value) throw new Error('useVoice needs a VoiceProvider');
  return value;
}

/**
 * Declares the screen's focus: the patient, session, procedure and tooth it shows. Pass
 * undefined while loading, so a page that does not know its patient yet changes nothing.
 */
export function useVoiceFocus(focus: VoiceFocusUpdate | undefined) {
  const { setFocus } = useVoice();
  const key = focus ? JSON.stringify(focus) : null;
  useEffect(() => {
    if (key) setFocus(JSON.parse(key) as VoiceFocusUpdate);
  }, [key, setFocus]);
}

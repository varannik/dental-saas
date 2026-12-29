'use client';

import {
  VOICE_COMMANDS,
  type CommandType,
  type PendingProposal,
  type VoiceInterpretation,
} from '@dental/contracts';
import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { useVoice } from '../lib/voice/voice-provider';
import type { VoiceConnection } from '../lib/voice/voice-socket';
import messages from '../messages/en.json';
import { VoiceOrb } from './assistant-orb';
import { Icon } from './icons';
import { inputClass } from './patient-form';

/**
 * The assistant (spec section K, ADR 0014): a sphere at the top right of every page, and the
 * panel it opens on the right. The panel shows the conversation: what was heard, live and then
 * final (V2), what it was understood as (V4), and what waits for a confirmation (V6).
 */

const t = messages.voice;

const DOT: Record<VoiceConnection, string> = {
  idle: 'bg-field',
  connecting: 'bg-[#d99a2b]',
  open: 'bg-[#17a673]',
  reconnecting: 'bg-[#d99a2b] animate-pulse',
  offline: 'bg-stop',
  unavailable: 'bg-field',
};

const commandName = (command: string) => t.commands[command as keyof typeof t.commands] ?? command;
const entityName = (entity: string) => t.entities[entity as keyof typeof t.entities] ?? entity;

const fieldName = (key: string) => t.fields[key as keyof typeof t.fields] ?? key;

/**
 * What the utterance was understood as: the resolved fields (V5), each marked when it was taken
 * from the screen rather than said, then what is still needed or stands in the way.
 */
function Understood({
  interpretation,
  latest,
}: {
  interpretation: VoiceInterpretation;
  /** Older ones no longer say whether they are ready: that has been settled since. */
  latest: boolean;
}) {
  if (interpretation.outcome !== 'intent' || !interpretation.command) {
    const text =
      interpretation.outcome === 'none'
        ? t.notACommand
        : interpretation.outcome === 'rejected'
          ? t.rejected
          : t.failed;
    return (
      <p aria-label={t.understood} className="text-soft">
        {text}
      </p>
    );
  }
  const proposal = interpretation.proposal;
  const missing = proposal?.missing ?? interpretation.missing;
  return (
    <div aria-label={t.understood} className="flex flex-col gap-1 text-ink">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">{commandName(interpretation.command)}</span>
        {(proposal?.fields ?? []).map((field) => (
          <span key={field.key}>
            <span className="text-soft">{fieldName(field.key)}:</span> {field.value}
            {field.resolvedFrom === 'context' && (
              <span className="ml-1 rounded-full tag-info px-2 text-xs font-semibold">
                {t.fromScreen}
              </span>
            )}
          </span>
        ))}
        {latest && proposal && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              proposal.ready ? 'tag-good' : 'tag-wait'
            }`}
          >
            {proposal.ready ? t.ready : t.notReady}
          </span>
        )}
      </p>
      {missing.length > 0 && (
        <p className="font-medium text-wait">
          {t.missing.replace('{fields}', missing.map(entityName).join(', '))}
        </p>
      )}
      {proposal?.problems.map((problem) => (
        <p key={problem} className="text-wait">
          {problem}
        </p>
      ))}
      {proposal?.alternatives.map((alternative) => (
        <p key={alternative.key} className="text-wait">
          {fieldName(alternative.key)}:{' '}
          {t.orOptions.replace('{options}', alternative.options.join(', '))}
        </p>
      ))}
      {!interpretation.proposed && <p className="text-soft">{t.notProposed}</p>}
    </div>
  );
}

/** Seconds left before the proposal expires, ticking. */
function useSecondsLeft(expiresAt: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return expiresAt ? Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000)) : 0;
}

/**
 * What is waiting for confirmation (V6): its fields, how it may be confirmed, and Confirm, Edit
 * and Cancel. R3, or anything raised to it, says a click is needed and why.
 */
function PendingCard({
  pending,
  onConfirm,
  onCancel,
  onEdit,
}: {
  pending: PendingProposal;
  onConfirm: () => Promise<void>;
  onCancel: () => Promise<void>;
  onEdit: (entities: Record<string, string>) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const entityNames = Object.keys(VOICE_COMMANDS[pending.type as CommandType]?.entities ?? {});
  const [values, setValues] = useState<Record<string, string>>({});
  const secondsLeft = useSecondsLeft(pending.expiresAt);
  const ready = pending.proposal?.ready ?? false;
  const card = useRef<HTMLElement>(null);
  // On a small screen the panel scrolls: what needs an answer comes into view.
  useEffect(() => card.current?.scrollIntoView({ block: 'nearest' }), [pending.id]);
  const risk = pending.risk;

  useEffect(() => {
    setValues({ ...(pending.entities ?? {}) });
    setEditing(false);
  }, [pending.id, pending.entities]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      ref={card}
      aria-label={t.waiting}
      className="flex w-full flex-col gap-2 shrink-0 rounded-3xl bg-white px-4 py-3.5 text-ink ring-1 ring-line"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="rounded-full tag-wait px-2.5 py-0.5 text-xs font-semibold">
          {t.waiting}
        </span>
        <span className="font-semibold">{commandName(pending.type)}</span>
        {(pending.proposal?.fields ?? []).map((field) => (
          <span key={field.key} className="text-ink">
            <span className="text-soft">{fieldName(field.key)}:</span> {field.value}
            {field.resolvedFrom === 'context' && (
              <span className="ml-1 rounded-full tag-info px-2 text-xs font-semibold">
                {t.fromScreen}
              </span>
            )}
          </span>
        ))}
        <span className="text-xs text-soft">
          {t.expiresIn.replace('{seconds}', String(secondsLeft))}
        </span>
      </div>
      {ready && risk && (
        <p className="text-sm text-soft">
          {risk.confirmation === 'click' ? t.clickOnly : t.sayYes}
          {risk.reasons.length > 0 && (
            <span className="text-wait"> · {risk.reasons.join(' ')}</span>
          )}
        </p>
      )}
      {editing && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => onEdit(values));
          }}
        >
          {entityNames.map((name) => (
            <label key={name} className="flex flex-col text-sm">
              <span className="text-soft">{entityName(name)}</span>
              <input
                className={`${inputClass} max-w-40`}
                value={values[name] ?? ''}
                onChange={(event) => setValues({ ...values, [name]: event.target.value })}
              />
            </label>
          ))}
          <button
            type="submit"
            disabled={busy}
            className="h-12 rounded-full btn-quiet px-5 font-medium"
          >
            {t.saveEdit}
          </button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !ready}
          onClick={() => void run(onConfirm)}
          className="h-12 rounded-full btn-final px-6 text-base font-semibold"
        >
          {busy ? t.confirming : t.confirm}
        </button>
        {entityNames.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditing(!editing)}
            className="h-12 rounded-full btn-quiet px-5 font-medium"
          >
            {t.edit}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(onCancel)}
          className="h-12 rounded-full btn-quiet px-5 font-medium"
        >
          {t.cancel}
        </button>
      </div>
    </section>
  );
}

function TypeCommand({ send }: { send: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      // Kept when it did not arrive, to send again.
      if (await send(text.trim())) setText('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="flex shrink-0 items-center gap-2">
      <label htmlFor="voice-type" className="sr-only">
        {t.typeLabel}
      </label>
      <input
        id="voice-type"
        className={`${inputClass} min-w-0 flex-1`}
        placeholder={t.typePlaceholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <button
        type="submit"
        disabled={busy || !text.trim()}
        className="h-12 rounded-full btn-quiet px-5 font-semibold disabled:opacity-60"
      >
        {t.send}
      </button>
    </form>
  );
}

const TAP_MS = 300;
/** Marks the sphere's buttons, where the space bar listens too. */
const SPHERE = 'data-assistant-sphere';

/** Typing in a field, or pressing another button, must never start talking. */
function keepsSpace(target: EventTarget | null) {
  if (!(target instanceof HTMLElement) || target.closest(`[${SPHERE}]`)) return false;
  return (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'SUMMARY'].includes(target.tagName)
  );
}

/**
 * Hold the space bar to talk, anywhere on a page. On the sphere itself a short tap is a click:
 * it listens until a pause. The panel opens, so listening is always visible.
 */
export function useSpaceToTalk(onOpen: () => void) {
  const { available, talking, openPanel, toggle, hold, letGo } = useVoice();
  const latest = useRef({ talking, onOpen });
  latest.current = { talking, onOpen };
  /** When the space bar went down on the sphere; 0 for anywhere else. */
  const tapped = useRef(0);

  useEffect(() => {
    if (!available) return;
    const onSphere = (event: KeyboardEvent) =>
      event.target instanceof HTMLElement && event.target.closest(`[${SPHERE}]`) !== null;
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || keepsSpace(event.target)) return;
      event.preventDefault();
      if (event.repeat) return;
      tapped.current = 0;
      if (onSphere(event)) {
        if (latest.current.talking) return toggle();
        tapped.current = Date.now();
        latest.current.onOpen();
      }
      openPanel();
      hold();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      // The browser would click the sphere now, and stop what the key just started.
      if (onSphere(event)) event.preventDefault();
      letGo(Date.now() - tapped.current < TAP_MS);
    };
    const away = () => letGo();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', away);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', away);
    };
  }, [available, openPanel, toggle, hold, letGo]);
}

/** The assistant at rest, at the top right of every page. A click opens the panel and listens. */
export function AssistantButton({
  onOpen,
  buttonRef,
}: {
  onOpen: () => void;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  const voice = useVoice();
  const waiting = voice.pending !== null;
  return (
    <button
      ref={buttonRef}
      type="button"
      {...{ [SPHERE]: '' }}
      aria-expanded={false}
      aria-label={waiting ? `${t.open} ${t.waiting}` : t.open}
      title={t.open}
      onClick={() => {
        onOpen();
        voice.openPanel();
        voice.toggle();
      }}
      className="relative shrink-0 rounded-full transition-transform duration-200 hover:scale-105"
    >
      <VoiceOrb className="size-14" />
      {waiting && (
        <span className="absolute top-0 right-0 size-4 rounded-full border-2 border-white bg-[#d99a2b]" />
      )}
    </button>
  );
}

/** The input level. It reads the voice itself, so the rest of the panel stays still. */
function LevelMeter() {
  const { readLoudness, talking } = useVoice();
  const [level, setLevel] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setLevel(Math.round(readLoudness() * 100)), 100);
    return () => clearInterval(timer);
  }, [readLoudness]);
  return (
    <span
      role="meter"
      aria-label={t.level}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={level}
      className={`block h-1.5 w-28 overflow-hidden rounded-full bg-brand-200 ${talking ? '' : 'opacity-0'}`}
    >
      <span
        className="block h-full rounded-full bg-brand-700 transition-[width] duration-100"
        style={{ width: `${level}%` }}
      />
    </span>
  );
}

function Said({ text, live = false }: { text: string; live?: boolean }) {
  return (
    <li className="ml-8 self-end">
      <span className="sr-only">{t.you}: </span>
      <p
        className={`rounded-[1.25rem] rounded-br-md bg-brand-200 px-4 py-2.5 ${live ? 'text-soft' : 'text-ink'}`}
      >
        {text}
      </p>
    </li>
  );
}

const answer = 'mr-8 self-start rounded-[1.25rem] rounded-bl-md bg-white px-4 py-2.5';

/** What was said, understood and done, with the newest always in view. */
function Conversation() {
  const { turns, transcript, pending, talking } = useVoice();
  const box = useRef<HTMLDivElement>(null);
  const live = transcript && !transcript.final ? transcript.text : '';
  useEffect(() => {
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [turns, live, pending]);

  const last = turns.at(-1);
  return (
    <div
      ref={box}
      role="log"
      aria-label={t.conversation}
      tabIndex={0}
      className="min-h-28 flex-1 overflow-y-auto rounded-3xl bg-brand-100/60 p-3 lg:min-h-20"
    >
      {turns.length === 0 && !live && !talking && (
        <p className="px-2 py-3 text-center text-soft">{t.notYet}</p>
      )}
      <ol className="flex flex-col gap-2.5">
        {turns.map((turn) => {
          if (turn.kind === 'said') return <Said key={turn.id} text={turn.text} />;
          if (turn.kind === 'result') {
            return (
              <li
                key={turn.id}
                className={`${answer} font-medium ${turn.ok ? 'text-good' : 'text-stop'}`}
              >
                {turn.ok ? turn.message : t.confirmFailed.replace('{reason}', turn.message)}
              </li>
            );
          }
          // While it waits, the card below shows the same fields with its buttons.
          if (pending && turn === last && turn.interpretation.proposed) return null;
          return (
            <li key={turn.id} className={answer}>
              <Understood interpretation={turn.interpretation} latest={turn === last} />
            </li>
          );
        })}
        {live && <Said text={live} live />}
      </ol>
    </div>
  );
}

/**
 * The assistant's panel, on the right: the large sphere to click and speak to, the conversation,
 * what waits for confirmation, and a field to type in. Beside the page on wide screens; on
 * smaller ones it covers the lower part only, so the patient's alerts stay in view.
 */
export function AssistantPanel({
  onClose,
  sphereRef,
  arriving,
}: {
  onClose: () => void;
  sphereRef: Ref<HTMLButtonElement>;
  /** Opened just now, rather than kept open from the page before. */
  arriving: boolean;
}) {
  const voice = useVoice();
  const { talking, thinking } = voice;
  const notice =
    voice.notice &&
    {
      lost: t.lost,
      dropped: t.dropped,
      micBlocked: t.micBlocked,
      speechFailed: t.speechFailed,
      nothingHeard: t.nothingHeard,
    }[voice.notice];

  return (
    <aside
      aria-label={t.title}
      className={`card-up fixed inset-x-2 bottom-[5.25rem] z-30 flex h-[62dvh] flex-col gap-3 overflow-y-auto p-4 text-sm md:right-4 md:bottom-4 md:left-auto md:w-[23rem] lg:sticky lg:top-4 lg:bottom-auto lg:h-[calc(100dvh-(--spacing(8)))] lg:w-[20rem] lg:shrink-0 lg:self-start ${
        arriving ? 'panel-in' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 pl-2">
        <h2 className="text-lg font-semibold">{t.title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          title={t.close}
          className="btn-quiet flex size-11 items-center justify-center rounded-full"
        >
          <Icon name="cross" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-6 px-3 lg:flex-col lg:gap-3 lg:pt-4">
        <button
          ref={sphereRef}
          type="button"
          {...{ [SPHERE]: '' }}
          aria-pressed={talking}
          aria-label={talking ? t.stop : t.talk}
          disabled={voice.connection === 'unavailable'}
          onClick={voice.toggle}
          className="my-2 shrink-0 rounded-full lg:my-7"
        >
          <VoiceOrb className="size-18 lg:size-40" />
        </button>
        <div className="flex flex-col gap-1 lg:items-center lg:text-center">
          <p className="text-base font-semibold" aria-live="polite">
            {talking ? t.talking : thinking ? t.thinking : t.talk}
          </p>
          <p className="text-soft">{talking ? t.stopHint : t.spaceHint}</p>
          <LevelMeter />
        </div>
      </div>

      <Conversation />

      {voice.pending && (
        <PendingCard
          pending={voice.pending}
          onConfirm={voice.confirm}
          onCancel={voice.cancel}
          onEdit={voice.edit}
        />
      )}
      {notice && (
        <p role="alert" className="px-2 font-medium text-wait">
          {notice}
        </p>
      )}
      {voice.speech === false && !voice.pending && (
        <p className="px-2 text-xs text-soft">{t.speechOff}</p>
      )}
      <TypeCommand send={voice.type} />

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 text-xs text-soft">
        <span role="status">
          <span
            className={`mr-2 inline-block size-2.5 rounded-full align-middle ${DOT[voice.connection]}`}
          />
          {t.states[voice.connection]}
          {voice.pendingMs >= 500 && (
            <span className="font-semibold text-wait">
              {' '}
              · {t.pending.replace('{seconds}', (voice.pendingMs / 1000).toFixed(1))}
            </span>
          )}
        </span>
        {voice.lastHeardMs !== null && !talking && (
          <span>{t.heard.replace('{seconds}', (voice.lastHeardMs / 1000).toFixed(1))}</span>
        )}
        {voice.micOpen && (
          <button
            type="button"
            onClick={voice.micOff}
            className="min-h-11 font-semibold text-brand-800 underline underline-offset-2 lg:min-h-8"
          >
            {t.micOff}
          </button>
        )}
      </div>
    </aside>
  );
}

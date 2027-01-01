'use client';

import {
  FINDINGS,
  NOTE_TYPES,
  PERIO_SITES,
  surfacesOf,
  type ChartEntry,
  type FindingCode,
  type PerioSite,
  type SessionDetail,
  type Surface,
  type ToothPosition,
} from '@dental/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AppFrame } from '../../../../components/app-frame';
import { Elapsed } from '../../../../components/elapsed';
import { PatientBanner, usePatientHeader } from '../../../../components/patient-banner';
import { inputClass, primaryButton, secondaryButton } from '../../../../components/patient-form';
import { RequireSession } from '../../../../components/require-session';
import { SessionDiagnoses } from '../../../../components/session-diagnoses';
import { describeProcedure, SessionProcedures } from '../../../../components/session-procedures';
import { SessionSummary, SignedRecord, SignPanel } from '../../../../components/session-signoff';
import { codeName, FindingSelect } from '../../../../components/finding-select';
import { useToothAdjust } from '../../../../components/tooth-adjust';
import { ToothChart } from '../../../../components/tooth-chart';
import { api, ApiError, COMMAND_EVENT } from '../../../../lib/api';
import { entryName, toothView } from '../../../../lib/chart';
import { newIdempotencyKey } from '../../../../lib/patients';
import { useSession } from '../../../../lib/session';
import messages from '../../../../messages/en.json';

/**
 * The examination screen (C3, screen 6): the tooth chart, findings and probing for the
 * selected tooth, procedures, notes, and completing the session. A completed session is
 * read-only and shows its summary for signing (C6); a signed one only takes amendments.
 */

const t = messages.sessions;
const small =
  'h-11 shrink-0 rounded-full btn-quiet px-4 text-sm font-medium disabled:opacity-50 aria-pressed:bg-brand-200';

function AmendmentBadge() {
  return (
    <span className="ml-2 rounded-full bg-wait-bg px-2 py-0.5 text-xs font-semibold text-wait">
      {t.amendmentBadge}
    </span>
  );
}

export default function SessionPage() {
  return (
    <RequireSession>
      <Examination />
    </RequireSession>
  );
}

function Examination() {
  const { id } = useParams<{ id: string }>();
  const { authed, state: account } = useSession();
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [chart, setChart] = useState<ChartEntry[]>([]);
  const [positions, setPositions] = useState<ToothPosition[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const loaded = useRef(false);
  const header = usePatientHeader(session?.patientId ?? null);

  const reload = useCallback(async () => {
    try {
      const detail = await authed((token) => api.getSession(token, id));
      setSession(detail);
      const current = await authed((token) => api.getChart(token, detail.patientId));
      setChart(current.entries);
      setPositions(current.positions);
      loaded.current = true;
      setStale(false);
    } catch (failure) {
      // Once the session is on screen, a failed refresh keeps it there and says so.
      if (loaded.current) {
        setStale(true);
        return;
      }
      setError(
        failure instanceof ApiError && failure.status === 404
          ? messages.patients.notFound
          : failure instanceof ApiError && failure.status === 403
            ? messages.patients.noPermission
            : t.failed
      );
    }
  }, [authed, id]);

  useEffect(() => {
    void reload();
    // A command confirmed by voice changes this session too.
    const refresh = () => void reload();
    window.addEventListener(COMMAND_EVENT, refresh);
    return () => window.removeEventListener(COMMAND_EVENT, refresh);
  }, [reload]);

  const adjust = useToothAdjust({
    sessionId: id,
    tooth: selected,
    entries: chart,
    positions,
    allowed:
      session?.status === 'open' &&
      account.status === 'signed_in' &&
      account.session.permissions.includes('diagnosis.write'),
    onSaved: reload,
  });
  const [keepFirst, setKeepFirst] = useState(false);
  const chartCard = useRef<HTMLElement>(null);
  const select = (tooth: string) => {
    // An unsaved change belongs to its tooth.
    setKeepFirst(adjust.changed && tooth !== selected);
    if (!adjust.changed) setSelected(tooth);
  };

  if (error) {
    return (
      <AppFrame focus={{ patientId: null }}>
        <p className="text-stop">{error}</p>
      </AppFrame>
    );
  }
  if (!session) {
    return (
      <AppFrame>
        <p className="text-soft">{messages.shell.loading}</p>
      </AppFrame>
    );
  }

  const open = session.status === 'open';
  const active = session.procedures.find((p) => p.status === 'in_progress');
  const strip = open ? (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span>
        <span className="font-semibold">
          {t.strip.replace(
            '{time}',
            new Date(session.startedAt).toLocaleTimeString('en-GB', { timeStyle: 'short' })
          )}
        </span>{' '}
        (<Elapsed since={session.startedAt} />)
        {session.chiefComplaint && ` · ${session.chiefComplaint}`}
      </span>
      {active && (
        <span className="rounded-full bg-white/85 px-3 py-0.5 font-semibold text-ink">
          {t.activeProcedure.replace(
            '{name}',
            `${active.procedureType.name} ${describeProcedure(active)}`.trim()
          )}{' '}
          · <Elapsed since={active.startedAt} />
        </span>
      )}
      {selected && (
        <span className="font-semibold">{t.activeTooth.replace('{tooth}', selected)}</span>
      )}
    </span>
  ) : (
    t.stripClosed
      .replace('{status}', t.statuses[session.status].toLowerCase())
      .replace('{date}', new Date(session.startedAt).toLocaleDateString('en-GB'))
  );

  return (
    <AppFrame
      focus={{
        patientId: session.patientId,
        sessionId: session.id,
        procedureId: active?.id ?? null,
        tooth: selected,
      }}
      patientBanner={
        header.patient ? (
          <PatientBanner patient={header.patient} allergies={header.allergies} />
        ) : undefined
      }
      sessionStrip={strip}
      sessionOpen={open}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={`/patients/${session.patientId}`} className="text-soft hover:text-ink">
            ← {t.backToPatient}
          </Link>
          {open && session.procedures.some((p) => p.status === 'in_progress') && (
            <span className="ml-auto text-sm text-soft">{t.completeBlocked}</span>
          )}
          {open && (
            <CompleteButton
              sessionId={session.id}
              blocked={session.procedures.some((p) => p.status === 'in_progress')}
              onDone={reload}
            />
          )}
        </div>

        {stale && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-wait-bg px-4 py-3 text-wait"
          >
            {t.stale}
            <button type="button" className={secondaryButton} onClick={() => void reload()}>
              {t.refresh}
            </button>
          </div>
        )}
        {session.status === 'completed' && (
          <p className="well px-4 py-3 text-soft">
            {t.readOnly.replace('{status}', t.statuses[session.status].toLowerCase())}
          </p>
        )}
        {!open && <SessionSummary session={session} />}
        {session.status === 'completed' && <SignPanel session={session} onChanged={reload} />}
        {session.status === 'signed' && <SignedRecord session={session} onChanged={reload} />}

        {/* What is seen on the left, what is decided about it on the right. */}
        <div className="grid items-start gap-4 @5xl:grid-cols-[minmax(0,1fr)_25rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <section
              ref={chartCard}
              className="card @container flex scroll-mt-22 flex-col p-5 lg:has-[.stage]:min-h-[calc(100dvh-(--spacing(61)))]"
            >
              <h2 className="text-xl font-semibold">{t.chart}</h2>
              <p className="mb-3 text-sm text-soft">{t.chartHint}</p>
              <ToothChart
                entries={chart}
                positions={adjust.positions}
                adjusting={adjust.adjusting}
                adjustPanel={adjust.panel}
                selected={selected}
                onSelect={select}
              />
              {keepFirst && adjust.changed && (
                <p role="alert" className="mt-2 text-sm font-medium text-wait">
                  {t.adjust.keepFirst.replace('{tooth}', selected ?? '')}
                </p>
              )}
            </section>

            {selected && (
              <div className="grid gap-4 @3xl:grid-cols-2">
                <ToothPanel
                  tooth={selected}
                  session={session}
                  chart={chart}
                  editable={open}
                  onAdjust={
                    adjust.begin &&
                    (() => {
                      adjust.begin?.();
                      chartCard.current?.scrollIntoView({ block: 'start' });
                    })
                  }
                  onChanged={reload}
                />
                <PerioPanel tooth={selected} session={session} editable={open} onChanged={reload} />
              </div>
            )}
            <NotesPanel session={session} editable={open} onChanged={reload} />
          </div>

          <div className="@container flex min-w-0 flex-col gap-4">
            <SessionDiagnoses
              sessionId={session.id}
              diagnoses={session.diagnoses}
              selectedTooth={selected}
              editable={open}
              onChanged={reload}
            />

            {(open || session.procedures.length > 0) && (
              <SessionProcedures
                sessionId={session.id}
                patientId={session.patientId}
                procedures={session.procedures}
                editable={open}
                onChanged={reload}
              />
            )}
          </div>
        </div>
      </div>
    </AppFrame>
  );
}

function ToothPanel({
  tooth,
  session,
  chart,
  editable,
  onAdjust,
  onChanged,
}: {
  tooth: string;
  session: SessionDetail;
  chart: ChartEntry[];
  editable: boolean;
  /** Opens the tooth on the 3D model; undefined when it cannot be adjusted now. */
  onAdjust?: () => void;
  onChanged: () => Promise<void>;
}) {
  const { authed } = useSession();
  const [code, setCode] = useState<FindingCode>('caries');
  const [surfaces, setSurfaces] = useState<Surface[]>([]);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The entry of the chart that the form changes; without one, the form adds a finding.
  const [editing, setEditing] = useState<(ChartEntry & { name: string }) | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const view = toothView(chart, tooth);
  const scope = FINDINGS[code].scope;
  const findings = session.findings.filter((finding) => finding.tooth === tooth);

  const corrected = new Set(findings.map((finding) => finding.supersedesId));

  function clear() {
    setEditing(null);
    setSurfaces([]);
    setValue('');
    setNote('');
  }

  useEffect(() => {
    clear();
    setError(null);
  }, [tooth]);

  function edit(entry: ChartEntry & { name: string }) {
    setEditing(entry);
    setCode(entry.state as FindingCode);
    setSurfaces(entry.surface ? [entry.surface] : []);
    setValue(entry.value ?? '');
    setNote(entry.note ?? '');
    setError(null);
    form.current?.scrollIntoView({ block: 'nearest' });
    form.current?.querySelector('select')?.focus({ preventScroll: true });
  }

  async function send(body: Record<string, unknown>, done?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await authed((token) =>
        api.addFinding(token, session.id, { tooth, ...body }, newIdempotencyKey())
      );
      done?.();
      await onChanged();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'version_conflict') {
        clear();
        setError(t.changedMeanwhile);
        await onChanged();
        return;
      }
      const issue =
        failure instanceof ApiError && failure.code === 'validation_failed'
          ? (failure.body.issues as { message: string }[] | undefined)?.[0]?.message
          : undefined;
      setError(issue ?? t.failed);
    } finally {
      setBusy(false);
    }
  }

  function record(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, unknown> = { code };
    if (scope !== 'tooth' && surfaces.length > 0) body.surfaces = surfaces;
    if (value.trim()) body.value = value.trim();
    if (note.trim()) body.note = note.trim();
    if (editing) body.supersedesId = editing.findingId;
    void send(body, clear);
  }

  const now = [...view.tooth, ...Object.values(view.surfaces).flat()].map((entry) => ({
    ...entry,
    name: `${entryName(entry, codeName)}${entry.surface ? ` · ${t.surfaceNames[entry.surface]}` : ''}`,
  }));

  return (
    <section className="flex flex-col gap-4 card p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{t.tooth.replace('{tooth}', tooth)}</h2>
        {onAdjust && (
          <button type="button" className={small} onClick={onAdjust}>
            {t.adjust.openShort}
          </button>
        )}
      </div>
      <div>
        <h3 className="text-sm font-medium text-soft">{t.currentState}</h3>
        {now.length === 0 && <p className="text-lg">{t.nothingRecorded}</p>}
        <ul aria-label={t.currentState} className="flex flex-col">
          {now.map((entry) => (
            <li
              key={`${entry.surface} ${entry.state}`}
              className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-lg"
            >
              <span>
                {entry.name}
                {entry.value && <span className="text-base text-soft"> · {entry.value}</span>}
              </span>
              {editable && (
                <span className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={
                      editing?.findingId === entry.findingId && editing.surface === entry.surface
                    }
                    aria-label={t.editNamed.replace('{finding}', entry.name)}
                    className={small}
                    onClick={() => edit(entry)}
                  >
                    {t.edit}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t.endNamed.replace('{finding}', entry.name)}
                    className={small}
                    onClick={() =>
                      void send(
                        {
                          code: entry.state,
                          ended: true,
                          ...(entry.surface ? { surfaces: [entry.surface] } : {}),
                        },
                        clear
                      )
                    }
                  >
                    {t.end}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      {editable && (
        <form ref={form} className="flex flex-col gap-3 well p-4" onSubmit={record}>
          <h3 className="font-semibold">
            {editing ? t.editing.replace('{finding}', editing.name) : t.addFinding}
          </h3>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{t.finding}</span>
            <FindingSelect
              withSound={!editing}
              className={inputClass}
              value={code}
              onChange={(picked) => {
                setCode(picked);
                setSurfaces([]);
              }}
            />
          </label>
          {scope !== 'tooth' && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">
                {t.surfaces}
                {scope === 'either' && (
                  <span className="ml-1 font-normal text-soft">({t.wholeTooth} if none)</span>
                )}
              </legend>
              <div className="flex flex-wrap gap-2">
                {surfacesOf(tooth).map((surface) => {
                  const checked = surfaces.includes(surface);
                  return (
                    <label
                      key={surface}
                      className={`flex h-12 min-w-12 cursor-pointer items-center justify-center rounded-2xl border px-3 font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-800 ${
                        checked ? 'btn-main' : 'border-line'
                      }`}
                      title={t.surfaceNames[surface]}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        aria-label={t.surfaceNames[surface]}
                        onChange={() =>
                          setSurfaces(
                            checked ? surfaces.filter((s) => s !== surface) : [...surfaces, surface]
                          )
                        }
                      />
                      {surface}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">
              {t.value} ({messages.patients.optional})
            </span>
            <input
              className={inputClass}
              placeholder={t.valueHint}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">
              {t.note} ({code === 'other' ? t.noteNeeded : messages.patients.optional})
            </span>
            <input
              className={inputClass}
              required={code === 'other'}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {error && <p className="text-sm text-stop">{error}</p>}
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? t.recording : editing ? t.saveChange : t.record}
          </button>
          {editing && (
            <button type="button" className={secondaryButton} disabled={busy} onClick={clear}>
              {t.cancelEdit}
            </button>
          )}
        </form>
      )}

      <div>
        <h3 className="mb-2 font-semibold">{t.findingsInSession}</h3>
        {findings.length === 0 ? (
          <p className="text-soft">{t.noFindings}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {findings.map((finding) => (
              <li key={finding.id} className="text-sm">
                <span className={`font-medium ${corrected.has(finding.id) ? 'line-through' : ''}`}>
                  {finding.ended
                    ? t.ended.replace('{finding}', codeName(finding.code))
                    : codeName(finding.code)}
                </span>
                {finding.amendmentId && <AmendmentBadge />}
                {finding.surface && ` · ${t.surfaceNames[finding.surface]}`}
                {finding.value && ` · ${finding.value}`}
                {finding.note && <span className="text-soft"> · {finding.note}</span>}
                <span className="text-soft">
                  {' '}
                  ·{' '}
                  {new Date(finding.recordedAt).toLocaleTimeString('en-GB', { timeStyle: 'short' })}
                  {corrected.has(finding.id) && ` · ${t.corrected}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function PerioPanel({
  tooth,
  session,
  editable,
  onChanged,
}: {
  tooth: string;
  session: SessionDetail;
  editable: boolean;
  onChanged: () => Promise<void>;
}) {
  const { authed } = useSession();
  const recorded = session.perio.filter((m) => m.tooth === tooth);
  const initial = () =>
    Object.fromEntries(
      PERIO_SITES.map((site) => {
        const m = recorded.find((r) => r.site === site);
        return [site, { depth: m ? String(m.pocketDepth) : '', bleeding: m?.bleeding ?? false }];
      })
    ) as Record<PerioSite, { depth: string; bleeding: boolean }>;
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setValues(initial());
    setStatus(null);
    // Reset when the tooth or the recorded readings change.
  }, [tooth, session.perio]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const measurements = PERIO_SITES.filter((site) => values[site].depth !== '').map((site) => ({
      tooth,
      site,
      pocketDepth: Number(values[site].depth),
      bleeding: values[site].bleeding,
    }));
    if (measurements.length === 0) return;
    setBusy(true);
    setStatus(null);
    try {
      await authed((token) =>
        api.recordPerio(token, session.id, { measurements }, newIdempotencyKey())
      );
      await onChanged();
      setStatus(t.perioSaved);
    } catch {
      setStatus(t.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4 card p-6">
      <div>
        <h2 className="text-xl font-semibold">{t.perio}</h2>
        <p className="text-sm text-soft">{t.perioHint}</p>
      </div>
      <form className="flex flex-col gap-4" onSubmit={save}>
        <div className="grid grid-cols-3 gap-3">
          {PERIO_SITES.map((site) => (
            <div key={site} className="flex flex-col gap-1">
              <label className="text-sm font-medium" title={t.sites[site]}>
                {site}
                <input
                  className={`${inputClass} mt-1 text-center`}
                  inputMode="numeric"
                  pattern="\d{1,2}"
                  aria-label={`${t.sites[site]} mm`}
                  disabled={!editable}
                  value={values[site].depth}
                  onChange={(event) =>
                    setValues({
                      ...values,
                      [site]: {
                        ...values[site],
                        depth: event.target.value.replace(/\D/g, '').slice(0, 2),
                      },
                    })
                  }
                />
              </label>
              <label className="flex min-h-8 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-5"
                  disabled={!editable}
                  checked={values[site].bleeding}
                  aria-label={`${t.sites[site]} ${t.bleeding}`}
                  onChange={(event) =>
                    setValues({
                      ...values,
                      [site]: { ...values[site], bleeding: event.target.checked },
                    })
                  }
                />
                {t.bleeding}
              </label>
            </div>
          ))}
        </div>
        {editable && (
          <div className="flex items-center gap-3">
            <button type="submit" className={secondaryButton} disabled={busy}>
              {t.savePerio}
            </button>
            {status && <span className="text-sm text-soft">{status}</span>}
          </div>
        )}
      </form>
    </section>
  );
}

function NotesPanel({
  session,
  editable,
  onChanged,
}: {
  session: SessionDetail;
  editable: boolean;
  onChanged: () => Promise<void>;
}) {
  const { authed } = useSession();
  const [body, setBody] = useState('');
  const [type, setType] = useState<string>('clinical');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await authed((token) =>
        api.addNote(token, session.id, { type, body: body.trim() }, newIdempotencyKey())
      );
      setBody('');
      await onChanged();
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4 card p-6">
      <h2 className="text-xl font-semibold">{t.notes}</h2>
      {session.notes.length === 0 ? (
        <p className="text-soft">{t.noNotes}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {session.notes.map((note) => (
            <li key={note.id} className="well px-4 py-3">
              <p className="whitespace-pre-wrap">{note.body}</p>
              <p className="mt-1 text-xs text-soft">
                {note.type} ·{' '}
                {new Date(note.recordedAt).toLocaleTimeString('en-GB', { timeStyle: 'short' })}
                {note.amendmentId && <AmendmentBadge />}
              </p>
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <form className="flex flex-col gap-3" onSubmit={add}>
          <textarea
            className={`${inputClass} h-28 py-2`}
            aria-label={t.addNote}
            placeholder={t.notePlaceholder}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <select
              className={`${inputClass} w-auto`}
              aria-label="Note type"
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              {NOTE_TYPES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <button type="submit" className={secondaryButton} disabled={busy || !body.trim()}>
              {t.addNote}
            </button>
            {error && <span className="text-sm text-stop">{error}</span>}
          </div>
        </form>
      )}
    </section>
  );
}

function CompleteButton({
  sessionId,
  blocked,
  onDone,
}: {
  sessionId: string;
  blocked: boolean;
  onDone: () => Promise<void>;
}) {
  const { authed } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={primaryButton}
      disabled={busy || blocked}
      onClick={async () => {
        if (!window.confirm(t.completeConfirm)) return;
        setBusy(true);
        try {
          await authed((token) => api.completeSession(token, sessionId, newIdempotencyKey()));
          await onDone();
        } finally {
          setBusy(false);
        }
      }}
    >
      {t.complete}
    </button>
  );
}

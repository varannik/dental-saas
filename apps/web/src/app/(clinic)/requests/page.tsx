'use client';

import type { OpgRequest, PatientHit } from '@dental/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppFrame } from '../../../components/app-frame';
import { inputClass, primaryButton, secondaryButton } from '../../../components/patient-form';
import { RequireSession } from '../../../components/require-session';
import { api, ApiError } from '../../../lib/api';
import { newIdempotencyKey } from '../../../lib/patients';
import { useSession } from '../../../lib/session';
import messages from '../../../messages/en.json';

/** What visitors sent from the public website (ADR 0016): call back, then close or keep. */

const t = messages.opgRequests;
const SEARCH_DELAY_MS = 250;
const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
const moment = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export default function RequestsPage() {
  return (
    <RequireSession>
      <AppFrame focus={{ patientId: null }}>
        <Requests />
      </AppFrame>
    </RequireSession>
  );
}

function Requests() {
  const { authed } = useSession();
  const [requests, setRequests] = useState<OpgRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attached, setAttached] = useState<PatientHit | null>(null);

  useEffect(() => {
    let active = true;
    authed((token) => api.opgRequests(token))
      .then((loaded) => active && setRequests(loaded.requests))
      .catch((failure: unknown) => {
        if (!active) return;
        setError(
          failure instanceof ApiError && failure.status === 403 ? t.noPermission : t.loadFailed
        );
      });
    return () => {
      active = false;
    };
  }, [authed]);

  const remove = (id: string) =>
    setRequests((current) => current?.filter((each) => each.id !== id) ?? null);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-3xl font-semibold">{t.title}</h1>
        <p className="max-w-3xl text-soft">{t.lead}</p>
      </div>
      {attached && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-2xl tag-good px-5 py-3"
        >
          {t.attached.replace('{name}', `${attached.givenName} ${attached.familyName}`)}
          <Link href={`/patients/${attached.id}`} className="font-semibold underline">
            {t.openPatient}
          </Link>
        </p>
      )}
      {error && <p className="text-stop">{error}</p>}
      {!requests && !error && <p className="text-soft">{messages.shell.loading}</p>}
      {requests?.length === 0 && <p className="text-soft">{t.none}</p>}
      <ul className="flex flex-col gap-4">
        {requests?.map((request) => (
          <RequestCard
            key={request.id}
            request={request}
            onClosed={() => remove(request.id)}
            onAttached={(patient) => {
              remove(request.id);
              setAttached(patient);
            }}
          />
        ))}
      </ul>
    </div>
  );
}

function RequestCard({
  request,
  onClosed,
  onAttached,
}: {
  request: OpgRequest;
  onClosed: () => void;
  onAttached: (patient: PatientHit) => void;
}) {
  const { state, authed } = useSession();
  const [open, setOpen] = useState<'image' | 'attach' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const may = (permission: string) =>
    state.status === 'signed_in' &&
    (state.session.permissions as readonly string[]).includes(permission);

  async function run(action: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setFailed(null);
    try {
      await action();
      done();
    } catch (error) {
      setFailed(error instanceof ApiError && error.status === 422 ? error.message : t.failed);
      setBusy(false);
    }
  }

  return (
    <li className="card flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <span
            className={`w-fit rounded-full px-3 py-0.5 text-sm font-medium ${
              request.kind === 'upload' ? 'tag-info' : 'tag-wait'
            }`}
          >
            {t.kind[request.kind]}
          </span>
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            {(
              [
                [
                  t.phone,
                  <a key="phone" href={`tel:${request.phone}`} className="font-semibold underline">
                    {request.phone}
                  </a>,
                ],
                ...(request.nationalId ? [[t.nationalId, request.nationalId]] : []),
                [t.language, t.languages[request.locale]],
                [t.received, moment.format(new Date(request.receivedAt))],
                [t.deletedOn, day.format(new Date(request.expiresAt))],
              ] as const
            ).map(([label, value]) => (
              <div key={String(label)}>
                <dt className="text-sm text-soft">{label}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex flex-wrap gap-2">
          {request.image && may('session.read') && (
            <button
              type="button"
              className={secondaryButton}
              aria-expanded={open === 'image'}
              onClick={() => setOpen(open === 'image' ? null : 'image')}
            >
              {open === 'image' ? t.hide : t.show}
            </button>
          )}
          {request.image && may('session.write') && (
            <button
              type="button"
              className={primaryButton}
              aria-expanded={open === 'attach'}
              onClick={() => setOpen(open === 'attach' ? null : 'attach')}
            >
              {open === 'attach' ? t.cancel : t.attach}
            </button>
          )}
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={() => {
              if (!window.confirm(t.closeConfirm)) return;
              const key = newIdempotencyKey();
              void run(
                () => authed((token) => api.closeOpgRequest(token, request.id, key)),
                onClosed
              );
            }}
          >
            {t.close}
          </button>
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-stop">
          {failed}
        </p>
      )}
      {open === 'image' && <RequestImage id={request.id} />}
      {open === 'attach' && (
        <PatientPicker
          phone={request.phone}
          busy={busy}
          onPick={(patient) => {
            const key = newIdempotencyKey();
            void run(
              () => authed((token) => api.attachOpgRequest(token, request.id, patient.id, key)),
              () => onAttached(patient)
            );
          }}
        />
      )}
    </li>
  );
}

function RequestImage({ id }: { id: string }) {
  const { authed } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let made: string | undefined;
    authed((token) => api.opgRequestFile(token, id))
      .then((file) => {
        if (!active) return;
        made = URL.createObjectURL(file);
        setUrl(made);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [authed, id]);
  if (failed) return <p className="text-stop">{t.imageFailed}</p>;
  if (!url) return <p className="text-soft">{messages.shell.loading}</p>;
  return (
    <img
      src={url}
      alt={t.imageAlt}
      className="max-h-[70vh] w-full rounded-2xl bg-black object-contain"
    />
  );
}

function PatientPicker({
  phone,
  busy,
  onPick,
}: {
  phone: string;
  busy: boolean;
  onPick: (patient: PatientHit) => void;
}) {
  const { authed } = useSession();
  const [query, setQuery] = useState(phone);
  const [results, setResults] = useState<PatientHit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const search = query.trim();

  useEffect(() => {
    setResults(null);
    if (search.length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      authed((token) => api.searchPatients(token, search, { limit: 8 }))
        .then((found) => {
          if (!active) return;
          setResults(found.results);
          setFailed(false);
        })
        .catch(() => active && setFailed(true));
    }, SEARCH_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authed, search]);

  return (
    <div className="flex flex-col gap-3 well p-4">
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">{t.searchLabel}</span>
        <input
          type="search"
          autoComplete="off"
          className={inputClass}
          placeholder={t.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <p className="text-sm text-soft">
        {t.attachHint}{' '}
        <Link href="/patients/new" className="font-semibold underline">
          {t.register}
        </Link>
      </p>
      {failed && <p className="text-stop">{t.failed}</p>}
      {results?.length === 0 && <p className="text-soft">{t.noResults}</p>}
      <ul className="flex flex-col gap-2">
        {results?.map((patient) => (
          <li key={patient.id} className="flex flex-wrap items-center justify-between gap-3">
            <span>
              <span className="font-medium">
                {patient.givenName} {patient.familyName}
              </span>{' '}
              <span className="text-sm text-soft">
                {messages.patients.fileNumber} #{patient.fileNumber} · {messages.patients.born}{' '}
                {patient.birthDate}
              </span>
            </span>
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => onPick(patient)}
            >
              {t.attachTo.replace('{name}', patient.givenName)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

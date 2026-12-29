'use client';

import type { DashboardResponse } from '@dental/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AppFrame } from '../../components/app-frame';
import { Elapsed } from '../../components/elapsed';
import { inputClass, primaryButton } from '../../components/patient-form';
import { RequireSession } from '../../components/require-session';
import { api } from '../../lib/api';
import { ageOn } from '../../lib/patients';
import { useSession } from '../../lib/session';
import messages from '../../messages/en.json';

/**
 * The dashboard (screen 2): find a patient, resume an open session, or go back to a patient
 * opened recently.
 */

const t = messages.dashboard;

const EMPTY: DashboardResponse = {
  openSessions: [],
  recentPatients: [],
  waitingXrays: [],
  counts: { patients: 0, openSessions: 0, waitingXrays: 0, models: 0 },
};

export default function HomePage() {
  return (
    <RequireSession>
      <AppFrame focus={{ patientId: null }}>
        <Dashboard />
      </AppFrame>
    </RequireSession>
  );
}

const fullName = (p: { givenName: string; familyName: string }) => `${p.givenName} ${p.familyName}`;

function Dashboard() {
  const { state, authed } = useSession();
  const router = useRouter();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [query, setQuery] = useState('');
  const permissions = state.status === 'signed_in' ? state.session.permissions : [];
  const canFind = permissions.includes('patient.read');
  const canSeeSessions = permissions.includes('session.read');

  useEffect(() => {
    if (!canFind) return;
    let active = true;
    authed((token) => api.dashboard(token))
      .then((result) => active && setData(result))
      .catch(() => active && setData(EMPTY));
    return () => {
      active = false;
    };
  }, [authed, canFind]);

  function find(event: FormEvent) {
    event.preventDefault();
    const trimmed = query.trim();
    router.push(trimmed ? `/patients?q=${encodeURIComponent(trimmed)}` : '/patients');
  }

  if (!canFind) {
    return (
      <h1 className="text-3xl font-semibold">
        {messages.shell.welcome}
        {state.status === 'signed_in' && `, ${state.session.user.email}`}
      </h1>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={find} className="panel-deep flex flex-col gap-4 p-6 sm:p-8">
        <label htmlFor="dashboard-find" className="text-3xl font-semibold">
          {t.find}
        </label>
        <div className="flex flex-wrap gap-3">
          <input
            id="dashboard-find"
            className={`${inputClass} min-w-0 flex-1 text-neutral-900`}
            placeholder={t.findPlaceholder}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoFocus
          />
          <button
            type="submit"
            className="h-12 rounded-full bg-glow px-6 font-semibold text-brand-950 hover:bg-white"
          >
            {t.search}
          </button>
        </div>
        {data && (
          <dl className="mt-2 flex flex-wrap gap-x-10 gap-y-3">
            {(canSeeSessions
              ? (['patients', 'openSessions', 'waitingXrays', 'models'] as const)
              : (['patients'] as const)
            ).map((key) => (
              <div key={key} className="flex flex-col-reverse">
                <dt className="text-sm text-brand-100">{t.counts[key]}</dt>
                <dd className="text-3xl font-semibold tabular-nums">{data.counts[key]}</dd>
              </div>
            ))}
          </dl>
        )}
      </form>

      {canSeeSessions && (
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <section className="card p-6">
            <h2 className="mb-4 text-xl font-semibold">{t.openSessions}</h2>
            {data === null ? (
              <p className="text-neutral-500">{messages.shell.loading}</p>
            ) : data.openSessions.length === 0 ? (
              <p className="text-neutral-500">{t.noOpenSessions}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.openSessions.map((session) => (
                  <li
                    key={session.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-50 px-4 py-3"
                  >
                    <div className="flex flex-col">
                      <span className="text-lg font-semibold">
                        {fullName(session.patient)}
                        {session.mine && (
                          <span className="ml-2 rounded-full bg-emerald-700 px-2 py-0.5 text-xs font-semibold text-white uppercase">
                            {t.yours}
                          </span>
                        )}
                      </span>
                      <span className="text-sm text-neutral-600">
                        {messages.patients.fileNumber} #{session.patient.fileNumber} ·{' '}
                        {t.since.replace(
                          '{time}',
                          new Date(session.startedAt).toLocaleTimeString('en-GB', {
                            timeStyle: 'short',
                          })
                        )}{' '}
                        (<Elapsed since={session.startedAt} />)
                        {session.chiefComplaint && ` · ${session.chiefComplaint}`}
                      </span>
                    </div>
                    <Link
                      href={`/sessions/${session.id}`}
                      className={`${primaryButton} inline-flex items-center`}
                      aria-label={`${t.resume} ${fullName(session.patient)}`}
                    >
                      {t.resume}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card p-6">
            <h2 className="mb-1 text-xl font-semibold">{t.waitingXrays}</h2>
            <p className="mb-4 text-sm text-neutral-600">{t.waitingHint}</p>
            {data === null ? (
              <p className="text-neutral-500">{messages.shell.loading}</p>
            ) : data.waitingXrays.length === 0 ? (
              <p className="text-neutral-500">{t.noWaiting}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.waitingXrays.map((xray) => (
                  <li key={xray.imageId}>
                    <Link
                      href={`/patients/${xray.patient.id}/xrays/${xray.imageId}`}
                      className="flex min-h-16 flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand-50 px-4 py-3 hover:bg-brand-100"
                    >
                      <span className="flex flex-col">
                        <span className="text-lg font-semibold">{fullName(xray.patient)}</span>
                        <span className="text-sm text-neutral-600">
                          {messages.patients.fileNumber} #{xray.patient.fileNumber} ·{' '}
                          {messages.xrays.uploadedOnDate.replace(
                            '{date}',
                            xray.uploadedAt.slice(0, 10)
                          )}
                        </span>
                      </span>
                      <span className="rounded-full bg-white px-3 py-1 text-sm font-medium text-brand-700">
                        {t.drafts[xray.draft]}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <section className="card p-6">
        <h2 className="mb-4 text-xl font-semibold">{t.recentPatients}</h2>
        {data === null ? (
          <p className="text-neutral-500">{messages.shell.loading}</p>
        ) : data.recentPatients.length === 0 ? (
          <p className="text-neutral-500">{t.noRecent}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {data.recentPatients.map((patient) => (
              <li key={patient.id}>
                <Link
                  href={`/patients/${patient.id}`}
                  className="flex min-h-12 flex-col rounded-2xl bg-slate-50 px-4 py-3 hover:bg-brand-50"
                >
                  <span className="font-semibold">{fullName(patient)}</span>
                  <span className="text-sm text-neutral-600">
                    {messages.patients.age.replace(
                      '{age}',
                      String(ageOn(patient.birthDate, new Date()))
                    )}{' '}
                    · {messages.patients.fileNumber} #{patient.fileNumber} ·{' '}
                    {t.openedAt.replace(
                      '{date}',
                      new Date(patient.lastOpenedAt).toLocaleString('en-GB', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
